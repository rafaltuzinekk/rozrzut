"""Gdzie celować: oczekiwane punkty jednej lotki dla punktu celowania.

Zasady są w docs/SPEC.md, punkt „Gdzie celować”. Profil zmienia się z punktem celowania
(profiles_at), a prawdopodobieństwa pól liczy segment_probabilities. Wynik z 3 lotek to
3 × wynik jednej.

Oczekiwane punkty to tarcza wygładzona rozrzutem, więc mapę co 1 mm składamy z rzadszych węzłów
i splajnu sześciennego. Punkty, z których wybieramy najlepszy cel, liczymy dokładnie.
"""

import math
from dataclasses import dataclass

import numpy as np
from numpy.typing import ArrayLike, NDArray
from scipy.interpolate import RectBivariateSpline
from scipy.ndimage import label

from rozrzut.board import R_DOUBLE_OUTER, segment_at, segment_score
from rozrzut.fields import SEGMENT_ORDER, segment_probabilities
from rozrzut.profile import (
    FIELDS_MAX_ABS_CORR,
    FIELDS_MIN_SD_MM,
    H_DEFAULT_MM,
    K_DEFAULT,
    Profile,
    ProfileError,
    TargetInput,
    profiles_at,
)

# Tyle punktów liczymy naraz: tablica prawdopodobieństw 2048 × 63 to ok. 1 MB.
CHUNK_POINTS = 2048
# „Prawie tyle samo” punktów: 0,1 na lotkę, czyli 0,3 na 3 lotki.
TOLERANCE_POINTS = 0.1
# Najmniejszy rozrzut w dowolnym kierunku, na jaki pozwalają ograniczenia szacowania: σx = σy = 2 mm
# i |korelacja| = 0,9 dają ok. 0,63 mm. Poniżej mapy nie liczymy, bo czas rośnie do godzin.
MIN_MAP_SD_MM = FIELDS_MIN_SD_MM * math.sqrt(1 - FIELDS_MAX_ABS_CORR)

_GRID_MM = 1.0
_MAX_STEP_MM = 5.0
# Krok węzłów σ/3 daje błąd splajnu rzędu 0,001 pkt; przy kroku σ byłoby to ok. 0,2 pkt.
_STEPS_PER_SD = 3.0
# Profil zmienia się z punktem celowania w skali h, więc węzły muszą być gęste także wobec h.
_STEPS_PER_H = 3.0
# Węzły poza r = 170, żeby warunek brzegowy splajnu nie psuł mapy przy krawędzi.
_MARGIN_STEPS = 4
# Zapas na błąd splajnu przy wyborze punktów, które liczymy dokładnie.
_SPLINE_SLACK = 0.02
# Różnicę oczekiwanych punktów do tej wartości traktujemy jak remis.
_TIE_POINTS = 1e-6
# Promienie dalsze niż tyle odchyleń pomijamy: strata najwyżej 60 · exp(−32) ≈ 1e-12 pkt.
MAX_DISTANCE = 8.0

_SCORES = np.array([segment_score(name) for name in SEGMENT_ORDER], dtype=float)


def expected_points(
    points: ArrayLike,
    shared: Profile,
    targets: TargetInput,
    *,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
    chunk: int = CHUNK_POINTS,
) -> NDArray[np.float64]:
    """Oczekiwane punkty jednej lotki dla punktów celowania (n, 2) w mm.

    Liczy porcjami po chunk punktów; wynik nie zależy od wielkości porcji.
    """
    if chunk < 1:
        raise ValueError("porcja musi mieć co najmniej 1 punkt")
    points = np.asarray(points, dtype=float)
    if points.ndim != 2 or points.shape[1] != 2:
        raise ValueError(f"punkty mają mieć kształt (n, 2), a mają {points.shape}")
    out = np.empty(points.shape[0])
    for start in range(0, points.shape[0], chunk):
        part = points[start : start + chunk]
        shifts, covs = profiles_at(part, shared, targets, k=k, h=h)
        probs = segment_probabilities(part + shifts, covs, max_distance=MAX_DISTANCE)
        out[start : start + chunk] = probs @ _SCORES
    return out


@dataclass(frozen=True)
class AimPoint:
    point: tuple[float, float]  # mm
    segment: str
    expected: float  # punkty jednej lotki


@dataclass(frozen=True)
class AimRegion:
    """Spójny obszar celów, które dają prawie tyle samo punktów co najlepszy."""

    best: AimPoint
    area_mm2: int


@dataclass(frozen=True)
class AimMap:
    axis: NDArray[np.float64]  # współrzędne siatki w mm, te same dla x i y
    expected: NDArray[np.float64]  # [ix, iy], punkty jednej lotki, NaN dla r > 170 mm
    best: AimPoint
    regions: tuple[AimRegion, ...]  # od najlepszego
    tolerance: float


def smallest_sd(covs: NDArray, what: str) -> float:
    """Najmniejsze odchylenie standardowe w dowolnym kierunku wśród kowariancji (n, 2, 2).

    Poniżej MIN_MAP_SD_MM błąd: czas całki rośnie do godzin. what to nazwa tego, co liczymy.
    """
    xx, xy, yy = covs[:, 0, 0], covs[:, 0, 1], covs[:, 1, 1]
    smallest = (xx + yy) / 2 - np.hypot((xx - yy) / 2, xy)
    sd = math.sqrt(max(float(smallest.min()), 0.0))
    if sd < MIN_MAP_SD_MM * (1 - 1e-9):
        found, limit = (f"{v:.2f}".replace(".", ",") for v in (sd, MIN_MAP_SD_MM))
        raise ProfileError(f"najmniejszy rozrzut to {found} mm, a {what} liczymy od {limit} mm")
    return sd


def _best_index(points: NDArray, values: NDArray) -> int:
    """Największa wartość; przy remisie punkt bliżej środka tarczy, potem mniejsze x i y."""
    ties = np.flatnonzero(values >= values.max() - _TIE_POINTS)
    x, y = points[ties, 0], points[ties, 1]
    return int(ties[np.lexsort((y, x, x * x + y * y))[0]])


def _regions(points: NDArray, values: NDArray, labels: NDArray) -> tuple[AimRegion, ...]:
    """Obszary od najlepszego; labels to numer obszaru każdego punktu."""
    remaining = []
    for number in np.unique(labels):
        idx = np.flatnonzero(labels == number)
        best = idx[_best_index(points[idx], values[idx])]
        x, y = float(points[best, 0]), float(points[best, 1])
        remaining.append(
            AimRegion(AimPoint((x, y), segment_at(x, y), float(values[best])), idx.size)
        )
    ordered = []
    while remaining:
        best = _best_index(
            np.array([region.best.point for region in remaining]),
            np.array([region.best.expected for region in remaining]),
        )
        ordered.append(remaining.pop(best))
    return tuple(ordered)


def aim_map(
    shared: Profile,
    targets: TargetInput,
    *,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
    tolerance: float = TOLERANCE_POINTS,
    chunk: int = CHUNK_POINTS,
) -> AimMap:
    """Oczekiwane punkty jednej lotki co 1 mm w r ≤ 170 mm i najlepszy cel.

    regions to osobne obszary celów gorszych od najlepszego najwyżej o tolerance punktu na
    lotkę. Gęstość węzłów wyznacza h i najmniejszy rozrzut profilu połączonego na siatce; zbyt
    mały rozrzut kończy się błędem.
    """
    if not tolerance >= 0:
        raise ValueError("tolerancja musi być nieujemna")

    def exact(points: NDArray) -> NDArray:
        return expected_points(points, shared, targets, k=k, h=h, chunk=chunk)

    half = round(R_DOUBLE_OUTER / _GRID_MM)
    axis = np.arange(-half, half + 1) * _GRID_MM
    x, y = np.meshgrid(axis, axis, indexing="ij")
    inside = np.hypot(x, y) <= R_DOUBLE_OUTER
    grid = np.stack([x[inside], y[inside]], axis=1)

    sd = smallest_sd(profiles_at(grid, shared, targets, k=k, h=h)[1], "mapę")

    step = min(_MAX_STEP_MM, sd / _STEPS_PER_SD, h / _STEPS_PER_H)
    if step <= _GRID_MM:
        values = exact(grid)
    else:
        count = math.ceil(R_DOUBLE_OUTER / step) + _MARGIN_STEPS
        nodes = np.arange(-count, count + 1) * step
        node_x, node_y = np.meshgrid(nodes, nodes, indexing="ij")
        at_nodes = exact(np.stack([node_x.ravel(), node_y.ravel()], axis=1))
        spline = RectBivariateSpline(nodes, nodes, at_nodes.reshape(node_x.shape))
        values = spline(axis, axis)[inside]
        close = values >= values.max() - tolerance - _SPLINE_SLACK
        values[close] = exact(grid[close])

    expected = np.full(x.shape, np.nan)
    expected[inside] = values
    near = np.zeros(x.shape, dtype=bool)
    near[inside] = values >= values.max() - tolerance
    labels, _ = label(near, structure=np.ones((3, 3)))
    regions = _regions(np.stack([x[near], y[near]], axis=1), expected[near], labels[near])
    return AimMap(axis, expected, regions[0].best, regions, tolerance)
