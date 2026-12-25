"""Poziom ufności przedziałów z estimate_profile: jak często obejmują prawdziwy profil.

10 podejść po 3 lotki w BULL, znany profil, 1000 symulacji ze stałym ziarnem. Błąd Monte Carlo
pokrycia to ok. 0,7 pkt proc., więc zamiana 95% na 90% wychodzi poza dozwolony zakres.

Przedziały aplikacji (usuwanie po jednym podejściu) sprawdzamy tak samo dla profilu wspólnego: przy
jednym celu i przy trzech, z których dwa mają mało podejść.
"""

from datetime import date

import numpy as np
import pytest

from rozrzut.board import segment_at, target_center
from rozrzut.profile import Profile, estimate_profile
from rozrzut.throws import Series, Throw

TRUTH = Profile.from_sd((4.0, -7.0), (15.0, 20.0), 0.3)
SIMULATIONS = 1000
N_VISITS = 10
N_BOOT = 200
SEED = 20194
COVERAGE_RANGE = (0.925, 0.975)
JACKKNIFE_VISITS = ({"BULL": 10}, {"BULL": 10, "T20": 4, "D16": 3})


def _series(points: np.ndarray, target: str = "BULL") -> Series:
    center = target_center(target)
    throws = tuple(
        Throw(
            session_id="s",
            target=target,
            target_x_mm=center[0],
            target_y_mm=center[1],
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
    return Series("s", target, None, throws, "test")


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


def jackknife_coverage(visits: dict[str, int]) -> np.ndarray:
    """Pokrycie prawdy przez przedziały profilu wspólnego w aplikacji."""
    rng = np.random.default_rng(SEED)
    truth = (*TRUTH.shift, *TRUTH.sd, TRUTH.corr)
    hits = np.zeros(5)
    for _ in range(SIMULATIONS):
        series = [
            _series(
                rng.multivariate_normal(TRUTH.shift, TRUTH.matrix(), size=3 * n)
                + target_center(target),
                target,
            )
            for target, n in visits.items()
        ]
        ci = estimate_profile(series, intervals="jackknife").shared_ci
        assert ci is not None
        found = (ci.shift_x, ci.shift_y, ci.sd_x, ci.sd_y, ci.corr)
        hits += [i.low <= value <= i.high for i, value in zip(found, truth, strict=True)]
    return hits / SIMULATIONS


@pytest.mark.slow
@pytest.mark.parametrize("visits", JACKKNIFE_VISITS, ids=["jeden cel", "trzy cele"])
def test_app_intervals_cover_the_truth_in_95_percent_of_cases(visits: dict[str, int]) -> None:
    share = jackknife_coverage(visits)
    print("\nPokrycie w aplikacji (przesunięcie x, y, sd x, y, korelacja): ", share)
    assert np.all((share >= COVERAGE_RANGE[0]) & (share <= COVERAGE_RANGE[1])), share
