"""Poziom ufności przedziałów z estimate_profile: jak często obejmują prawdziwy profil.

10 podejść po 3 lotki w BULL, znany profil, 1000 symulacji ze stałym ziarnem. Błąd Monte Carlo
pokrycia to ok. 0,7 pkt proc., więc zamiana 95% na 90% wychodzi poza dozwolony zakres.
"""

from datetime import date

import numpy as np
import pytest

from rozrzut.board import segment_at
from rozrzut.profile import Profile, estimate_profile
from rozrzut.throws import Series, Throw

TRUTH = Profile.from_sd((4.0, -7.0), (15.0, 20.0), 0.3)
SIMULATIONS = 1000
N_VISITS = 10
N_BOOT = 200
SEED = 20194
COVERAGE_RANGE = (0.925, 0.975)


def _series(points: np.ndarray) -> Series:
    throws = tuple(
        Throw(
            session_id="s",
            target="BULL",
            target_x_mm=0.0,
            target_y_mm=0.0,
            throw_no=i + 1,
            visit=i // 3 + 1,
            dart=i % 3 + 1,
            x_mm=float(x),
            y_mm=float(y),
            segment=segment_at(float(x), float(y)),
            time=date(2026, 12, 21),
            line=i + 2,
        )
        for i, (x, y) in enumerate(points)
    )
    return Series("s", "BULL", None, throws, "test")


def coverage() -> np.ndarray:
    """Pokrycie prawdy dla: przesunięcia x i y, sd x i y, korelacji."""
    rng = np.random.default_rng(SEED)
    truth = (*TRUTH.shift, *TRUTH.sd, TRUTH.corr)
    hits = np.zeros(5)
    for simulation in range(SIMULATIONS):
        points = rng.multivariate_normal(TRUTH.shift, TRUTH.matrix(), size=3 * N_VISITS)
        ci = estimate_profile([_series(points)], n_boot=N_BOOT, seed=simulation).targets["BULL"].ci
        assert ci is not None
        intervals = (ci.shift_x, ci.shift_y, ci.sd_x, ci.sd_y, ci.corr)
        hits += [i.low <= value <= i.high for i, value in zip(intervals, truth, strict=True)]
    return hits / SIMULATIONS


@pytest.mark.slow
def test_intervals_cover_the_truth_in_95_percent_of_cases() -> None:
    share = coverage()
    print("\nPokrycie (przesunięcie x, y, sd x, y, korelacja): ", share)
    assert np.all((share >= COVERAGE_RANGE[0]) & (share <= COVERAGE_RANGE[1])), share
