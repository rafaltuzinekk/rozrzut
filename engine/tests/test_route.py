"""Nazwa celu, droga i plan B (SPEC, „Droga i plan B”)."""

import json
from functools import cache
from pathlib import Path

import numpy as np
import pytest

from rozrzut.board import segment_at, single_center, target_center
from rozrzut.fields import SEGMENT_ORDER
from rozrzut.leg_chance import LegPlayer, aim_chances, leg_player
from rozrzut.profile import Profile
from rozrzut.route import FieldAim, Route, field_aims, find_route, name_aim
from rozrzut.strategy import (
    aim_grid,
    aim_probabilities,
    named_aims,
    simple_strategy,
    solve,
    switch_at,
)

SHARED = Path(__file__).resolve().parents[2] / "shared"
CONTROL = json.loads((SHARED / "control" / "leg_chance.json").read_text(encoding="utf-8"))
AUTHOR = json.loads((SHARED / "phone_profile.json").read_text(encoding="utf-8"))["author"]


def round_profile(sd: float) -> Profile:
    return Profile.from_sd((0.0, 0.0), (sd, sd), 0.0)


@cache
def control_player(name: str) -> LegPlayer:
    case = CONTROL["players"][name]
    profile = Profile.from_sd(tuple(case["shift"]), tuple(case["sd"]), case["corr"])
    return leg_player(simple_strategy, profile, {})


@cache
def author() -> LegPlayer:
    """Autor z profilem ostrożnym, z celami z siatki 8 mm."""

    def profile(numbers: list[float]) -> Profile:
        x, y, *cov = numbers
        return Profile((x, y), tuple(cov))

    shared = profile(AUTHOR["cautious"])
    targets = {
        name: (target["n"], profile(target["profile"]))
        for name, target in AUTHOR["targets"].items()
        if target["profile"]
    }
    solution = solve(np.concatenate([aim_grid(8.0), [*named_aims().values()]]), shared, targets)
    best = tuple(AUTHOR["best"]["point"])
    return leg_player(switch_at(170, lambda *_: best, solution.aim), shared, targets)


def names(route: Route) -> list[str]:
    return [aim.name for aim in route.aims]


def plan_b(route: Route) -> list[list[int | str]]:
    return [[option.points, option.next.name] for option in route.plan_b]


@pytest.mark.parametrize(
    "case", CONTROL["routes"], ids=lambda case: f"{case['remaining']}-{case['darts']}"
)
def test_control_routes(case: dict) -> None:
    remaining, darts = case["remaining"], case["darts"]
    # Prosta zasada nie patrzy na początek podejścia, więc bierzemy dowolny osiągalny.
    state = (remaining + 20 * (3 - darts), remaining, darts)
    route = find_route(control_player(case["player"]), state)
    assert names(route) == case["route"]
    assert route.leaves == case["leaves"]
    assert not route.ends_in_bust
    assert plan_b(route) == case["plan_b"]


# --- nazwa celu ----------------------------------------------------------------------------


def name(point: tuple[float, float], score: int, sd: float = 10.0) -> str:
    probabilities = aim_probabilities(np.array([point]), round_profile(sd), {})[0]
    return name_aim(point, score, probabilities).name


@pytest.mark.parametrize(
    ("point", "score", "expected"),
    [
        ((0.0, 103.0), 180, "T20"),
        (single_center(16, "outer"), 48, "S16"),
        ((0.0, 180.0), 100, "D20"),  # za drutem
        ((0.0, 155.0), 40, "D20"),  # od 150 mm przy kończącej podwójnej
        ((0.0, 155.0), 60, "S20"),
        ((0.0, 149.0), 40, "S20"),
        ((12.0, 2.0), 50, "DB"),
        ((0.0, 0.0), 170, "SB"),
        (target_center("T1"), 5, "T1"),
        (target_center("T1"), 4, "S1"),  # potrójna 1 zostawia 1
    ],
)
def test_aim_names(point: tuple[float, float], score: int, expected: str) -> None:
    assert name(point, score) == expected


def test_miss_is_never_a_name() -> None:
    # Przy 2 „bust” daje wszystko poza D1 i pudłem, a pudło jest tu bardziej prawdopodobne.
    assert name((0.0, 160.0), 2, sd=25.0) == "D1"


def test_tie_takes_the_field_with_more_points() -> None:
    # Przy 21 pojedyncza i potrójna 20 dają „bust”, a S1 i S5 leżą symetrycznie.
    assert name((0.0, 103.0), 21, sd=15.0) == "S5"


@pytest.mark.parametrize(("sd", "expected"), [(10.0, ("S8", True)), (60.0, ("S1", False))])
def test_deliberate_bust_keeps_the_real_field(sd: float, expected: tuple[str, bool]) -> None:
    point = single_center(8, "outer")
    found = name_aim(point, 3, aim_probabilities(np.array([point]), round_profile(sd), {})[0])
    assert (found.name, found.bust) == expected


@pytest.mark.parametrize(
    ("sd", "low", "high", "expected"),
    [(24.0, 0.90, 0.93, ("S8", True)), (28.0, 0.87, 0.90, ("S1", False))],
)
def test_deliberate_bust_starts_at_90_percent(
    sd: float, low: float, high: float, expected: tuple[str, bool]
) -> None:
    point = single_center(8, "outer")
    probabilities = aim_probabilities(np.array([point]), round_profile(sd), {})[0]
    # Przy 3 „bust” daje wszystko poza S1 i pudłem.
    chance = 1 - probabilities[SEGMENT_ORDER.index("S1")] - probabilities[SEGMENT_ORDER.index("0")]
    assert low < chance < high
    found = name_aim(point, 3, probabilities)
    assert (found.name, found.bust) == expected


# --- autor ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("state", "field", "expected"), [((93, 3, 1), "S1", "S1"), ((113, 3, 1), "T1", "S1")], ids=str
)
def test_author_avoids_bust_names(state: tuple[int, int, int], field: str, expected: str) -> None:
    route = find_route(author(), state)
    assert segment_at(*route.aims[0].point) == field
    assert names(route) == [expected]
    assert (route.leaves, route.ends_in_bust) == (2, False)


def test_author_aims_at_double_one_from_two() -> None:
    route = find_route(author(), (4, 2, 1))
    assert (names(route), route.leaves, route.ends_in_bust) == (["D1"], 0, False)


def test_author_route_ends_in_a_deliberate_bust() -> None:
    route = find_route(author(), (16, 3, 1))
    assert (names(route), route.leaves, route.ends_in_bust) == (["S8"], 16, True)
    assert route.plan_b == ()


def test_author_usual_route() -> None:
    route = find_route(author(), (48, 48, 3))
    assert (names(route), route.leaves, route.ends_in_bust) == (["S16", "D16"], 0, False)
    assert plan_b(route) == [[8, "D20"], [0, "S16"]]


def test_no_author_state_is_named_a_miss() -> None:
    player = author()
    index = player.table.index
    _, remaining, _ = np.nonzero(index >= 0)
    states = {(row, score) for row, score in zip(index[index >= 0], remaining, strict=True)}
    found = {
        name_aim(player.table.points[row], int(score), player.probabilities[row]).name
        for row, score in states
        if score <= 170
    }
    assert "0" not in found
    assert {"D16", "D20", "T19"} <= found


# --- droga ---------------------------------------------------------------------------------


def test_above_170_only_the_next_aim() -> None:
    for state in [(501, 501, 3), (171, 171, 3), (181, 171, 2)]:
        route = find_route(author(), state)
        assert names(route) == ["T19"]
        assert (route.leaves, route.ends_in_bust, route.plan_b) == (None, False, ())


def test_plan_b_with_a_tie_starts_from_more_points() -> None:
    # Przy równym rozrzucie w T20 pola 1 i 5 są tak samo prawdopodobne.
    player = control_player("20x20")
    assert [option.points for option in find_route(player, (170, 170, 3)).plan_b] == [20, 5]


def test_impossible_state_is_an_error() -> None:
    with pytest.raises(ValueError, match="nie da się dojść"):
        find_route(author(), (501, 40, 1))


# --- wybrany cel ---------------------------------------------------------------------------


@cache
def round_player(sd: float) -> LegPlayer:
    aims = np.concatenate([aim_grid(8.0), [*named_aims().values()]])
    solution = solve(aims, round_profile(sd), {})
    return leg_player(
        switch_at(170, lambda *_: target_center("T20"), solution.aim), round_profile(sd), {}
    )


def fields(sd: float, state: tuple[int, int, int]) -> dict[str, FieldAim]:
    rows = aim_probabilities(np.array([*named_aims().values()]), round_profile(sd), {})
    return field_aims(round_player(sd), state, round_player(sd), 40, rows)


def test_every_field_is_offered_once() -> None:
    found = fields(20.0, (501, 501, 3))
    assert set(found) == set(SEGMENT_ORDER) - {"DB", "0"}
    assert all(name == one.aim.name for name, one in found.items())


def test_a_single_takes_its_better_half() -> None:
    state = (60, 60, 3)
    rows = aim_probabilities(np.array([*named_aims().values()]), round_profile(20.0), {})
    player = round_player(20.0)
    chances = dict(
        zip(named_aims(), aim_chances(player, state, player, 40, rows)[0].tolist(), strict=True)
    )
    found = fields(20.0, state)
    halves = set()
    for number in range(1, 21):
        better = max(f"S{number}", f"s{number}", key=chances.__getitem__)
        halves.add(better[0])
        assert found[f"S{number}"].chance == chances[better]
        assert found[f"S{number}"].aim.point == named_aims()[better]
    assert halves == {"S", "s"}


def test_the_middle_is_a_double_only_at_50() -> None:
    at_50, at_75 = fields(20.0, (50, 50, 3)), fields(20.0, (75, 75, 3))
    assert ("DB" in at_50, "SB" in at_50) == (True, False)
    assert ("DB" in at_75, "SB" in at_75) == (False, True)
    assert at_50["DB"].aim.point == at_75["SB"].aim.point == (0.0, 0.0)


def test_another_field_may_be_better_than_the_strategy() -> None:
    # Strategia skraca lega, a nie patrzy na to, że rywalowi zostało 32. Na siatce 8 mm wygrywa
    # jeszcze T16, więc bierzemy gęstszą, tylko do 72.
    state, profile = (72, 72, 3), round_profile(10.0)
    centers = np.array([*named_aims().values()])
    solution = solve(np.concatenate([aim_grid(6.0), centers]), profile, {}, max_score=72)
    player = leg_player(
        lambda start, *rest: solution.aim(start, *rest) if start <= 72 else target_center("T20"),
        profile,
        {},
    )
    own = aim_chances(player, state, player, 32, player.probabilities[[player.table.index[state]]])
    found = field_aims(player, state, player, 32, aim_probabilities(centers, profile, {}))
    assert names(find_route(player, state))[0] == "S20"
    assert 100 * (found["T16"].chance - own[0][0]) == pytest.approx(1.85, abs=0.02)


@pytest.mark.parametrize(
    ("state", "first", "expected", "leaves", "bust"),
    [
        ((56, 56, 3), "S20", ["S20", "D18"], 0, False),
        ((56, 56, 3), "T20", ["T20"], 56, True),  # pole daje „bust”
        ((40, 40, 3), "D20", ["D20"], 0, False),
        ((40, 40, 3), "T20", ["T20"], 40, True),
        ((50, 50, 1), "DB", ["DB"], 0, False),
        ((60, 60, 1), "S20", ["S20"], 40, False),
        ((501, 501, 3), "D5", ["D5"], None, False),  # powyżej 170 tylko następny cel
        ((181, 181, 3), "T20", ["T20"], None, False),
    ],
    ids=str,
)
def test_route_from_a_chosen_field(
    state: tuple[int, int, int], first: str, expected: list[str], leaves: int | None, bust: bool
) -> None:
    chosen = fields(10.0, state)[first]
    route = find_route(round_player(10.0), state, chosen)
    assert route.aims[0] == chosen.aim
    assert (names(route), route.leaves, route.ends_in_bust) == (expected, leaves, bust)
    assert bool(route.plan_b) == (state[2] > 1 and state[1] <= 170 and not bust)


def test_plan_b_of_a_chosen_field_is_about_its_neighbours() -> None:
    chosen = fields(10.0, (60, 60, 3))["S16"]
    route = find_route(round_player(10.0), (60, 60, 3), chosen)
    assert {option.points for option in route.plan_b} <= {7, 8, 14, 32, 48}
    for option in route.plan_b:
        after = find_route(round_player(10.0), (60, 60 - option.points, 2))
        assert option.next == after.aims[0]
