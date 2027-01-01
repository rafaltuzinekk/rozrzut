"""Szansa na lega (SPEC, „Szansa na lega”)."""

import json
import math
from collections.abc import Callable
from dataclasses import dataclass, replace
from functools import cache
from pathlib import Path

import numpy as np
import pytest

from rozrzut.board import target_center
from rozrzut.fields import SEGMENT_ORDER
from rozrzut.leg_chance import LegPlayer, aim_chances, finish_chance, leg_chance, leg_player
from rozrzut.profile import Profile
from rozrzut.rules import BUST, after_table, score_after
from rozrzut.strategy import (
    aim_grid,
    aim_probabilities,
    evaluate,
    named_aims,
    simple_strategy,
    solve,
    switch_at,
    tabulate,
)

SHARED = Path(__file__).resolve().parents[2] / "shared"
CONTROL = json.loads((SHARED / "control" / "leg_chance.json").read_text(encoding="utf-8"))
TOL = CONTROL["absolute_tolerance"]
# Sumy urywamy przy 1e-6, a w porównaniu są dwie takie sumy.
TOL_CUT = 2e-6

DRIFTING = Profile.from_sd((-6.0, 4.0), (9.0, 7.0), 0.3)
WIDE = Profile.from_sd((5.0, -5.0), (22.0, 28.0), 0.2)
HOPELESS = Profile.from_sd((0.0, 0.0), (300.0, 300.0), 0.0)
PROFILES = {"drifting": DRIFTING, "wide": WIDE}


type State = tuple[int, int, int]


def control_profile(name: str) -> Profile:
    case = CONTROL["players"][name]
    return Profile.from_sd(tuple(case["shift"]), tuple(case["sd"]), case["corr"])


@cache
def simple_player(name: str) -> LegPlayer:
    return leg_player(simple_strategy, control_profile(name), {})


@cache
def best_player(name: str) -> LegPlayer:
    """Najlepsza strategia do 170 na rzadkiej siatce, a wyżej T19."""
    aims = np.concatenate([aim_grid(20.0), list(named_aims().values())])
    solution = solve(aims, PROFILES[name], {})
    strategy = switch_at(170, lambda *_: target_center("T19"), solution.aim)
    return leg_player(strategy, PROFILES[name], {})


@dataclass(frozen=True)
class Pair:
    """Dwaj różni gracze. Liczymy ich dopiero w teście, raz na proces."""

    name: str
    players: Callable[[], tuple[LegPlayer, LegPlayer]]
    profiles: tuple[Profile, Profile]

    def __call__(self) -> tuple[LegPlayer, LegPlayer]:
        return self.players()


PAIRS = [
    pytest.param(pair, id=pair.name)
    for pair in (
        Pair(
            "prosta",
            lambda: (simple_player("9x7"), simple_player("20x20")),
            (control_profile("9x7"), control_profile("20x20")),
        ),
        Pair(
            "najlepsza",
            lambda: (best_player("wide"), best_player("drifting")),
            (WIDE, DRIFTING),
        ),
    )
]


# --- wartości kontrolne --------------------------------------------------------------------


@pytest.mark.parametrize("case", CONTROL["visits"], ids=lambda c: f"{c['player']}-{c['start']}")
def test_control_visits(case: dict) -> None:
    chances = simple_player(case["player"]).visit_chances(case["start"])
    first = case["first"]
    assert chances[first - 1 : first - 1 + len(case["p"])] == pytest.approx(case["p"], abs=TOL)


@pytest.mark.parametrize("case", CONTROL["chances"], ids=lambda c: f"{c['player']}-{c['score']}")
def test_control_chances(case: dict) -> None:
    player, rival = simple_player(case["player"]), simple_player(case["rival"])
    a, b = case["score"], case["rival_score"]
    assert leg_chance(player, (a, a, 3), rival, b) == pytest.approx(case["starts"], abs=TOL)
    assert 1 - leg_chance(rival, (b, b, 3), player, a) == pytest.approx(case["waits"], abs=TOL)


@pytest.mark.parametrize(
    "case",
    CONTROL["in_visit"],
    ids=lambda c: f"{c['player']}-{c['visit_start']}-{c['remaining']}-{c['darts']}",
)
def test_control_in_visit(case: dict) -> None:
    player, rival = simple_player(case["player"]), simple_player(case["rival"])
    state = (case["visit_start"], case["remaining"], case["darts"])
    chance = leg_chance(player, state, rival, case["rival_score"])
    assert chance == pytest.approx(case["chance"], abs=TOL)
    assert finish_chance(player, state) == pytest.approx(case["finish"], abs=TOL)


@pytest.mark.parametrize(
    "case",
    CONTROL["aims"],
    ids=lambda c: f"{c['player']}-{c['visit_start']}-{c['remaining']}-{c['darts']}-{c['aim']}",
)
def test_control_aims(case: dict) -> None:
    player, rival = simple_player(case["player"]), simple_player(case["rival"])
    state = (case["visit_start"], case["remaining"], case["darts"])
    point = named_aims()[case["aim"]]
    assert point == pytest.approx(case["point"], abs=1e-4)
    row = aim_probabilities(np.array([point]), control_profile(case["player"]), {})
    chances, finishes = aim_chances(player, state, rival, case["rival_score"], row)
    assert chances == pytest.approx([case["chance"]], abs=TOL)
    assert finishes == pytest.approx([case["finish"]], abs=TOL)


# --- zależności ----------------------------------------------------------------------------

STATES = [(501, 501, 3), (501, 441, 2), (181, 181, 3), (181, 121, 2), (181, 61, 1), (170, 170, 3)]
STATES += [(121, 121, 3), (60, 60, 3), (60, 3, 1), (48, 48, 3), (48, 32, 2), (32, 16, 1), (2, 2, 3)]


@pytest.mark.parametrize("pair", PAIRS)
@pytest.mark.parametrize("state", STATES, ids=str)
def test_chance_before_a_dart_is_the_mean_after_it(pair: Pair, state: State) -> None:
    player, rival = pair()
    start, remaining, darts = state
    row = player.table.index[state]
    for rival_score in (501, 40, 2):
        mean = finish = 0.0
        for segment, p in zip(SEGMENT_ORDER, player.probabilities[row], strict=True):
            left = score_after(remaining, segment)
            if left == 0:
                mean, finish = mean + p, finish + p
            elif left is None or darts == 1:
                own = start if left is None else left
                turn = (rival_score, rival_score, 3)
                mean += p * (1 - leg_chance(rival, turn, player, own))
            else:
                after = (start, left, darts - 1)
                mean += p * leg_chance(player, after, rival, rival_score)
                finish += p * finish_chance(player, after)
        assert leg_chance(player, state, rival, rival_score) == pytest.approx(mean, abs=TOL_CUT)
        assert finish_chance(player, state) == pytest.approx(finish, abs=1e-9)


@pytest.mark.parametrize("pair", PAIRS)
@pytest.mark.parametrize("state", STATES, ids=str)
def test_the_strategy_aim_has_the_chance_of_the_leg(pair: Pair, state: State) -> None:
    player, rival = pair()
    row = player.probabilities[[player.table.index[state]]]
    for rival_score in (501, 40, 2):
        chances, finishes = aim_chances(player, state, rival, rival_score, row)
        assert chances == pytest.approx(
            [leg_chance(player, state, rival, rival_score)], abs=TOL_CUT
        )
        assert finishes == pytest.approx([finish_chance(player, state)], abs=1e-12)


@pytest.mark.parametrize("pair", PAIRS)
@pytest.mark.parametrize("state", STATES, ids=str)
def test_aims_together_are_the_same_as_one_by_one(pair: Pair, state: State) -> None:
    player, rival = pair()
    start, remaining, darts = state
    rows = aim_probabilities(np.array(list(named_aims().values())), pair.profiles[0], {})
    # Szansa po trafieniu w każde pole, policzona osobno.
    chance, finish = np.zeros(len(SEGMENT_ORDER)), np.zeros(len(SEGMENT_ORDER))
    for i, segment in enumerate(SEGMENT_ORDER):
        left = score_after(remaining, segment)
        if left == 0:
            chance[i] = finish[i] = 1.0
        elif left is None or darts == 1:
            own = start if left is None else left
            chance[i] = 1 - leg_chance(rival, (40, 40, 3), player, own)
        else:
            after = (start, left, darts - 1)
            chance[i] = leg_chance(player, after, rival, 40)
            finish[i] = finish_chance(player, after)
    chances, finishes = aim_chances(player, state, rival, 40, rows)
    assert chances == pytest.approx(rows @ chance, abs=TOL_CUT)
    assert finishes == pytest.approx(rows @ finish, abs=1e-9)


@pytest.mark.parametrize("pair", PAIRS)
def test_mean_visits_match_the_exact_evaluation(pair: Pair) -> None:
    for player, profile in zip(pair(), pair.profiles, strict=True):
        visits = evaluate(player.table, profile, {}).visits
        for score in range(2, 502):
            chances = player.visit_chances(score)
            mean = chances @ np.arange(1, len(chances) + 1)
            assert mean == pytest.approx(visits[score], rel=1e-5)
            assert 1 - 1e-6 <= chances.sum() <= 1 + 1e-12


def test_finish_chance_is_the_chance_of_one_visit() -> None:
    player = best_player("wide")
    for score in (2, 32, 40, 121, 170, 171, 501):
        chance = finish_chance(player, (score, score, 3))
        assert chance == pytest.approx(player.visit_chances(score)[0], abs=1e-12)
    # Z trzech lotek najwyższe zakończenie to 170.
    assert finish_chance(player, (170, 170, 3)) > 0 == finish_chance(player, (171, 171, 3))


def test_hopeless_player_stops_after_1000_visits() -> None:
    player = leg_player(simple_strategy, HOPELESS, {})
    chances = player.visit_chances(501)
    assert len(chances) == 1000
    assert 0.1 < 1 - chances.sum() < 0.3
    # Urwana reszta przypada temu, kto nie zaczyna.
    starts = leg_chance(player, (501, 501, 3), player, 501)
    assert 0.3 < starts < 0.5


def test_impossible_states_are_errors() -> None:
    player = best_player("wide")
    for state in [(501, 502, 3), (501, 1, 1), (40, 60, 2), (501, 40, 1), (501, 501, 0)]:
        with pytest.raises(ValueError, match="nie da się dojść"):
            leg_chance(player, state, player, 40)
        with pytest.raises(ValueError, match="nie da się dojść"):
            finish_chance(player, state)
        with pytest.raises(ValueError, match="nie da się dojść"):
            aim_chances(player, state, player, 40, player.probabilities[:1])
    for score in (1, 0, 502):
        with pytest.raises(ValueError, match="od 2 do 501"):
            leg_chance(player, (40, 40, 3), player, score)


def test_partial_strategy_table_is_an_error() -> None:
    table = tabulate(simple_strategy)
    index = table.index.copy()
    index[100, 40, 1] = -1
    with pytest.raises(ValueError, match="brak celu dla wyniku 100"):
        leg_player(replace(table, index=index), WIDE, {})


# --- symulacja dwóch graczy ----------------------------------------------------------------


def simulate(
    pair: Pair, state: State, rival_score: int, n_legs: int, seed: int
) -> tuple[float, float]:
    """Udział legów wygranych przez pierwszego gracza i skończonych w rozpoczętym podejściu.

    Gracze rzucają na zmianę, lotka po lotce. Pole losujemy z prawdopodobieństw policzonych od nowa.
    """
    players, after = pair(), after_table()
    cumulative = [
        aim_probabilities(player.table.points, profile, {}).cumsum(axis=1)
        for player, profile in zip(players, pair.profiles, strict=True)
    ]
    rng = np.random.default_rng(seed)
    start, remaining, darts = state
    scores = np.array([np.full(n_legs, start), np.full(n_legs, rival_score)])
    left = np.full(n_legs, remaining)
    wins, finished = [0, 0], 0
    for visit in range(4000):
        who = visit % 2
        begun = scores[who]
        playing = np.arange(left.size)
        for in_hand in range(darts, 0, -1):
            rows = players[who].table.index[begun[playing], left[playing], in_hand]
            u = rng.random((playing.size, 1))
            segments = (cumulative[who][rows] < u).sum(axis=1).clip(max=len(SEGMENT_ORDER) - 1)
            left[playing] = after[left[playing], segments]
            playing = playing[left[playing] > 0]
        won = left == 0
        wins[who] += int(won.sum())
        if visit == 0:
            finished = int(won.sum())
        scores[who] = np.where(left == BUST, begun, left)
        scores = scores[:, ~won]
        if not scores.size:
            break
        left, darts = scores[1 - who].copy(), 3
    assert sum(wins) == n_legs
    return wins[0] / n_legs, finished / n_legs


def assert_simulation(pair: Pair, state: State, rival_score: int, n_legs: int, seed: int) -> None:
    player, rival = pair()
    won, finished = simulate(pair, state, rival_score, n_legs, seed)
    expected = (leg_chance(player, state, rival, rival_score), finish_chance(player, state))
    for found, exact in zip((won, finished), expected, strict=True):
        assert abs(found - exact) <= 4 * math.sqrt(exact * (1 - exact) / n_legs)


SIMULATED = [((501, 501, 3), 501), ((170, 110, 2), 121), ((48, 32, 2), 40), ((60, 3, 1), 32)]


@pytest.mark.parametrize("pair", PAIRS)
@pytest.mark.parametrize(("state", "rival_score"), SIMULATED, ids=str)
def test_simulation_agrees(pair: Pair, state: State, rival_score: int) -> None:
    assert_simulation(pair, state, rival_score, n_legs=20_000, seed=20261227)


@pytest.mark.slow
@pytest.mark.parametrize("pair", PAIRS)
@pytest.mark.parametrize(
    ("state", "rival_score"), [*SIMULATED, ((16, 3, 1), 501), ((181, 61, 1), 170)], ids=str
)
def test_large_simulation_agrees(pair: Pair, state: State, rival_score: int) -> None:
    assert_simulation(pair, state, rival_score, n_legs=400_000, seed=20261228)
