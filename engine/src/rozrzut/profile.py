"""Profil gracza: przesunięcie i rozrzut trafień względem punktu celowania.

Zasady są w docs/SPEC.md, punkty „Profil” i „Szacowanie”. Wszystko w milimetrach, w układzie
tarczy (x w prawo, y w górę); przesunięcie i osie nie obracają się z celem. Kowariancję
zapisujemy jako (xx, xy, yy) w mm².
"""

import math
from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np
from numpy.typing import ArrayLike, NDArray
from scipy.optimize import minimize

from rozrzut.board import R_BOARD_EDGE, TARGETS, target_center
from rozrzut.fields import MIN_SD_MM, outside_probability

K_DEFAULT = 100.0
H_DEFAULT_MM = 30.0
BOARD_EDGE_MM = R_BOARD_EDGE
MAX_SD_MM = 1000.0
MAX_ABS_CORR = 0.999
# Pudła bez pozycji: największa wiarygodność potrzebuje tylu lotek z pozycją.
MIN_POSITIONED_WITH_MISSES = 3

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


def target_profile(target: str, points: ArrayLike, n_censored: int = 0) -> Profile:
    """Profil celu z lotek z pozycją (mm od środka tarczy) i liczby pudeł bez pozycji.

    Bez pudeł: średnia i kowariancja z dzielnikiem n − 1.
    """
    points = _check_points(target, points)
    if n_censored < 0:
        raise ValueError("liczba pudeł nie może być ujemna")
    if n_censored == 0:
        return _moments(target, points)
    ml = censored_ml(target, points, n_censored)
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
        starts.insert(0, _to_params(start))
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
