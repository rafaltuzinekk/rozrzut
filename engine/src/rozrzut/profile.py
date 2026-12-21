"""Profil gracza: przesunięcie i rozrzut trafień względem punktu celowania.

Zasady są w docs/SPEC.md, punkty „Profil” i „Szacowanie”. Wszystko w milimetrach, w układzie
tarczy (x w prawo, y w górę); przesunięcie i osie nie obracają się z celem. Kowariancję
zapisujemy jako (xx, xy, yy) w mm².
"""

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Literal

import numpy as np
from numpy.typing import ArrayLike, NDArray
from scipy.optimize import minimize

from rozrzut.board import R_BOARD_EDGE, TARGETS, target_center
from rozrzut.fields import MIN_SD_MM, outside_probability
from rozrzut.throws import Series

K_DEFAULT = 100.0
H_DEFAULT_MM = 30.0
BOARD_EDGE_MM = R_BOARD_EDGE
MAX_SD_MM = 1000.0
MAX_ABS_CORR = 0.999
# Pudła bez pozycji: największa wiarygodność potrzebuje tylu lotek z pozycją.
MIN_POSITIONED_WITH_MISSES = 3
N_BOOT = 2000
SEED = 20261221
BOUNCED_WARNING_SHARE = 0.05

Cov = tuple[float, float, float]
TargetInput = Mapping[str, tuple[int, "Profile"]]


class ProfileError(ValueError):
    """Profilu nie da się oszacować z podanych danych. Komunikat trafia do użytkownika."""


@dataclass(frozen=True)
class Profile:
    """Przesunięcie (mm) i kowariancja (mm²) trafień względem punktu celowania.

    cov jest None tylko dla celu z jedną lotką z pozycją: przesunięcie jest, rozrzutu nie ma.
    """

    shift: tuple[float, float]
    cov: Cov | None

    @classmethod
    def from_sd(cls, shift: tuple[float, float], sd: tuple[float, float], corr: float) -> Profile:
        sx, sy = sd
        return cls((float(shift[0]), float(shift[1])), (sx * sx, corr * sx * sy, sy * sy))

    def _require_cov(self) -> Cov:
        if self.cov is None:
            raise ProfileError("za mało lotek z pozycją, żeby policzyć rozrzut")
        return self.cov

    @property
    def sd(self) -> tuple[float, float]:
        xx, _, yy = self._require_cov()
        return (math.sqrt(max(xx, 0.0)), math.sqrt(max(yy, 0.0)))

    @property
    def corr(self) -> float:
        _, xy, _ = self._require_cov()
        sx, sy = self.sd
        if sx == 0.0 or sy == 0.0:
            return 0.0
        return xy / (sx * sy)

    def matrix(self) -> NDArray[np.float64]:
        xx, xy, yy = self._require_cov()
        return np.array([[xx, xy], [xy, yy]])


def _as_cov(matrix: NDArray) -> Cov:
    return (float(matrix[0, 0]), float(matrix[0, 1]), float(matrix[1, 1]))


def _check_points(target: str, points: ArrayLike, allow_empty: bool = False) -> NDArray:
    if target not in TARGETS:
        raise ValueError(f"nieznany cel: {target!r}")
    points = np.asarray(points, dtype=float)
    if points.ndim != 2 or points.shape[1] != 2:
        raise ValueError(f"punkty mają mieć kształt (n, 2), a mają {points.shape}")
    if not allow_empty and points.shape[0] == 0:
        raise ValueError("brak lotek z pozycją")
    if not np.all(np.isfinite(points)):
        raise ValueError("współrzędne lotek muszą być skończone")
    return points


def _moments(target: str, points: NDArray) -> Profile:
    """Średnia przesunięć i kowariancja z dzielnikiem n − 1."""
    cx, cy = target_center(target)
    offsets = points - np.array([cx, cy])
    mean = offsets.mean(axis=0)
    shift = (float(mean[0]), float(mean[1]))
    if points.shape[0] < 2:
        return Profile(shift, None)
    centered = offsets - mean
    cov = centered.T @ centered / (points.shape[0] - 1)
    return Profile(shift, _as_cov(cov))


def target_profile(
    target: str, points: ArrayLike, n_censored: int = 0, start: Profile | None = None
) -> Profile:
    """Profil celu z lotek z pozycją (mm od środka tarczy) i liczby pudeł bez pozycji.

    Bez pudeł: średnia i kowariancja z dzielnikiem n − 1. Z pudłami: największa wiarygodność
    z kowariancją pomnożoną przez n/(n − 1), n = lotki z pozycją + pudła.
    """
    points = _check_points(target, points)
    if n_censored < 0:
        raise ValueError("liczba pudeł nie może być ujemna")
    if n_censored == 0:
        return _moments(target, points)
    ml = censored_ml(target, points, n_censored, start=start)
    assert ml.cov is not None
    n = points.shape[0] + n_censored
    return Profile(ml.shift, tuple(v * n / (n - 1) for v in ml.cov))


def _to_params(profile: Profile) -> NDArray:
    sx, sy = (min(max(v, MIN_SD_MM), MAX_SD_MM) for v in profile.sd)
    rho = min(max(profile.corr, -0.99), 0.99)
    return np.array([*profile.shift, math.log(sx), math.log(sy), math.atanh(rho)])


def _from_params(params: NDArray) -> Profile:
    sx, sy = math.exp(params[2]), math.exp(params[3])
    return Profile.from_sd((float(params[0]), float(params[1])), (sx, sy), math.tanh(params[4]))


_BOUNDS = [
    (None, None),
    (None, None),
    (math.log(MIN_SD_MM), math.log(MAX_SD_MM)),
    (math.log(MIN_SD_MM), math.log(MAX_SD_MM)),
    (-math.atanh(MAX_ABS_CORR), math.atanh(MAX_ABS_CORR)),
]


def _minimize(nll, starts: list[NDArray]) -> NDArray:
    """L-BFGS-B z gradientem z różnic centralnych; najlepszy wynik z kilku startów."""
    best = None
    for start in starts:
        result = minimize(
            nll,
            start,
            method="L-BFGS-B",
            jac="3-point",
            bounds=_BOUNDS,
            options={"ftol": 1e-12, "gtol": 1e-9, "maxiter": 2000},
        )
        if not np.isfinite(result.fun):
            continue
        if best is None or result.fun < best.fun:
            best = result
    if best is None or not (best.success or "ABNORMAL" in str(best.message)):
        raise ProfileError("szacowanie największej wiarygodności nie zbiegło się")
    return best.x


def censored_ml(
    target: str, points: ArrayLike, n_censored: int, start: Profile | None = None
) -> Profile:
    """Czysta największa wiarygodność z pudłami bez pozycji (r > 225,5 mm), bez poprawki n/(n−1).

    −log L = Σ −log φ(x_i) − n_c · log P(r > 225,5). Parametry: przesunięcie, log σx, log σy,
    atanh ρ; ograniczenia σ ∈ [0,1; 1000] mm, |ρ| ≤ 0,999. Starty: momenty lotek z pozycją i te
    same z σ × 1,5 (pudła tylko poszerzają rozkład), opcjonalnie podany start.
    """
    points = _check_points(target, points)
    if n_censored < 0:
        raise ValueError("liczba pudeł nie może być ujemna")
    if n_censored > 0 and points.shape[0] < MIN_POSITIONED_WITH_MISSES:
        raise ProfileError(
            f"przy pudłach poza tarczą potrzeba co najmniej {MIN_POSITIONED_WITH_MISSES} lotek "
            f"z pozycją, a są {points.shape[0]}"
        )
    if points.shape[0] < 2:
        raise ProfileError("za mało lotek z pozycją, żeby policzyć rozrzut")
    center = np.array(target_center(target))
    offsets = points - center
    n = offsets.shape[0]

    def nll(params: NDArray) -> float:
        sx, sy, rho = math.exp(params[2]), math.exp(params[3]), math.tanh(params[4])
        det = sx * sx * sy * sy * (1 - rho * rho)
        d = offsets - params[:2]
        quad = (
            d[:, 0] ** 2 / (sx * sx)
            - 2 * rho * d[:, 0] * d[:, 1] / (sx * sy)
            + d[:, 1] ** 2 / (sy * sy)
        ) / (1 - rho * rho)
        value = 0.5 * float(quad.sum()) + n * (math.log(2 * math.pi) + 0.5 * math.log(det))
        if n_censored:
            cov = np.array([[sx * sx, rho * sx * sy], [rho * sx * sy, sy * sy]])
            outside = float(outside_probability(center + params[:2], cov, BOARD_EDGE_MM))
            value -= n_censored * math.log(max(outside, 1e-300))
        return value

    moments = _moments(target, points)
    first = _to_params(moments)
    wider = first.copy()
    wider[2:4] += math.log(1.5)
    starts = [first, wider] if n_censored else [first]
    if start is not None:
        # Bootstrap: start z wyniku na pełnych danych wystarcza i jest kilka razy szybszy.
        starts = [_to_params(start)]
    return _from_params(_minimize(nll, starts))


def shared_profile(targets: TargetInput) -> Profile:
    """Profil wspólny: kowariancje celów z wagami n_j − 1, przesunięcia z wagami n_j.

    n_j to lotki z pozycją plus pudła bez pozycji w celu j.
    """
    if not targets:
        raise ProfileError("brak celów z lotkami z pozycją")
    total = sum(n for n, _ in targets.values())
    shift = sum(np.array(p.shift) * n for n, p in targets.values()) / total
    dof = sum(n - 1 for n, p in targets.values() if p.cov is not None)
    if dof <= 0:
        raise ProfileError(
            "nie da się policzyć rozrzutu: potrzebne są co najmniej 2 lotki z pozycją w jednym celu"
        )
    cov = sum(np.array(p.cov) * (n - 1) for n, p in targets.values() if p.cov is not None) / dof
    return Profile((float(shift[0]), float(shift[1])), tuple(float(v) for v in cov))


def profile_at(
    point: tuple[float, float],
    shared: Profile,
    targets: TargetInput,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
) -> Profile:
    """Profil w punkcie celowania: średnia ważona profilu wspólnego i profili celów.

    profil(p) = (k · wspólny + Σ n_j · K_j · profil_j) / (k + Σ n_j · K_j),
    K_j = exp(−d_j² / (2h²)), d_j to odległość p od środka celu j. Uśredniamy przesunięcie
    i kowariancję. Cel bez kowariancji (jedna lotka) wnosi kowariancję wspólną.
    """
    if shared.cov is None:
        raise ProfileError("profil wspólny musi mieć rozrzut")
    if k < 0 or h <= 0:
        raise ValueError("k musi być nieujemne, a h dodatnie")
    px, py = float(point[0]), float(point[1])
    weight = k
    shift = np.array(shared.shift) * k
    cov = np.array(shared.cov) * k
    for target, (n, profile) in targets.items():
        cx, cy = target_center(target)
        w = n * math.exp(-((px - cx) ** 2 + (py - cy) ** 2) / (2 * h * h))
        weight += w
        shift += w * np.array(profile.shift)
        cov += w * np.array(profile.cov if profile.cov is not None else shared.cov)
    if weight <= 0:
        raise ProfileError("profil w punkcie wymaga k > 0 albo celów w pobliżu")
    shift /= weight
    cov /= weight
    return Profile(
        (float(shift[0]), float(shift[1])), (float(cov[0]), float(cov[1]), float(cov[2]))
    )


# --- profil gracza z serii -------------------------------------------------------------------


@dataclass(frozen=True)
class Interval:
    low: float
    high: float


@dataclass(frozen=True)
class ProfileCI:
    """Przedziały ufności 95%, percentylowe, z bootstrapu."""

    shift_x: Interval
    shift_y: Interval
    sd_x: Interval
    sd_y: Interval
    corr: Interval


@dataclass(frozen=True)
class TargetProfile:
    target: str
    n: int  # lotki z pozycją + pudła bez pozycji
    n_positioned: int
    n_censored: int
    n_bounced: int
    n_visits: int
    bounced_share: float  # X / wszystkie rzucone lotki celu
    profile: Profile | None
    ci: ProfileCI | None
    method: Literal["moments", "censored_ml"]
    warnings: tuple[str, ...]


@dataclass(frozen=True)
class PlayerProfile:
    targets: Mapping[str, TargetProfile]
    shared: Profile
    shared_ci: ProfileCI | None
    bounced_share: float  # X / wszystkie rzucone lotki ze wszystkich celów
    warnings: tuple[str, ...]

    def inputs(self) -> dict[str, tuple[int, Profile]]:
        """Cele, które wchodzą do profilu wspólnego i profilu w punkcie: (n_j, profil_j)."""
        return {t: (tp.n, tp.profile) for t, tp in self.targets.items() if tp.profile is not None}

    def at(
        self, point: tuple[float, float], k: float = K_DEFAULT, h: float = H_DEFAULT_MM
    ) -> Profile:
        return profile_at(point, self.shared, self.inputs(), k=k, h=h)


@dataclass(frozen=True)
class _Visit:
    """Jedno podejście w jednym celu: jednostka losowania w bootstrapie."""

    points: NDArray
    n_censored: int
    n_bounced: int


def _visits_by_target(series: Sequence[Series]) -> dict[str, list[_Visit]]:
    grouped: dict[str, dict[tuple[str, int], list]] = {}
    for s in series:
        for throw in s.throws:
            key = (s.session_id, throw.visit)
            grouped.setdefault(s.target, {}).setdefault(key, []).append(throw)
    out: dict[str, list[_Visit]] = {}
    for target in sorted(grouped):
        visits = []
        for key in sorted(grouped[target]):
            throws = grouped[target][key]
            points = [(t.x_mm, t.y_mm) for t in throws if t.x_mm is not None]
            visits.append(
                _Visit(
                    points=np.array(points, dtype=float).reshape(-1, 2),
                    n_censored=sum(t.segment == "0" and t.x_mm is None for t in throws),
                    n_bounced=sum(t.segment == "X" for t in throws),
                )
            )
        out[target] = visits
    return out


def _pool(visits: Sequence[_Visit]) -> tuple[NDArray, int, int]:
    points = np.concatenate([v.points for v in visits]) if visits else np.empty((0, 2))
    return points, sum(v.n_censored for v in visits), sum(v.n_bounced for v in visits)


def _fmt_share(share: float) -> str:
    return f"{share * 100:.1f}".replace(".", ",") + "%"


def _estimate_target(
    target: str, points: NDArray, n_censored: int, start: Profile | None = None
) -> tuple[Profile | None, list[str]]:
    """Profil celu albo None z powodem; zasady w SPEC, „Przypadki brzegowe”."""
    n_pos = points.shape[0]
    if n_pos == 0:
        if n_censored:
            return None, ["same pudła poza tarczą, rozrzutu nie da się oszacować"]
        return None, ["brak lotek z pozycją"]
    if n_censored and n_pos < MIN_POSITIONED_WITH_MISSES:
        return None, [
            f"{n_censored} pudła poza tarczą przy {n_pos} lotkach z pozycją: potrzeba co najmniej "
            f"{MIN_POSITIONED_WITH_MISSES} lotek z pozycją, cel pominięty w profilu"
        ]
    profile = target_profile(target, points, n_censored, start=start)
    warnings = []
    if n_pos == 1:
        warnings.append("tylko 1 lotka z pozycją: jest przesunięcie, rozrzutu nie ma")
    elif n_pos == 2:
        warnings.append("tylko 2 lotki z pozycją: rozrzut bardzo niepewny")
    if profile.cov is not None and profile.sd == (0.0, 0.0):
        warnings.append("zerowy rozrzut: wszystkie lotki w jednym punkcie")
    return profile, warnings


def _resample(rng: np.random.Generator, visits: Mapping[str, Sequence]) -> dict[str, list]:
    """Losowanie ze zwracaniem całych podejść, osobno w każdym celu (w kolejności kluczy)."""
    out = {}
    for target, units in visits.items():
        idx = rng.integers(0, len(units), size=len(units))
        out[target] = [units[i] for i in idx]
    return out


def _values(profile: Profile) -> tuple[float, float, float, float, float]:
    return (*profile.shift, *profile.sd, profile.corr)


def _replicate(
    rng: np.random.Generator,
    visits: Mapping[str, Sequence[_Visit]],
    full: Mapping[str, tuple[int, Profile]],
) -> dict[str | None, tuple[float, ...]] | None:
    """Jedno losowanie bootstrapu: wartości profili celów i wspólnego (klucz None).

    None, gdy w losowaniu brakuje profilu albo kowariancji, które są w pełnych danych.
    """
    sample = _resample(rng, visits)
    inputs: dict[str, tuple[int, Profile]] = {}
    for target, chosen in sample.items():
        points, n_censored, _ = _pool(chosen)
        try:
            profile, _ = _estimate_target(target, points, n_censored, start=full[target][1])
        except ProfileError:
            return None
        if profile is None or (profile.cov is None and full[target][1].cov is not None):
            return None
        inputs[target] = (points.shape[0] + n_censored, profile)
    try:
        shared = shared_profile(inputs)
    except ProfileError:
        return None
    out: dict[str | None, tuple[float, ...]] = {None: _values(shared)}
    for target, (_, profile) in inputs.items():
        if profile.cov is not None:
            out[target] = _values(profile)
    return out


def _interval(samples: NDArray) -> ProfileCI:
    low, high = np.percentile(samples, [2.5, 97.5], axis=0)
    parts = [Interval(float(a), float(b)) for a, b in zip(low, high, strict=True)]
    return ProfileCI(*parts)


def estimate_profile(
    series: Sequence[Series], *, n_boot: int = N_BOOT, seed: int = SEED
) -> PlayerProfile:
    """Profil gracza z serii rzutów: profile celów, wspólny i przedziały ufności 95%.

    Bootstrap losuje całe podejścia, osobno w każdym celu. Losowanie, w którym brakuje profilu
    albo kowariancji obecnych w pełnych danych, jest losowane od nowa.
    """
    visits = _visits_by_target(series)
    total_thrown = sum(len(s.throws) for s in series)
    total_bounced = sum(v.n_bounced for vs in visits.values() for v in vs)
    total_censored = sum(v.n_censored for vs in visits.values() for v in vs)

    targets: dict[str, TargetProfile] = {}
    included: dict[str, tuple[int, Profile]] = {}
    for target, target_visits in visits.items():
        points, n_censored, n_bounced = _pool(target_visits)
        thrown = points.shape[0] + n_censored + n_bounced
        share = n_bounced / thrown
        profile, warnings = _estimate_target(target, points, n_censored)
        if share > BOUNCED_WARNING_SHARE:
            warnings.append(f"lotki odbite: {_fmt_share(share)} rzuconych lotek, więcej niż 5%")
        n = points.shape[0] + n_censored
        if profile is not None:
            included[target] = (n, profile)
        targets[target] = TargetProfile(
            target=target,
            n=n,
            n_positioned=points.shape[0],
            n_censored=n_censored,
            n_bounced=n_bounced,
            n_visits=len(target_visits),
            bounced_share=share,
            profile=profile,
            ci=None,
            method="censored_ml" if n_censored else "moments",
            warnings=tuple(warnings),
        )

    if not included:
        raise ProfileError(
            f"brak lotek z pozycją, z których da się policzyć profil (rzucone: {total_thrown}, "
            f"odbite: {total_bounced}, pudła poza tarczą: {total_censored})"
        )
    shared = shared_profile(included)
    overall = total_bounced / total_thrown
    warnings = []
    if overall > BOUNCED_WARNING_SHARE:
        warnings.append(f"lotki odbite: {_fmt_share(overall)} wszystkich lotek, więcej niż 5%")

    shared_ci = None
    if n_boot > 0:
        boot_visits = {t: visits[t] for t in included}
        rng = np.random.default_rng(seed)
        samples: dict[str | None, list[tuple[float, ...]]] = {}
        redraws = 0
        accepted = 0
        while accepted < n_boot:
            result = _replicate(rng, boot_visits, included)
            if result is None:
                redraws += 1
                if redraws > n_boot:
                    raise ProfileError(
                        f"bootstrap: ponad {n_boot} losowań bez profilu albo rozrzutu, "
                        "przedziałów ufności nie da się podać"
                    )
                continue
            accepted += 1
            for key, values in result.items():
                samples.setdefault(key, []).append(values)
        if redraws:
            warnings.append(
                f"bootstrap: powtórzono {redraws} losowań, w których brakowało profilu "
                "albo rozrzutu celu"
            )
        if any(len(visits[t]) >= 2 for t in included):
            shared_ci = _interval(np.array(samples[None]))
        for target, tp in targets.items():
            usable = tp.profile is not None and tp.profile.cov is not None
            if usable and tp.n_visits >= 2 and len(samples.get(target, [])) == n_boot:
                targets[target] = replace(tp, ci=_interval(np.array(samples[target])))

    return PlayerProfile(
        targets=targets,
        shared=shared,
        shared_ci=shared_ci,
        bounced_share=overall,
        warnings=tuple(warnings),
    )
