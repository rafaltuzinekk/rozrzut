"""Profil gracza: przesunięcie i rozrzut trafień względem punktu celowania.

Zasady są w docs/SPEC.md, punkty „Profil” i „Szacowanie”. Wszystko w milimetrach, w układzie
tarczy (x w prawo, y w górę); przesunięcie i osie nie obracają się z celem. Kowariancję
zapisujemy jako (xx, xy, yy) w mm².
"""

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from functools import lru_cache
from typing import Literal

import numpy as np
from numpy.typing import ArrayLike, NDArray
from scipy.optimize import minimize
from scipy.special import stdtrit

from rozrzut.board import R_BOARD_EDGE, TARGETS, target_center
from rozrzut.fields import MIN_SD_MM, SEGMENT_ORDER, outside_probability, segment_probabilities
from rozrzut.throws import Series

K_DEFAULT = 100.0
H_DEFAULT_MM = 30.0
BOARD_EDGE_MM = R_BOARD_EDGE
# Ograniczenia największej wiarygodności z pudłami bez pozycji. Bez nich przy kilku lotkach wynik
# ucieka do elipsy bliskiej odcinkowi, a jedno dopasowanie trwa dziesiątki sekund.
CENSORED_MIN_SD_MM = 2.0
CENSORED_MAX_SD_MM = 300.0
CENSORED_MAX_ABS_CORR = 0.9
CENSORED_MAX_SHIFT_MM = BOARD_EDGE_MM
# Szeroki start: przy ciasnej grupie P(pudła) ≈ 0 i start z momentów nie widzi pudeł.
_WIDE_START_SD_MM = 60.0
# Pudła bez pozycji: największa wiarygodność potrzebuje tylu lotek z pozycją.
MIN_POSITIONED_WITH_MISSES = 3
N_BOOT = 2000
SEED = 20261221
BOUNCED_WARNING_SHARE = 0.05
# Korelację w przedziałach przycinamy, żeby atanh było skończone.
CI_MAX_ABS_CORR = 0.999
# Tyle lotek „waży” brak znoszenia i kołowy rozrzut w profilu ostrożnym.
CAUTIOUS_WEIGHT = 15
# Krąg serii pokazujemy od tylu lotek bez odbitych.
MIN_CIRCLE_THROWS = 15
# Tyle razy losujemy od nowa jeden cel, zanim uznamy, że losowanie się nie uda.
_MAX_TARGET_REDRAWS = 1000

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
        return min(max(xy / (sx * sy), -1.0), 1.0)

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
    # Ta sama współrzędna we wszystkich lotkach to dokładnie zero, a nie szum zaokrągleń średniej.
    centered[:, np.ptp(points, axis=0) == 0.0] = 0.0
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


# Przesunięcie w parametrach optymalizacji liczymy w jednostkach 10 mm, żeby krzywizna po nim
# była podobna do krzywizny po log σ; bez tego L-BFGS-B potrzebuje wielu więcej iteracji.
_SHIFT_SCALE_MM = 10.0


def _to_params(profile: Profile) -> NDArray:
    sx, sy = (max(v, MIN_SD_MM) for v in profile.sd)
    rho = min(max(profile.corr, -0.99), 0.99)
    shift = np.array(profile.shift) / _SHIFT_SCALE_MM
    return np.array([*shift, math.log(sx), math.log(sy), math.atanh(rho)])


def _shift(params: NDArray) -> NDArray:
    return params[:2] * _SHIFT_SCALE_MM


def _from_params(params: NDArray) -> Profile:
    sx, sy = math.exp(params[2]), math.exp(params[3])
    shift = _shift(params)
    return Profile.from_sd((float(shift[0]), float(shift[1])), (sx, sy), math.tanh(params[4]))


def _make_bounds(
    max_shift: float, sd_limits: tuple[float, float], max_corr: float
) -> list[tuple[float, float]]:
    shift = (-max_shift / _SHIFT_SCALE_MM, max_shift / _SHIFT_SCALE_MM)
    log_sd = (math.log(sd_limits[0]), math.log(sd_limits[1]))
    return [shift, shift, log_sd, log_sd, (-math.atanh(max_corr), math.atanh(max_corr))]


_BOUNDS = _make_bounds(
    CENSORED_MAX_SHIFT_MM, (CENSORED_MIN_SD_MM, CENSORED_MAX_SD_MM), CENSORED_MAX_ABS_CORR
)


def _bound_warnings(
    profile: Profile, max_shift: float, sd_limits: tuple[float, float], max_corr: float
) -> list[str]:
    """Ostrzeżenia o parametrach na ograniczeniu: to granica szacowania, a nie pomiar."""

    def at(value: float, limit: float) -> bool:
        return math.isclose(value, limit, rel_tol=1e-4)

    out = []
    for axis, shift, sd in zip(("poziomie", "pionie"), profile.shift, profile.sd, strict=True):
        if at(abs(shift), max_shift):
            out.append(f"przesunięcie w {axis} na ograniczeniu ±{max_shift:g} mm")
        for limit in sd_limits:
            if at(sd, limit):
                out.append(f"rozrzut w {axis} na ograniczeniu {limit:g} mm")
    if at(abs(profile.corr), max_corr):
        out.append(f"korelacja na ograniczeniu ±{max_corr:g}".replace(".", ","))
    return out


def _local_optima(
    nll, starts: list[NDArray], bounds: list, ftol: float = 1e-12, gtol: float = 1e-9
) -> list[tuple[float, NDArray]]:
    """L-BFGS-B z gradientem z różnic centralnych z każdego startu; (−log L, parametry) rosnąco."""
    low, high = np.array(bounds).T
    results = []
    for start in starts:
        result = minimize(
            nll,
            np.clip(start, low, high),
            method="L-BFGS-B",
            jac="3-point",
            bounds=bounds,
            options={"ftol": ftol, "gtol": gtol, "maxiter": 2000},
        )
        if np.isfinite(result.fun):
            results.append(result)
    results.sort(key=lambda r: r.fun)
    if not results or not (results[0].success or "ABNORMAL" in str(results[0].message)):
        raise ProfileError("szacowanie największej wiarygodności nie zbiegło się")
    return [(float(r.fun), r.x) for r in results]


def _minimize(nll, starts: list[NDArray], bounds: list) -> NDArray:
    """Najlepszy wynik z kilku startów."""
    return _local_optima(nll, starts, bounds)[0][1]


def censored_ml(
    target: str, points: ArrayLike, n_censored: int, start: Profile | None = None
) -> Profile:
    """Czysta największa wiarygodność z pudłami bez pozycji (r > 225,5 mm), bez poprawki n/(n−1).

    −log L = Σ −log φ(x_i) − n_c · log P(r > 225,5). Parametry: przesunięcie, log σx, log σy,
    atanh ρ; ograniczenia σ ∈ [2; 300] mm, |ρ| ≤ 0,9, przesunięcie do ±225,5 mm w osi. Starty:
    momenty lotek z pozycją i te same przesunięcia z σ = 60 mm; podany start zastępuje oba.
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
        d = offsets - _shift(params)
        quad = (
            d[:, 0] ** 2 / (sx * sx)
            - 2 * rho * d[:, 0] * d[:, 1] / (sx * sy)
            + d[:, 1] ** 2 / (sy * sy)
        ) / (1 - rho * rho)
        value = 0.5 * float(quad.sum()) + n * (math.log(2 * math.pi) + 0.5 * math.log(det))
        if n_censored:
            cov = np.array([[sx * sx, rho * sx * sy], [rho * sx * sy, sy * sy]])
            outside = float(outside_probability(center + _shift(params), cov, BOARD_EDGE_MM))
            value -= n_censored * math.log(max(outside, 1e-300))
        return value

    moments = _moments(target, points)
    first = _to_params(moments)
    wide = _to_params(Profile.from_sd(moments.shift, (_WIDE_START_SD_MM, _WIDE_START_SD_MM), 0.0))
    starts = [first, wide] if n_censored else [first]
    if start is not None:
        # Bootstrap: start z wyniku na pełnych danych wystarcza i jest kilka razy szybszy.
        starts = [_to_params(start)]
    return _from_params(_minimize(nll, starts, _BOUNDS))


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


def cautious_profile(shared: Profile, n: int, n_targets: int) -> Profile:
    """Profil wspólny do wyboru celu: bliżej koła i braku znoszenia, tym bardziej, im mniej lotek.

    n to suma n_j, a n_targets liczba celów z profilem. Wielkość rozrzutu zostaje z pomiaru.
    """
    xx, xy, yy = shared._require_cov()
    dof, weight = n - n_targets, CAUTIOUS_WEIGHT
    round_part = weight * (xx + yy) / 2
    total = dof + weight
    x, y = (v * n / (n + weight) for v in shared.shift)
    return Profile(
        (x, y), ((dof * xx + round_part) / total, dof * xy / total, (dof * yy + round_part) / total)
    )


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


def profiles_at(
    points: ArrayLike,
    shared: Profile,
    targets: TargetInput,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """profile_at dla wielu punktów (n, 2) naraz: przesunięcia (n, 2) i kowariancje (n, 2, 2)."""
    if shared.cov is None:
        raise ProfileError("profil wspólny musi mieć rozrzut")
    if k < 0 or h <= 0:
        raise ValueError("k musi być nieujemne, a h dodatnie")
    points = np.asarray(points, dtype=float)
    if points.ndim != 2 or points.shape[1] != 2:
        raise ValueError(f"punkty mają mieć kształt (n, 2), a mają {points.shape}")
    if not np.all(np.isfinite(points)):
        raise ValueError("współrzędne punktów muszą być skończone")
    n_points = points.shape[0]
    weight = np.full(n_points, float(k))
    # Kolumny: przesunięcie x i y, kowariancja xx, xy, yy.
    total = np.tile(k * np.array([*shared.shift, *shared.cov]), (n_points, 1))
    for target, (n, profile) in targets.items():
        d2 = ((points - np.array(target_center(target))) ** 2).sum(axis=1)
        w = n * np.exp(-d2 / (2 * h * h))
        weight += w
        cov = profile.cov if profile.cov is not None else shared.cov
        total += w[:, None] * np.array([*profile.shift, *cov])
    if np.any(weight <= 0):
        raise ProfileError("profil w punkcie wymaga k > 0 albo celów w pobliżu")
    total /= weight[:, None]
    return total[:, :2], total[:, [2, 3, 3, 4]].reshape(n_points, 2, 2)


# --- profil gracza z serii -------------------------------------------------------------------


@dataclass(frozen=True)
class Interval:
    low: float
    high: float


@dataclass(frozen=True)
class ProfileCI:
    """Przedziały ufności 95%: t po podejściach, a z samych pól percentylowe."""

    shift_x: Interval
    shift_y: Interval
    sd_x: Interval
    sd_y: Interval
    corr: Interval


@dataclass(frozen=True)
class Circle:
    """Średnica w mm kręgu z dwiema trzecimi lotek jednej serii i jej przedział 95%."""

    value: float
    ci: Interval | None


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

    def cautious(self) -> Profile:
        """Profil ostrożny: w miejsce wspólnego przy wyborze celu, mapie i strategii w aplikacji."""
        inputs = self.inputs()
        return cautious_profile(self.shared, sum(n for n, _ in inputs.values()), len(inputs))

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

    @property
    def informative(self) -> bool:
        """Czy podejście mówi coś o rozrzucie; same lotki odbite nie mówią nic."""
        return self.points.shape[0] + self.n_censored > 0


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


def _has_zero_spread(profile: Profile) -> bool:
    return min(profile.sd) == 0.0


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
    elif profile.cov is not None and _has_zero_spread(profile):
        axis = "poziomie" if profile.sd[0] == 0.0 else "pionie"
        warnings.append(f"zerowy rozrzut w {axis}: brak przedziałów ufności")
    if n_censored:
        # Ograniczenia dotyczą wyniku sprzed poprawki n/(n − 1).
        n = n_pos + n_censored
        pure = Profile(profile.shift, tuple(v * (n - 1) / n for v in profile._require_cov()))
        warnings += _bound_warnings(
            pure,
            CENSORED_MAX_SHIFT_MM,
            (CENSORED_MIN_SD_MM, CENSORED_MAX_SD_MM),
            CENSORED_MAX_ABS_CORR,
        )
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


def _same_kind(profile: Profile | None, full: Profile) -> bool:
    """Czy profil z losowania ma to, co profil z pełnych danych: kowariancję i niezerowy rozrzut."""
    if profile is None or (profile.cov is None) != (full.cov is None):
        return False
    return profile.cov is None or _has_zero_spread(full) or not _has_zero_spread(profile)


_NO_REPLICATE = (
    "bootstrap: losowania bez profilu albo rozrzutu, przedziałów ufności nie da się podać"
)


def _replicate_inputs(
    rng: np.random.Generator,
    visits: Mapping[str, Sequence[_Visit]],
    full: Mapping[str, tuple[int, Profile]],
) -> tuple[dict[str, tuple[int, Profile]], bool] | None:
    """Jedno losowanie bootstrapu: (n_j, profil) każdego celu z full.

    Cel, któremu w losowaniu brakuje profilu, kowariancji albo rozrzutu, losujemy od nowa, każdy
    osobno. Druga wartość mówi, czy było takie powtórzenie. None, gdy powtórzenia nie pomagają.
    """
    inputs: dict[str, tuple[int, Profile]] = {}
    redrawn = False
    for target, units in visits.items():
        for _ in range(_MAX_TARGET_REDRAWS):
            points, n_censored, _ = _pool(_resample(rng, {target: units})[target])
            try:
                profile, _ = _estimate_target(target, points, n_censored, start=full[target][1])
            except ProfileError:
                profile = None
            if _same_kind(profile, full[target][1]):
                break
            redrawn = True
        else:
            return None
        inputs[target] = (points.shape[0] + n_censored, profile)
    return inputs, redrawn


def _replicate(
    rng: np.random.Generator,
    visits: Mapping[str, Sequence[_Visit]],
    full: Mapping[str, tuple[int, Profile]],
) -> tuple[dict[str | None, tuple[float, ...]], bool] | None:
    """Wartości profili celów i wspólnego (klucz None) z jednego losowania _replicate_inputs."""
    result = _replicate_inputs(rng, visits, full)
    if result is None:
        return None
    inputs, redrawn = result
    out: dict[str | None, tuple[float, ...]] = {None: _values(shared_profile(inputs))}
    for target, (_, profile) in inputs.items():
        if profile.cov is not None:
            out[target] = _values(profile)
    return out, redrawn


def _to_ci_scale(values: ArrayLike) -> NDArray:
    """(przesunięcia, sd, corr) → (przesunięcia, log sd, atanh corr), ostatni wymiar 5."""
    out = np.array(values, dtype=float)
    out[..., 2:4] = np.log(out[..., 2:4])
    out[..., 4] = np.arctanh(np.clip(out[..., 4], -CI_MAX_ABS_CORR, CI_MAX_ABS_CORR))
    return out


def _t_interval(
    estimate: Profile, samples: NDArray, n_visits: int, n_targets: int
) -> ProfileCI | None:
    """Przedział 95%: oszacowanie ± t(0,975; V − J) · √(V / (V − J)) · odchylenie losowań.

    V to liczba podejść, J liczba celów. None, gdy V ≤ J albo losowania się nie różnią, więc nie
    mierzą niepewności.
    """
    dof = n_visits - n_targets
    if dof < 1:
        return None
    spread = _to_ci_scale(samples).std(axis=0, ddof=1)
    return _ci_from_spread(estimate, spread, dof, math.sqrt(n_visits / dof))


def _ci_from_spread(
    estimate: Profile, spread: NDArray, dof: int, factor: float = 1.0
) -> ProfileCI | None:
    """Oszacowanie ± t(0,975; dof) · factor · spread; skala: przesunięcie, log(sd), atanh(corr)."""
    if np.any(spread[:4] < 1e-9):
        return None
    center = _to_ci_scale(_values(estimate))
    half = float(stdtrit(dof, 0.975)) * factor * spread
    low, high = center - half, center + half
    for bound in (low, high):
        bound[2:4] = np.exp(bound[2:4])
        bound[4] = np.tanh(bound[4])
    if spread[4] < 1e-9:
        # Dwa różne punkty dają zawsze korelację ±1: o niepewności nie wiemy nic.
        low[4], high[4] = -1.0, 1.0
    return ProfileCI(*(Interval(float(a), float(b)) for a, b in zip(low, high, strict=True)))


def _interval(samples: NDArray) -> ProfileCI:
    """Przedział percentylowy; tylko dla bootstrapu parametrycznego z samych pól."""
    low, high = np.percentile(samples, [2.5, 97.5], axis=0)
    parts = [Interval(float(a), float(b)) for a, b in zip(low, high, strict=True)]
    return ProfileCI(*parts)


def _bootstrap(
    visits: Mapping[str, Sequence[_Visit]],
    full: Mapping[str, tuple[int, Profile]],
    n_boot: int,
    seed: int,
) -> tuple[dict[str | None, list[tuple[float, ...]]], int]:
    """n_boot losowań: wartości celów i profilu wspólnego oraz liczba losowań z powtórzeniem."""
    rng = np.random.default_rng(seed)
    samples: dict[str | None, list[tuple[float, ...]]] = {}
    redrawn = 0
    for _ in range(n_boot):
        result = _replicate(rng, visits, full)
        if result is None:
            raise ProfileError(_NO_REPLICATE)
        values, repeated = result
        redrawn += repeated
        for key, row in values.items():
            samples.setdefault(key, []).append(row)
    return samples, redrawn


def _without_one_visit(
    target: str, visits: Sequence[_Visit], full: Profile
) -> list[tuple[int, Profile]] | None:
    """Profile celu bez każdego podejścia po kolei albo None, gdy któremuś brakuje rozrzutu."""
    out = []
    for i in range(len(visits)):
        points, n_censored, _ = _pool([*visits[:i], *visits[i + 1 :]])
        try:
            profile, _ = _estimate_target(target, points, n_censored, start=full)
        except ProfileError:
            return None
        if profile is None or profile.cov is None or _has_zero_spread(profile):
            return None
        out.append((points.shape[0] + n_censored, profile))
    return out


def _jackknife(
    visits: Mapping[str, Sequence[_Visit]], full: Mapping[str, tuple[int, Profile]], shared: Profile
) -> tuple[dict[str, ProfileCI], ProfileCI | None]:
    """Przedziały celów i profilu wspólnego z usuwania po jednym podejściu.

    W profilu wspólnym cel bez jednego podejścia zachowuje wagi n_j i n_j − 1 z pełnych danych.
    Cel, który nie ma własnego przedziału, nie wnosi niepewności ani stopni swobody.
    """

    def variance(profiles: Sequence[Profile]) -> NDArray:
        values = _to_ci_scale([_values(p) for p in profiles])
        return (len(values) - 1) * values.var(axis=0)

    intervals: dict[str, ProfileCI] = {}
    total, dof = np.zeros(5), 0
    for target, (n, profile) in full.items():
        units = [visit for visit in visits[target] if visit.informative]
        if len(units) < 2 or profile.cov is None or _has_zero_spread(profile):
            continue
        reduced = _without_one_visit(target, units, profile)
        if reduced is None:
            continue
        own = np.sqrt(variance([p for _, p in reduced]))
        ci = _ci_from_spread(profile, own, len(units) - 1)
        if ci is None:
            continue
        intervals[target] = ci
        dof += len(units) - 1
        total += variance([shared_profile({**full, target: (n, p)}) for _, p in reduced])
    return intervals, _ci_from_spread(shared, np.sqrt(total), dof) if intervals else None


def estimate_profile(
    series: Sequence[Series],
    *,
    n_boot: int = N_BOOT,
    seed: int = SEED,
    intervals: Literal["bootstrap", "jackknife"] = "bootstrap",
) -> PlayerProfile:
    """Profil gracza z serii rzutów: profile celów, wspólny i przedziały ufności 95%.

    Bootstrap losuje całe podejścia, osobno w każdym celu. Cel, któremu w losowaniu brakuje
    profilu, kowariancji albo rozrzutu obecnych w pełnych danych, jest losowany od nowa.
    Przedziały liczy _t_interval; n_boot = 0 je pomija.

    intervals = "jackknife" to przedziały z aplikacji: usuwanie po jednym podejściu, bez losowania
    (n_boot i seed nie mają wtedy znaczenia).
    """
    if intervals not in ("bootstrap", "jackknife"):
        raise ValueError(f'intervals to "bootstrap" albo "jackknife", a jest {intervals!r}')
    if n_boot < 0 or n_boot == 1:
        raise ValueError("n_boot ma być równe 0 albo co najmniej 2")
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
    if intervals == "jackknife":
        own, shared_ci = _jackknife(visits, included, shared)
        for target, ci in own.items():
            targets[target] = replace(targets[target], ci=ci)
        missing = [t for t in included if t not in own]
        if not own:
            warnings.append("żaden cel nie ma przedziału ufności, więc profil wspólny też nie")
        elif missing:
            warnings.append(
                "przedział profilu wspólnego nie obejmuje niepewności celów bez przedziału: "
                + ", ".join(missing)
            )
    elif n_boot > 0 and not _has_zero_spread(shared):
        boot_visits = {t: visits[t] for t in included}
        # V we wzorze na przedział: podejścia, które coś mówią o rozrzucie.
        informative = {t: sum(v.informative for v in visits[t]) for t in included}
        samples, redrawn = _bootstrap(boot_visits, included, n_boot, seed)
        if redrawn:
            warnings.append(
                f"bootstrap: powtórzono {redrawn} z {n_boot} losowań, w których brakowało profilu "
                "albo rozrzutu celu"
            )
        shared_ci = _t_interval(
            shared, np.array(samples[None]), sum(informative.values()), len(included)
        )
        single = [t for t, count in informative.items() if count < 2]
        if shared_ci is not None and single:
            warnings.append(
                "przedział profilu wspólnego nie obejmuje niepewności celów z jednym podejściem: "
                + ", ".join(single)
            )
        for target, (_, profile) in included.items():
            if profile.cov is None or _has_zero_spread(profile) or informative[target] < 2:
                continue
            ci = _t_interval(profile, np.array(samples[target]), informative[target], 1)
            tp = targets[target]
            if ci is None:
                note = "za mało różnych podejść, żeby podać przedział ufności"
                targets[target] = replace(tp, warnings=(*tp.warnings, note))
            else:
                targets[target] = replace(tp, ci=ci)

    return PlayerProfile(
        targets=targets,
        shared=shared,
        shared_ci=shared_ci,
        bounced_share=overall,
        warnings=tuple(warnings),
    )


def _circle(profile: Profile) -> float:
    """Średnica 3 · √((σx² + σy²) / 2): przy rozrzucie kołowym obejmuje dwie trzecie lotek."""
    xx, _, yy = profile._require_cov()
    return 3 * math.sqrt((xx + yy) / 2)


def series_circle(series: Series) -> Circle | None:
    """Krąg jednej serii albo None, gdy nie da się policzyć jej rozrzutu.

    Przedział liczymy przez usuwanie po jednym podejściu na skali log, z t(0,975; V − 1).
    """
    visits = [v for v in _visits_by_target([series]).get(series.target, []) if v.informative]
    points, n_censored, _ = _pool(visits)
    try:
        profile, _ = _estimate_target(series.target, points, n_censored)
    except ProfileError:
        return None
    if profile is None or profile.cov is None:
        return None
    value = _circle(profile)
    if len(visits) < 2 or _has_zero_spread(profile):
        return Circle(value, None)
    reduced = _without_one_visit(series.target, visits, profile)
    if reduced is None:
        return Circle(value, None)
    logs = np.log([_circle(p) for _, p in reduced])
    error = math.sqrt((len(visits) - 1) * logs.var())
    if error < 1e-9:
        return Circle(value, None)
    half = float(stdtrit(len(visits) - 1, 0.975)) * error
    return Circle(value, Interval(value * math.exp(-half), value * math.exp(half)))


def series_circles(series: Sequence[Series]) -> dict[str, Circle]:
    """Kręgi serii, które mają co najmniej MIN_CIRCLE_THROWS lotek bez odbitych."""
    enough = (s for s in series if sum(t.segment != "X" for t in s.throws) >= MIN_CIRCLE_THROWS)
    circles = {s.session_id: series_circle(s) for s in enough}
    return {session: circle for session, circle in circles.items() if circle is not None}


# --- z samych pól ----------------------------------------------------------------------------

_SEGMENT_INDEX = {name: i for i, name in enumerate(SEGMENT_ORDER)}
# Z samych pól: najwęższe pole ma 6,35 mm, więc σ poniżej 2 mm i tak jest nie do odróżnienia,
# a bez ograniczeń wynik ucieka do corr ≈ ±1, gdzie całka po kącie wymaga tysięcy węzłów.
FIELDS_MAX_SHIFT_MM = 50.0
FIELDS_MIN_SD_MM = 2.0
FIELDS_MAX_SD_MM = 200.0
FIELDS_MAX_ABS_CORR = 0.9
_FIELDS_BOUNDS = _make_bounds(
    FIELDS_MAX_SHIFT_MM, (FIELDS_MIN_SD_MM, FIELDS_MAX_SD_MM), FIELDS_MAX_ABS_CORR
)
# Nazwa S20 nie mówi, czy to część wewnętrzna, czy zewnętrzna, więc wiarygodność miewa kilka
# maksimów. Startujemy z lokalnych minimów −log L na siatce przesunięć co 10 mm.
_FIELDS_GRID_MM = np.linspace(-FIELDS_MAX_SHIFT_MM, FIELDS_MAX_SHIFT_MM, 11)
# Kształty rozrzutu próbowane na siatce: σx, σy, korelacja.
_FIELDS_GRID_SHAPES = (
    (6.0, 6.0, 0.0),
    (12.0, 12.0, 0.0),
    (24.0, 24.0, 0.0),
    (12.0, 6.0, 0.7),
    (12.0, 6.0, -0.7),
)
_FIELDS_START_MARGIN = 30.0
_FIELDS_MAX_STARTS = 6
# Bootstrap startuje z każdego maksimum, które w pełnych danych ma −log L gorsze najwyżej o tyle.
_FIELDS_OPTIMA_MARGIN = 4.0


@dataclass(frozen=True)
class FieldsFit:
    profile: Profile
    ci: ProfileCI | None
    n: int  # lotki bez X
    zero_shift_and_corr: bool
    warnings: tuple[str, ...] = ()


def field_counts(series: Sequence[Series]) -> dict[str, dict[str, int]]:
    """Cel → pole → liczba lotek. X pomijamy; pudło bez pozycji i "0" z pozycją to "0"."""
    out: dict[str, dict[str, int]] = {}
    for s in series:
        for throw in s.throws:
            if throw.segment == "X":
                continue
            counts = out.setdefault(s.target, {})
            counts[throw.segment] = counts.get(throw.segment, 0) + 1
    return out


def _count_matrix(counts: Mapping[str, Mapping[str, int]]) -> tuple[list[str], NDArray]:
    targets = sorted(counts)
    matrix = np.zeros((len(targets), len(SEGMENT_ORDER)))
    for row, target in enumerate(targets):
        if target not in TARGETS:
            raise ValueError(f"nieznany cel: {target!r}")
        for segment, count in counts[target].items():
            if segment not in _SEGMENT_INDEX:
                raise ValueError(f"nieznane pole: {segment!r}")
            if isinstance(count, bool) or not isinstance(count, (int, np.integer)) or count < 0:
                raise ValueError(f"liczba lotek ma być nieujemną liczbą całkowitą: {count!r}")
            matrix[row, _SEGMENT_INDEX[segment]] += count
    if matrix.sum() == 0:
        raise ProfileError("brak lotek do szacowania z samych pól")
    return targets, matrix


def _distinct_optima(optima: list[tuple[float, NDArray]]) -> list[NDArray]:
    """Różne maksima wiarygodności niewiele gorsze od najlepszego, od najlepszego."""
    out: list[NDArray] = []
    for value, params in optima:
        if value > optima[0][0] + _FIELDS_OPTIMA_MARGIN:
            break
        if all(np.max(np.abs(params - other)) > 0.1 for other in out):
            out.append(params)
    return out


def _fields_shifts() -> NDArray:
    return np.stack(np.meshgrid(_FIELDS_GRID_MM, _FIELDS_GRID_MM, indexing="ij"), axis=-1)


@lru_cache(maxsize=8)
def _fields_grid_log_p(centers: tuple[tuple[float, float], ...]) -> tuple[NDArray, ...]:
    """log p pól na siatce przesunięć dla każdego kształtu; zależy tylko od celów, nie od lotek."""
    means = np.array(centers) + _fields_shifts()[:, :, None, :]
    out = []
    for sx, sy, corr in _FIELDS_GRID_SHAPES:
        cov = Profile.from_sd((0.0, 0.0), (sx, sy), corr).matrix()
        covs = np.broadcast_to(cov, means.shape[:-1] + (2, 2))
        log_p = np.log(np.maximum(segment_probabilities(means, covs), 1e-300))
        log_p.flags.writeable = False
        out.append(log_p)
    return tuple(out)


def _fields_starts(centers: NDArray, matrix: NDArray) -> list[NDArray]:
    """Starty: lokalne minima −log L na siatce przesunięć dla kilku kształtów rozrzutu."""
    size = _FIELDS_GRID_MM.size
    shifts = _fields_shifts()
    grids = _fields_grid_log_p(tuple((float(x), float(y)) for x, y in centers))
    minima = []
    for (sx, sy, corr), log_p in zip(_FIELDS_GRID_SHAPES, grids, strict=True):
        nll = -(matrix * log_p).sum(axis=(2, 3))
        padded = np.pad(nll, 1, constant_values=np.inf)
        for i in range(size):
            for j in range(size):
                if nll[i, j] <= padded[i : i + 3, j : j + 3].min():
                    shift = (float(shifts[i, j, 0]), float(shifts[i, j, 1]))
                    start = _to_params(Profile.from_sd(shift, (sx, sy), corr))
                    minima.append((float(nll[i, j]), start))
    minima.sort(key=lambda m: m[0])
    good = [start for value, start in minima if value <= minima[0][0] + _FIELDS_START_MARGIN]
    return good[:_FIELDS_MAX_STARTS]


def _fit_fields(
    centers: NDArray, matrix: NDArray, zero: bool, starts: list[NDArray] | None = None
) -> tuple[Profile, list[NDArray]]:
    """Największa wiarygodność z liczności pól: −Σ n · log p(pole | środek + przesunięcie, Σ).

    Zwraca profil i parametry wszystkich dobrych maksimów (starty dla bootstrapu).
    """

    def unpack(params: NDArray) -> tuple[NDArray, float, float, float]:
        if zero:
            return np.zeros(2), math.exp(params[0]), math.exp(params[1]), 0.0
        return _shift(params), math.exp(params[2]), math.exp(params[3]), math.tanh(params[4])

    def nll(params: NDArray) -> float:
        shift, sx, sy, rho = unpack(params)
        cov = np.array([[sx * sx, rho * sx * sy], [rho * sx * sy, sy * sy]])
        covs = np.broadcast_to(cov, (centers.shape[0], 2, 2))
        probs = segment_probabilities(centers + shift, covs)
        return -float((matrix * np.log(np.maximum(probs, 1e-300))).sum())

    bounds = _FIELDS_BOUNDS[2:4] if zero else _FIELDS_BOUNDS
    if starts is None:
        if zero:
            starts = [np.log([sd, sd]) for sd in (20.0, 8.0)]
        else:
            starts = _fields_starts(centers, matrix)
    # Liczności pól są całkowite, więc −log L rzędu 100 z błędem 1e-7 w zupełności wystarcza.
    optima = _distinct_optima(_local_optima(nll, starts, bounds, ftol=1e-9, gtol=1e-4))
    shift, sx, sy, rho = unpack(optima[0])
    if zero:
        return Profile((0.0, 0.0), (sx * sx, 0.0, sy * sy)), optima
    return Profile.from_sd((float(shift[0]), float(shift[1])), (sx, sy), rho), optima


def estimate_from_fields(
    counts: Mapping[str, Mapping[str, int]],
    *,
    zero_shift_and_corr: bool = False,
    n_boot: int = N_BOOT,
    seed: int = SEED,
) -> FieldsFit:
    """Profil z samych nazw pól (dane zawodowców), z bootstrapem parametrycznym.

    zero_shift_and_corr ustala przesunięcie (0, 0) i korelację 0; szacujemy tylko σx i σy.
    Bootstrap losuje liczności pól z dopasowanego modelu przy tych samych n na cel i dopasowuje
    od nowa, startując z każdego dobrego maksimum wiarygodności na pełnych danych. Ograniczenia:
    przesunięcie ±50 mm, σ od 2 do 200 mm, |korelacja| ≤ 0,9; wynik na granicy ma ostrzeżenie.
    """
    targets, matrix = _count_matrix(counts)
    centers = np.array([target_center(t) for t in targets])
    fit, optima = _fit_fields(centers, matrix, zero_shift_and_corr)
    ci = None
    if n_boot > 0:
        assert fit.cov is not None
        covs = np.broadcast_to(fit.matrix(), (len(targets), 2, 2))
        probs = segment_probabilities(centers + np.array(fit.shift), covs)
        probs = probs / probs.sum(axis=1, keepdims=True)
        totals = matrix.sum(axis=1).astype(int)
        rng = np.random.default_rng(seed)
        samples = []
        failures = 0
        while len(samples) < n_boot:
            simulated = np.array(
                [rng.multinomial(n, p) for n, p in zip(totals, probs, strict=True)], dtype=float
            )
            try:
                refit, _ = _fit_fields(centers, simulated, zero_shift_and_corr, optima)
                samples.append(_values(refit))
            except ProfileError:
                failures += 1
                if failures > n_boot:
                    raise ProfileError(
                        f"bootstrap: ponad {n_boot} dopasowań się nie zbiegło"
                    ) from None
        ci = _interval(np.array(samples))
    warnings = _bound_warnings(
        fit, FIELDS_MAX_SHIFT_MM, (FIELDS_MIN_SD_MM, FIELDS_MAX_SD_MM), FIELDS_MAX_ABS_CORR
    )
    return FieldsFit(fit, ci, int(matrix.sum()), zero_shift_and_corr, tuple(warnings))
