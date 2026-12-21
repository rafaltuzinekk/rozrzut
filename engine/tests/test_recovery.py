"""Odzyskiwanie znanego rozrzutu w symulacji (SPEC, „Wartości kontrolne”).

99 lotek w BULL, przesunięcie (4, −7), rozrzut 19 × 26 mm, korelacja 0. Lotki dalej niż 225,5 mm
od środka tarczy zapisujemy jak w aplikacji: pudło bez pozycji. Ziarna są ustalone raz i się ich
nie zmienia.
"""

import math

import numpy as np
import pytest

from rozrzut.board import R_BOARD_EDGE
from rozrzut.profile import target_profile

N_THROWS = 99
SHIFT = (4.0, -7.0)
SD = (19.0, 26.0)
COORD_LIMIT_MM = 3.0

SEED_COORDS_SHORT = 20190
SEED_COORDS_FULL = 20191


def simulate(rng: np.random.Generator) -> tuple[np.ndarray, int]:
    """Lotki z pozycją i liczba pudeł bez pozycji."""
    cov = np.diag([SD[0] ** 2, SD[1] ** 2])
    points = rng.multivariate_normal(SHIFT, cov, size=N_THROWS)
    on_board = np.hypot(points[:, 0], points[:, 1]) <= R_BOARD_EDGE
    return points[on_board], int((~on_board).sum())


def rmse_from_coordinates(repetitions: int, seed: int) -> tuple[float, float]:
    rng = np.random.default_rng(seed)
    errors = []
    for _ in range(repetitions):
        points, censored = simulate(rng)
        sd = target_profile("BULL", points, n_censored=censored).sd
        errors.append((sd[0] - SD[0], sd[1] - SD[1]))
    err = np.array(errors)
    return tuple(float(v) for v in np.sqrt((err**2).mean(axis=0)))


def test_recovery_from_coordinates_short() -> None:
    rmse = rmse_from_coordinates(30, SEED_COORDS_SHORT)
    assert all(math.isfinite(v) for v in rmse)
    assert rmse[0] < COORD_LIMIT_MM and rmse[1] < COORD_LIMIT_MM, rmse


@pytest.mark.slow
def test_recovery_from_coordinates_full() -> None:
    rmse = rmse_from_coordinates(200, SEED_COORDS_FULL)
    print(f"\nRMSE ze współrzędnych, 200 powtórzeń: oś x {rmse[0]:.2f} mm, oś y {rmse[1]:.2f} mm")
    assert rmse[0] < COORD_LIMIT_MM and rmse[1] < COORD_LIMIT_MM, rmse
