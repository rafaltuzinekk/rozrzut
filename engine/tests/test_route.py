"""Nazwa celu, droga i plan B (SPEC, „Droga i plan B”)."""

import json
from functools import cache
from pathlib import Path

import numpy as np
import pytest

from rozrzut.board import segment_at, single_center, target_center
from rozrzut.fields import SEGMENT_ORDER
from rozrzut.leg_chance import LegPlayer, leg_player
from rozrzut.profile import Profile
from rozrzut.route import Route, find_route, name_aim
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
