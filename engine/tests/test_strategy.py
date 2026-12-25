"""Najlepsza strategia 501 (SPEC, „Strategia 501”)."""

import json
import math
from functools import cache
from pathlib import Path

import numpy as np
import pytest

from rozrzut.aim import expected_points
from rozrzut.board import R_BOARD_EDGE, segment_at, single_center, target_center
from rozrzut.fields import segment_probability_map
from rozrzut.leg import Estimate, Strategy, simulate_legs
from rozrzut.profile import H_DEFAULT_MM, Profile, ProfileError, TargetInput, profile_at
from rozrzut.rules import score_after
from rozrzut.strategy import (
    Solution,
    StrategyTable,
    aim_grid,
    best_strategy,
    drift_corrected,
    evaluate,
    first_dart_visits,
    named_aims,
    simple_strategy,
    solve,
    switch_at,
    tabulate,
)

CONTROL_DIR = Path(__file__).resolve().parents[2] / "shared" / "control"
CONTROL = json.loads((CONTROL_DIR / "strategy.json").read_text(encoding="utf-8"))
LEG_CONTROL = json.loads((CONTROL_DIR / "leg.json").read_text(encoding="utf-8"))
AIM_NAMES = list(CONTROL["aims"])
AIMS = np.array(list(CONTROL["aims"].values()))
CASE_IDS = [str(case["sd"]) for case in CONTROL["cases"]]

GOOD = Profile.from_sd((0.0, 0.0), (9.0, 7.0), 0.0)
DRIFTING = Profile.from_sd((-9.0, 4.0), (26.0, 36.0), 0.0)


def to_profile(case: dict) -> Profile:
    return Profile.from_sd(tuple(case["shift"]), tuple(case["sd"]), case["corr"])


@cache
def control_solution(index: int) -> Solution:
    return solve(AIMS, to_profile(CONTROL["cases"][index]), {})


def aim_name(point: tuple[float, float]) -> str:
    distance = np.hypot(*(AIMS - np.array(point)).T)
    assert distance.min() < 1e-9
    return AIM_NAMES[int(distance.argmin())]


def bust_probability(point: tuple[float, float], remaining: int, profile: Profile) -> float:
    mean = np.array(point) + profile.shift
    probabilities = segment_probability_map(mean, profile.matrix())
    return sum(p for name, p in probabilities.items() if score_after(remaining, name) is None)


# --- wartości kontrolne --------------------------------------------------------------------


@pytest.mark.parametrize("index", range(len(CASE_IDS)), ids=CASE_IDS)
def test_control_visits_and_darts(index: int) -> None:
    solution = control_solution(index)
    tolerance = CONTROL["relative_tolerance"]
    for row in CONTROL["cases"][index]["values"]:
        start = row["start"]
        assert solution.expected_visits[start] == pytest.approx(
            row["expected_visits"], rel=tolerance
        )
        assert solution.expected_darts[start] == pytest.approx(row["expected_darts"], rel=tolerance)


@pytest.mark.parametrize("index", range(len(CASE_IDS)), ids=CASE_IDS)
def test_control_decisions(index: int) -> None:
    solution = control_solution(index)
    states = CONTROL["cases"][index]["decisions"]
    found = [
        aim_name(solution.aim(state["visit_start"], state["remaining"], state["darts"]))
        for state in states
    ]
    assert found == [state["aim"] for state in states]


def test_named_aims_are_the_control_aims() -> None:
    aims = named_aims()
    assert set(aims) == set(AIM_NAMES)
    for name, point in CONTROL["aims"].items():
        assert aims[name] == pytest.approx(point, abs=1e-5)


@pytest.mark.parametrize("case", LEG_CONTROL["cases"], ids=lambda case: str(case["sd"]))
def test_simple_strategy_has_exact_control_values(case: dict) -> None:
    result = evaluate(simple_strategy, to_profile(case), {})
    for leg in case["legs"]:
        for name, values in (("expected_visits", result.visits), ("expected_darts", result.darts)):
            # Wartości kontrolne mają 4 miejsca po przecinku.
            assert values[leg["start"]] == pytest.approx(leg[name], abs=1e-4)


# --- własności strategii -------------------------------------------------------------------


def test_almost_no_spread_finishes_in_the_fewest_visits() -> None:
    solution = solve(AIMS, Profile.from_sd((0.0, 0.0), (0.1, 0.1), 0.0), {})
    assert solution.expected_visits[501] == pytest.approx(3, abs=1e-6)
    assert solution.expected_visits[170] == pytest.approx(1, abs=1e-6)


def test_larger_spread_does_not_shorten_leg_for_chosen_spreads() -> None:
    """Kontrola rozsądku dla wybranych rozrzutów i 81 celów, a nie ogólna zasada.

    Gwarancja wymaga dowolnego wyboru punktu: wtedy gracz celniejszy może sam dodać losowe
    przesunięcie do celu i odtworzyć gorszego. Przy ustalonej liście celów tak nie jest, np. gdy
    jedynym celem jest S20, bez rozrzutu nie da się skończyć (test_aims_without_finish).
    """
    spreads = (0.1, 1.0, 2.0, 3.0, 5.0, 9.0, 20.0, 40.0)
    visits = [
        solve(AIMS, Profile.from_sd((0.0, 0.0), (sd, sd), 0.0), {}).expected_visits[2:]
        for sd in spreads
    ]
    for smaller, larger in zip(visits, visits[1:], strict=False):
        assert np.all(larger >= smaller - 1e-6)


def assert_close(estimate: Estimate, exact: float) -> None:
    assert estimate.error > 0
    assert abs(estimate.value - exact) < 4 * estimate.error, (
        f"symulacja {estimate.value:.5f} ± {estimate.error:.5f}, obliczenia {exact:.5f}"
    )


@pytest.mark.parametrize("start", [501, 48])
@pytest.mark.parametrize("index", range(len(CASE_IDS)), ids=CASE_IDS)
def test_simulation_agrees(index: int, start: int) -> None:
    solution = control_solution(index)
    profile = to_profile(CONTROL["cases"][index])
    sample = simulate_legs(solution.aim, profile, {}, start=start, n_legs=40_000, seed=11)
    assert sample.n_unfinished == 0
    assert_close(sample.expected_visits, solution.expected_visits[start])
    assert_close(sample.expected_darts, solution.expected_darts[start])


def test_simulation_agrees_when_profile_depends_on_aim() -> None:
    targets = {"D20": (100, Profile.from_sd((5.0, -6.0), (30.0, 20.0), 0.3)), "T19": (100, GOOD)}
    solution = solve(AIMS, DRIFTING, targets)
    sample = simulate_legs(solution.aim, DRIFTING, targets, start=170, n_legs=20_000, seed=12)
    assert_close(sample.expected_visits, solution.expected_visits[170])
    assert_close(sample.expected_darts, solution.expected_darts[170])


def test_last_dart_at_17_depends_on_start_of_visit() -> None:
    solution = control_solution(0)
    assert aim_name(solution.aim(99, 17, 1)) == "S9"
    # Od 40 lepiej wrócić do 40 niż zostać z małą podwójną: celowy „bust”.
    assert bust_probability(solution.aim(40, 17, 1), 17, GOOD) > 0.95


def test_much_worse_profile_on_d20_changes_target_instead_of_aiming_beside_it() -> None:
    bad = {"D20": (1000, Profile.from_sd((0.0, 0.0), (40.0, 40.0), 0.0))}
    aims = np.concatenate([aim_grid(8.0), AIMS])
    d20 = np.array(target_center("D20"))
    before = solve(aims, GOOD, {}, max_score=40).aim(40, 40, 3)
    assert math.dist(before, d20) < H_DEFAULT_MM
    after = solve(aims, GOOD, bad, max_score=40).aim(40, 40, 3)
    assert math.dist(after, d20) > H_DEFAULT_MM


@pytest.mark.parametrize("profile", [GOOD, DRIFTING], ids=["celny", "ze znoszeniem"])
def test_more_aims_never_hurt(profile: Profile) -> None:
    few = solve(AIMS, profile, {}).expected_visits[2:]
    more = solve(np.concatenate([aim_grid(12.0), AIMS]), profile, {}).expected_visits[2:]
    assert np.all(more <= few + 1e-6)
    simple = evaluate(simple_strategy, profile, {}).visits[2:]
    assert np.all(few <= simple + 1e-6)


def test_evaluate_repeats_values_of_solution() -> None:
    solution = control_solution(2)
    result = evaluate(solution.aim, DRIFTING, {})
    assert result.visits[2:] == pytest.approx(solution.expected_visits[2:], rel=1e-7)
    assert result.darts[2:] == pytest.approx(solution.expected_darts[2:], rel=1e-7)


# --- powyżej 170: maksimum oczekiwanych punktów --------------------------------------------


@pytest.mark.parametrize("index", range(len(CASE_IDS)), ids=CASE_IDS)
def test_first_dart_in_the_best_aim_gives_the_value_of_the_strategy(index: int) -> None:
    solution = control_solution(index)
    profile = to_profile(CONTROL["cases"][index])
    for score in (2, 3, 32, 40, 61, 100, 170, 180, 501):
        values = first_dart_visits(solution, score, AIMS, profile, {})
        expected = solution.expected_visits[score]
        best = AIM_NAMES.index(aim_name(solution.aim(score, score, 3)))
        assert values[best] == pytest.approx(expected, rel=1e-8)
        assert values.min() >= expected - 1e-7


def test_first_dart_value_agrees_with_another_strategy() -> None:
    # Strategia, która od 40 zaczyna środkiem D16, a dalej gra tak samo jak najlepsza.
    solution = control_solution(0)
    profile = to_profile(CONTROL["cases"][0])
    point = target_center("D16")

    def strategy(visit_start: int, remaining: int, darts_in_hand: int) -> tuple[float, float]:
        if (visit_start, darts_in_hand) == (40, 3):
            return point
        return solution.aim(visit_start, remaining, darts_in_hand)

    changed = evaluate(strategy, profile, {}).visits[40]
    first = first_dart_visits(solution, 40, [point], profile, {})[0]
    # W ocenie strategii powrót do 40 kosztuje jej własną wartość, a w mapie najlepszą.
    returns = return_probability(strategy, 40, profile)
    best = solution.expected_visits[40]
    assert changed == pytest.approx(best + (first - best) / (1 - returns), rel=1e-6)


def return_probability(strategy: Strategy, start: int, profile: Profile) -> float:
    """Szansa, że podejście od start kończy się wynikiem start."""

    @cache
    def after(remaining: int, darts: int) -> float:
        if darts == 0:
            return float(remaining == start)
        aim = np.array(strategy(start, remaining, darts)) + profile.shift
        total = 0.0
        for name, p in segment_probability_map(aim, profile.matrix()).items():
            left = score_after(remaining, name)
            if left != 0:
                total += p * (1.0 if left is None else after(left, darts - 1))
        return total

    return after(start, 3)


def losses_above_170(profile: Profile, targets: TargetInput, step: float) -> np.ndarray:
    """Strata w podejściach dla startów 171–501, gdy powyżej 170 celujemy w maksimum punktów."""
    aims = np.concatenate([aim_grid(step), AIMS])
    best = solve(aims, profile, targets)
    x, y = aims[expected_points(aims, profile, targets).argmax()].tolist()
    rule = switch_at(170, lambda *state: (x, y), best.aim)
    return (evaluate(rule, profile, targets).visits - best.expected_visits)[171:]


def assert_points_are_enough(losses: np.ndarray) -> None:
    assert losses.min() > -1e-6  # najlepszej strategii nie da się poprawić
    assert losses[-1] < 0.002
    assert losses.max() < 0.02


@pytest.mark.parametrize("sd", [(9.0, 7.0), (20.0, 20.0)], ids=str)
def test_most_points_are_enough_above_170(sd: tuple[float, float]) -> None:
    assert_points_are_enough(losses_above_170(Profile.from_sd((0.0, 0.0), sd, 0.0), {}, 12.0))


@pytest.mark.slow
@pytest.mark.parametrize(
    ("shift", "sd", "corr"),
    [
        ((0.0, 0.0), (8.8, 6.2), 0.0),
        ((0.0, 0.0), (9.0, 7.0), 0.0),
        ((-6.0, 4.0), (9.0, 7.0), 0.3),
        ((0.0, 0.0), (14.0, 14.0), 0.0),
        ((0.0, 0.0), (20.0, 20.0), 0.0),
        ((0.0, 0.0), (30.0, 30.0), 0.0),
        ((-9.0, 4.0), (26.0, 36.0), 0.0),
        ((0.0, 0.0), (40.0, 50.0), 0.0),
    ],
    ids=str,
)
def test_most_points_are_enough_on_fine_grid(
    shift: tuple[float, float], sd: tuple[float, float], corr: float
) -> None:
    assert_points_are_enough(losses_above_170(Profile.from_sd(shift, sd, corr), {}, 4.0))


# --- siatka celów --------------------------------------------------------------------------


def test_aim_grid_covers_the_board() -> None:
    grid = aim_grid(4.0)
    radius = np.hypot(*grid.T)
    assert radius.max() <= R_BOARD_EDGE
    assert len(grid) == pytest.approx(math.pi * R_BOARD_EDGE**2 / 16, rel=0.01)
    assert [0.0, 0.0] in grid.tolist()
    assert np.hypot(*aim_grid(4.0, 170.0).T).max() <= 170.0


@pytest.mark.parametrize(("step", "radius"), [(0.0, 170.0), (math.nan, 170.0), (4.0, -1.0)])
def test_wrong_grid(step: float, radius: float) -> None:
    with pytest.raises(ValueError, match="dodatnie"):
        aim_grid(step, radius)


def test_finer_steps_improve_and_stay_on_the_board() -> None:
    coarse = best_strategy(DRIFTING, {}, steps=(16.0,))
    finer = best_strategy(DRIFTING, {}, steps=(16.0, 8.0))
    assert np.all(finer.expected_visits[2:] <= coarse.expected_visits[2:] + 1e-6)
    assert finer.expected_visits[501] < coarse.expected_visits[501]
    assert np.hypot(*finer.table.points.T).max() <= R_BOARD_EDGE
    simple = evaluate(simple_strategy, DRIFTING, {}).visits[2:]
    assert np.all(finer.expected_visits[2:] <= simple + 1e-6)


@pytest.mark.slow
def test_default_grid_for_accurate_player() -> None:
    solution = best_strategy(GOOD, {})
    # Dalsze zagęszczenie do 0,5 mm daje przy celach do 170 mm 5,7872.
    assert 5.785 < solution.expected_visits[501] < 5.789
    # Przy 17 od 99 S9 i S13 są prawie równe, więc sprawdzamy sens celu, a nie nazwę pola.
    point = solution.aim(99, 17, 1)
    segment = segment_at(*point)
    assert segment.startswith("S")
    assert (17 - int(segment[1:])) % 2 == 0
    assert bust_probability(point, 17, GOOD) < 0.01


def test_too_small_spread_for_grid() -> None:
    with pytest.raises(ProfileError, match="najmniejszy rozrzut to 0,10 mm.*0,63 mm"):
        best_strategy(Profile.from_sd((0.0, 0.0), (0.1, 0.1), 0.0), {})


# --- remisy i błędne dane ------------------------------------------------------------------


@pytest.mark.parametrize("order", [(0, 1, 2, 3), (3, 2, 1, 0)], ids=["po kolei", "odwrotnie"])
def test_tie_goes_to_the_point_closer_to_the_center(order: tuple[int, ...]) -> None:
    # Przy rozrzucie 0,1 mm trzy punkty na D1 trafiają zawsze, a pudło za pierwszą lotką nic nie
    # kosztuje, więc wszystkie cztery cele dają dokładnie jedno podejście.
    exact = Profile.from_sd((0.0, 0.0), (0.1, 0.1), 0.0)
    direction = np.array(target_center("D1")) / 166.0
    aims = np.array([direction * r for r in (167.0, 164.0, 300.0, 166.0)])
    solution = solve(aims[list(order)], exact, {}, max_score=2)
    assert solution.expected_visits[2] == pytest.approx(1)
    assert solution.aim(2, 2, 3) == pytest.approx(tuple(direction * 164.0))


def test_unreachable_state_is_an_error() -> None:
    solution = control_solution(0)
    for state in [(100, 99, 3), (100, 101, 2), (180, 10, 2), (40, 1, 1), (40, 40, 0), (502, 2, 1)]:
        with pytest.raises(ValueError, match="nie da się dojść"):
            solution.aim(*state)


def test_table_without_some_states_cannot_be_evaluated() -> None:
    partial = solve(AIMS, GOOD, {}, max_score=40).table
    with pytest.raises(ValueError, match="brak celu dla wyniku 41"):
        evaluate(partial, GOOD, {})


def test_aims_without_finish() -> None:
    exact = Profile.from_sd((0.0, 0.0), (0.1, 0.1), 0.0)
    with pytest.raises(ValueError, match="z wyniku 2 nie da się skończyć"):
        solve(np.array([single_center(20, "outer")]), exact, {})
    with pytest.raises(ValueError, match="z wyniku 2 nie da się skończyć"):
        evaluate(lambda *state: target_center("T20"), exact, {})


@pytest.mark.parametrize(
    "aims",
    [np.empty((0, 2)), np.zeros(2), np.zeros((3, 3)), [[math.nan, 0.0]], [[0.0, 1001.0]]],
    ids=["pusta", "jeden wymiar", "trzy kolumny", "nan", "za daleko"],
)
def test_wrong_aims(aims: object) -> None:
    with pytest.raises(ValueError, match="cele mają być"):
        solve(aims, GOOD, {})


# --- prosta zasada i wyrównanie znoszenia --------------------------------------------------


def test_switch_uses_current_score() -> None:
    above, below = (lambda *state: (1.0, 1.0)), (lambda *state: (2.0, 2.0))
    strategy = switch_at(170, above, below)
    assert strategy(171, 171, 3) == (1.0, 1.0)
    assert strategy(170, 170, 3) == (2.0, 2.0)
    assert strategy(230, 170, 2) == (2.0, 2.0)


def test_drift_corrected_aim_lands_in_the_center() -> None:
    targets = {"D20": (100, Profile.from_sd((15.0, -12.0), (30.0, 20.0), 0.3))}
    centers = np.array(list(named_aims().values()))
    corrected = drift_corrected(centers, DRIFTING, targets)
    for center, point in zip(centers, corrected, strict=True):
        shift = profile_at(tuple(point), DRIFTING, targets).shift
        assert point + shift == pytest.approx(center, abs=1e-6)


def test_table_repeats_strategy() -> None:
    table = tabulate(simple_strategy)
    assert isinstance(table, StrategyTable)
    for state in [(501, 501, 3), (170, 60, 1), (40, 17, 1), (39, 39, 3)]:
        assert table(*state) == simple_strategy(*state)
