"""Droga i plan B: nazwy celów dla strategii gracza (SPEC, „Droga i plan B”)."""

import math
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from rozrzut.board import R_DOUBLE_TARGET, segment_at, segment_score
from rozrzut.fields import SEGMENT_ORDER
from rozrzut.leg import Point
from rozrzut.leg_chance import LegPlayer, State, aim_chances
from rozrzut.rules import score_after
from rozrzut.strategy import named_aims

# Od tego wyniku w dół pokazujemy całą drogę i plan B.
TOP_FINISH = 170
PLAN_B_OPTIONS = 2
# Różnica prawdopodobieństw, którą uznajemy za remis: tyle wynosi błąd całki.
TIE_PROBABILITY = 1e-9
# Od tylu mm punkt w polu pojedynczym nazywamy podwójną, jeśli ona kończy lega.
DOUBLE_NAME_MM = 150.0
# Od tej szansy na „bust” w punkcie celowania „bust” jest celowy.
DELIBERATE_BUST = 0.9


@dataclass(frozen=True)
class AimName:
    name: str
    bust: bool  # celowy „bust”: nazwa to prawdziwe pole, a droga na nim się kończy


@dataclass(frozen=True)
class NamedAim:
    name: str
    point: Point  # w mm


@dataclass(frozen=True, eq=False)
class FieldAim:
    """Pole do wyboru zamiast celu strategii."""

    aim: NamedAim
    chance: float  # szansa na lega, gdy ta lotka leci tutaj
    finish: float  # szansa na zejście
    probabilities: NDArray[np.float64]  # szanse pól w kolejności SEGMENT_ORDER


@dataclass(frozen=True)
class PlanB:
    points: int  # punkty z następnej lotki
    next: NamedAim


@dataclass(frozen=True)
class Route:
    aims: tuple[NamedAim, ...]  # pierwszy to następny cel; powyżej 170 tylko on
    leaves: int | None  # wynik po drodze: 0 = zejście, None powyżej 170
    ends_in_bust: bool  # droga kończy się celowym „bust”, a leaves to wynik z początku podejścia
    plan_b: tuple[PlanB, ...]


def _field_name(point: Point, score: int) -> str:
    """Pole, w którym leży punkt, z podwójną za drutem i blisko niego."""
    x, y = point
    name = segment_at(x, y)
    if name in ("DB", "SB"):
        return "DB" if score == 50 else "SB"
    r = math.hypot(x, y)
    if r > DOUBLE_NAME_MM:
        double = segment_at(x / r * R_DOUBLE_TARGET, y / r * R_DOUBLE_TARGET)
        if name == "0" or segment_score(double) == score:
            return double
    return name


def name_aim(point: Point, score: int, probabilities: NDArray[np.float64]) -> AimName:
    """Nazwa celu. probabilities to szanse pól w tym punkcie, w kolejności SEGMENT_ORDER."""
    name = _field_name(point, score)
    if score_after(score, name) is not None:
        return AimName(name, bust=False)
    allowed = {
        segment: float(p)
        for segment, p in zip(SEGMENT_ORDER, probabilities, strict=True)
        if score_after(score, segment) is not None
    }
    if 1.0 - sum(allowed.values()) >= DELIBERATE_BUST:
        return AimName(name, bust=True)
    del allowed["0"]
    most = max(allowed.values())
    near = [segment for segment, p in allowed.items() if p >= most - TIE_PROBABILITY]
    return AimName(max(near, key=segment_score), bust=False)


def _aim(player: LegPlayer, state: State) -> tuple[NamedAim, bool]:
    point = player.table(*state)
    found = name_aim(point, state[1], player.probabilities[player.table.index[state]])
    return NamedAim(found.name, point), found.bust


def _plan_b(
    player: LegPlayer, state: State, planned: str, probabilities: NDArray[np.float64]
) -> tuple[PlanB, ...]:
    start, remaining, darts = state
    chances: dict[int, float] = {}
    for segment, p in zip(SEGMENT_ORDER, probabilities, strict=True):
        points = segment_score(segment)
        # Bez „bust”, zakończenia lega i wyniku planowanego.
        if score_after(remaining, segment) and points != segment_score(planned):
            chances[points] = chances.get(points, 0.0) + float(p)
    options = []
    while chances and len(options) < PLAN_B_OPTIONS:
        most = max(chances.values())
        points = max(value for value, p in chances.items() if p >= most - TIE_PROBABILITY)
        del chances[points]
        options.append(PlanB(points, _aim(player, (start, remaining - points, darts - 1))[0]))
    return tuple(options)


def field_aims(
    player: LegPlayer,
    state: State,
    rival: LegPlayer,
    rival_score: int,
    probabilities: NDArray[np.float64],
) -> dict[str, FieldAim]:
    """Wszystkie pola do wyboru. probabilities to szanse pól dla 81 środków z named_aims.

    Pojedyncze pole ma dwa środki i bierzemy ten z większą szansą na lega.
    """
    chances, finishes = aim_chances(player, state, rival, rival_score, probabilities)
    middle = "DB" if state[1] == 50 else "SB"
    found: dict[str, FieldAim] = {}
    for i, (key, point) in enumerate(named_aims().items()):
        name = middle if key == "BULL" else key.upper()
        if name not in found or chances[i] > found[name].chance:
            aim = NamedAim(name, point)
            found[name] = FieldAim(aim, float(chances[i]), float(finishes[i]), probabilities[i])
    return found


def find_route(player: LegPlayer, state: State, chosen: FieldAim | None = None) -> Route:
    """Cele kolejnych lotek, jeśli każda trafi w nazwane pole, i co po innym wyniku następnej.

    chosen zastępuje cel tylko tej lotki. Wybrane pole zachowuje nazwę, także gdy daje „bust”.
    """
    start, remaining, darts = state
    first, bust = _aim(player, state)
    probabilities = player.probabilities[player.table.index[state]]
    if chosen:
        first, bust = chosen.aim, score_after(remaining, chosen.aim.name) is None
        probabilities = chosen.probabilities
    if remaining > TOP_FINISH:
        return Route((first,), None, False, ())
    plan_b = () if bust or darts == 1 else _plan_b(player, state, first.name, probabilities)
    aims, left = [first], remaining
    while not bust:
        left = score_after(left, aims[-1].name)
        darts -= 1
        if not left or not darts:
            return Route(tuple(aims), left, False, plan_b)
        aim, bust = _aim(player, (start, left, darts))
        aims.append(aim)
    return Route(tuple(aims), start, True, plan_b)
