"""Symulacja lega (SPEC, „Strategia 501” i „Średnia z 3 lotek”)."""

import json
import math
from functools import cache
from pathlib import Path

import numpy as np
import pytest

from rozrzut.board import segment_at, target_center
from rozrzut.leg import Estimate, LegSample, simulate_legs
from rozrzut.profile import Profile
from rozrzut.rules import RulesError

SHARED = Path(__file__).resolve().parents[2] / "shared"
CONTROL = json.loads((SHARED / "control" / "leg.json").read_text(encoding="utf-8"))
CASES = CONTROL["cases"]
LEGS = [(i, leg) for i, case in enumerate(CASES) for leg in case["legs"]]
LEG_IDS = [f"{CASES[i]['sd']}-{leg['start']}" for i, leg in LEGS]
R_OUTER_SINGLE = 134.5

GOOD = Profile.from_sd((0.0, 0.0), (9.0, 7.0), 0.0)
EXACT = Profile.from_sd((0.0, 0.0), (0.1, 0.1), 0.0)
HOPELESS = Profile.from_sd((0.0, 0.0), (300.0, 300.0), 0.0)


def outer_single(number: int) -> tuple[float, float]:
    x, y = target_center(f"D{number}")
    scale = R_OUTER_SINGLE / math.hypot(x, y)
    return x * scale, y * scale


def simple_strategy(visit_start: int, remaining: int, darts_in_hand: int) -> tuple[float, float]:
    """Strategia opisana w shared/control/leg.json."""
    if remaining > 60:
        return target_center("T20")
    if remaining > 40:
        return outer_single(remaining - 40)
    if remaining % 2 == 0:
        return target_center(f"D{remaining // 2}")
    leave = next(p for p in (32, 16, 8, 4, 2) if p < remaining and remaining - p <= 20)
    return outer_single(remaining - leave)


def always_t20(visit_start: int, remaining: int, darts_in_hand: int) -> tuple[float, float]:
    return target_center("T20")


@cache
def control_sample(case: int, start: int) -> LegSample:
    c = CASES[case]
    profile = Profile.from_sd(tuple(c["shift"]), tuple(c["sd"]), c["corr"])
    return simulate_legs(simple_strategy, profile, {}, start=start, n_legs=100_000, seed=501)


def assert_close(estimate: Estimate, exact: float) -> None:
    assert estimate.error > 0
    assert abs(estimate.value - exact) < 4 * estimate.error, (
        f"symulacja {estimate.value:.5f} ± {estimate.error:.5f}, dokładnie {exact}"
    )


# --- strategia testowa ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("remaining", "segment"),
    [(501, "T20"), (61, "T20"), (60, "S20"), (41, "S1"), (40, "D20"), (2, "D1")]
    + [(39, "S7"), (33, "S1"), (31, "S15"), (17, "S1"), (5, "S1"), (3, "S1")],
)
def test_simple_strategy(remaining: int, segment: str) -> None:
    assert segment_at(*simple_strategy(remaining, remaining, 3)) == segment


# --- lotki i podejścia ---------------------------------------------------------------------


@pytest.mark.parametrize(("case", "leg"), LEGS, ids=LEG_IDS)
def test_control_darts_and_visits(case: int, leg: dict) -> None:
    sample = control_sample(case, leg["start"])
    assert sample.n_unfinished == 0
    assert sample.warnings == ()
    assert_close(sample.expected_darts, leg["expected_darts"])
    assert_close(sample.expected_visits, leg["expected_visits"])


def test_error_of_mean() -> None:
    sample = control_sample(0, 40)
    assert sample.expected_darts.value == sample.darts.mean()
    assert sample.expected_darts.error == pytest.approx(sample.darts.std(ddof=1) / 100_000**0.5)


def test_same_seed_gives_same_legs() -> None:
    a, b, c = (simulate_legs(simple_strategy, GOOD, {}, n_legs=500, seed=s) for s in (7, 7, 8))
    for name in ("darts", "visits", "remaining"):
        assert np.array_equal(getattr(a, name), getattr(b, name))
    assert not np.array_equal(a.darts, c.darts)


def test_strategy_gets_state_from_start_of_visit() -> None:
    seen = []

    def spy(visit_start: int, remaining: int, darts_in_hand: int) -> tuple[float, float]:
        seen.append((visit_start, remaining, darts_in_hand))
        return target_center("T20")

    # Zawsze T20 od 180: 180, 120, 60, a trzecia T20 to „bust” i powrót do 180.
    sample = simulate_legs(spy, EXACT, {}, start=180, n_legs=5, max_visits=2)
    assert seen == [(180, 180, 3), (180, 120, 2), (180, 60, 1)]
    assert sample.darts.tolist() == [6] * 5
    # Od 241 pierwsze podejście zostawia 61, a drugie to „bust” już pierwszą lotką.
    seen.clear()
    sample = simulate_legs(spy, EXACT, {}, start=241, n_legs=5, max_visits=3)
    assert seen == [(241, 241, 3), (241, 181, 2), (241, 121, 1), (61, 61, 3)]
    assert sample.darts.tolist() == [5] * 5
    assert sample.remaining.tolist() == [61] * 5


def test_strategy_may_depend_on_visit_start_and_darts() -> None:
    def strategy(visit_start: int, remaining: int, darts_in_hand: int) -> tuple[float, float]:
        if visit_start == 40 and darts_in_hand > 1:
            return (0.0, 300.0)
        return target_center("D20")

    sample = simulate_legs(strategy, EXACT, {}, start=40, n_legs=5)
    assert sample.darts.tolist() == [3] * 5


def test_almost_no_spread_finishes_40_with_one_dart() -> None:
    sample = simulate_legs(simple_strategy, EXACT, {}, start=40, n_legs=100)
    assert set(sample.darts.tolist()) == {1}
    assert set(sample.visits.tolist()) == {1}
    assert set(sample.remaining.tolist()) == {0}


def test_worse_profile_on_d20_makes_leg_longer() -> None:
    bad = Profile.from_sd((0.0, 0.0), (40.0, 40.0), 0.0)
    targets = {"T20": (1000, GOOD), "D20": (1000, bad)}
    plain = simulate_legs(simple_strategy, GOOD, {}, start=40, n_legs=5000)
    worse = simulate_legs(simple_strategy, GOOD, targets, start=40, n_legs=5000)
    assert worse.expected_darts.value > 2 * plain.expected_darts.value


# --- limit podejść i błędne dane -----------------------------------------------------------


def test_unfinished_legs_are_kept_and_reported() -> None:
    sample = simulate_legs(simple_strategy, HOPELESS, {}, n_legs=200, max_visits=20)
    unfinished = sample.remaining > 0
    assert 0 < sample.n_unfinished == unfinished.sum()
    assert np.all(sample.visits[unfinished] == 20)
    assert np.all(sample.remaining[unfinished] >= 2)
    assert sample.expected_darts.value == sample.darts.mean()
    (warning,) = sample.warnings
    assert f"{sample.n_unfinished} z 200" in warning
    assert "dolnym ograniczeniem" in warning


def test_leg_that_never_ends_stops_at_default_limit() -> None:
    sample = simulate_legs(always_t20, EXACT, {}, start=60, n_legs=10)
    assert sample.n_unfinished == 10
    assert sample.visits.tolist() == sample.darts.tolist() == [1000] * 10
    assert sample.remaining.tolist() == [60] * 10


@pytest.mark.parametrize("start", [1, 0, -5, 502, 40.5, True])
def test_wrong_start(start: object) -> None:
    with pytest.raises(RulesError, match="od 2 do 501"):
        simulate_legs(simple_strategy, GOOD, {}, start=start)  # type: ignore[arg-type]


def test_wrong_number_of_legs_or_visits() -> None:
    with pytest.raises(ValueError, match="co najmniej 2 legi"):
        simulate_legs(simple_strategy, GOOD, {}, n_legs=1)
    with pytest.raises(ValueError, match="co najmniej 1 podejście"):
        simulate_legs(simple_strategy, GOOD, {}, max_visits=0)


@pytest.mark.parametrize("point", [(math.nan, 0.0), (0.0, math.inf), (1.0,), None, "T20"], ids=str)
def test_wrong_point_from_strategy(point: object) -> None:
    with pytest.raises(ValueError, match="początek podejścia 40, wynik 40, lotki 3"):
        simulate_legs(lambda *state: point, GOOD, {}, start=40)  # type: ignore[arg-type,return-value]
