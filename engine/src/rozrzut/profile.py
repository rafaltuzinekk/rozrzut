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

from rozrzut.board import TARGETS, target_center

K_DEFAULT = 100.0
H_DEFAULT_MM = 30.0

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
    raise NotImplementedError("pudła bez pozycji: największa wiarygodność")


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
