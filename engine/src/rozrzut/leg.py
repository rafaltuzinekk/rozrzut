"""Symulacja lega 501 dla jednego gracza, lotka po lotce.

Strategia to funkcja (wynik na początku podejścia, obecny wynik, lotki w ręce) → punkt celowania
w mm. Pole trafienia losujemy z prawdopodobieństw policzonych raz dla każdego punktu celowania,
a wynik po lotce bierzemy z rules.score_after. Lotek odbitych nie symulujemy, bo profil ich nie
obejmuje.
"""

import math
from collections.abc import Callable
from dataclasses import dataclass
from functools import cache

import numpy as np
from numpy.typing import NDArray

from rozrzut.fields import SEGMENT_ORDER, segment_probabilities
from rozrzut.profile import H_DEFAULT_MM, K_DEFAULT, Profile, TargetInput, profiles_at
from rozrzut.rules import (
    DARTS_PER_VISIT,
    MIN_SCORE,
    START_SCORE,
    is_integer,
    new_visit,
    score_after,
)

type Point = tuple[float, float]
type Strategy = Callable[[int, int, int], Point]

SEED = 20261221
N_LEGS = 100_000
# Po tylu podejściach przerywamy lega gracza, który prawie nigdy nie kończy.
MAX_VISITS = 1000
# Dalej od środka tarczy celować nie można: czas i pamięć całki rosną z odległością.
MAX_AIM_MM = 1000.0

_N_SEGMENTS = len(SEGMENT_ORDER)
_BUST = -1
_STATE_SHAPE = (START_SCORE + 1, START_SCORE + 1, DARTS_PER_VISIT + 1)


@dataclass(frozen=True)
class Estimate:
    value: float
    error: float  # błąd standardowy Monte Carlo


def _mean(values: NDArray) -> Estimate:
    return Estimate(float(values.mean()), float(values.std(ddof=1)) / math.sqrt(values.size))


@dataclass(frozen=True, eq=False)
class LegSample:
    """Wynik symulacji, po jednej wartości na leg."""

    start: int
    seed: int
    max_visits: int
    darts: NDArray[np.int64]  # lotki faktycznie rzucone
    visits: NDArray[np.int64]
    remaining: NDArray[np.int64]  # 0 = leg skończony
    warnings: tuple[str, ...]

    @property
    def n_unfinished(self) -> int:
        return int(np.count_nonzero(self.remaining))

    @property
    def expected_darts(self) -> Estimate:
        return _mean(self.darts)

    @property
    def expected_visits(self) -> Estimate:
        return _mean(self.visits)

    @property
    def finish_in_first_visit(self) -> Estimate:
        n = self.darts.size
        hits = int(np.count_nonzero((self.remaining == 0) & (self.visits == 1)))
        # Przy 0 albo n trafieniach zwykły wzór dałby błąd 0, czyli fałszywą pewność.
        p = (hits + 1) / (n + 2)
        return Estimate(hits / n, math.sqrt(p * (1 - p) / n))

    @property
    def three_dart_average(self) -> Estimate:
        """3 × zdobyte punkty / rzucone lotki: iloraz sum, z błędem metodą delta."""
        n = self.darts.size
        points = self.start - self.remaining
        ratio = points.sum() / self.darts.sum()
        residuals = points - ratio * self.darts
        error = math.sqrt(float(residuals @ residuals) / (n * (n - 1))) / self.darts.mean()
        return Estimate(3 * float(ratio), 3 * float(error))


@cache
def _after_table() -> NDArray[np.int64]:
    """Wynik po lotce dla [obecny wynik, pole]; _BUST oznacza „bust”."""
    table = np.full((START_SCORE + 1, _N_SEGMENTS), _BUST)
    for remaining in range(MIN_SCORE, START_SCORE + 1):
        for i, segment in enumerate(SEGMENT_ORDER):
            left = score_after(remaining, segment)
            if left is not None:
                table[remaining, i] = left
    table.flags.writeable = False
    return table


class _Aims:
    """Punkty celowania strategii i skumulowane prawdopodobieństwa pól, liczone raz."""

    def __init__(
        self, strategy: Strategy, shared: Profile, targets: TargetInput, k: float, h: float
    ) -> None:
        self._strategy = strategy
        self._profile = (shared, targets, k, h)
        self._row_of_point: dict[Point, int] = {}
        self._row_of_state = np.full(math.prod(_STATE_SHAPE), -1)
        # Wiersz i zajmuje przedział [i, i + 1], więc jedno searchsorted obsługuje wszystkie.
        self._cumulative = np.empty(0)

    def _point(self, state: tuple[int, int, int]) -> Point:
        point = self._strategy(*state)
        try:
            x, y = point
            x, y = float(x), float(y)
        except TypeError, ValueError:
            x = y = math.nan
        if not math.hypot(x, y) <= MAX_AIM_MM:
            raise ValueError(
                "strategia ma zwrócić dwie współrzędne w mm, najwyżej "
                f"{MAX_AIM_MM:.0f} mm od środka tarczy, a zwróciła "
                f"{point!r} (początek podejścia {state[0]}, wynik {state[1]}, lotki {state[2]})"
            )
        return x, y

    def _add_points(self, points: list[Point]) -> None:
        aims = np.array(points)
        shared, targets, k, h = self._profile
        shifts, covs = profiles_at(aims, shared, targets, k=k, h=h)
        cumulative = np.cumsum(segment_probabilities(aims + shifts, covs), axis=1)
        cumulative /= cumulative[:, -1:]
        first = len(self._row_of_point)
        cumulative += np.arange(first, first + len(points))[:, None]
        self._cumulative = np.concatenate([self._cumulative, cumulative.ravel()])
        self._row_of_point.update({point: first + i for i, point in enumerate(points)})

    def rows(self, visit_start: NDArray, remaining: NDArray, in_hand: NDArray) -> NDArray:
        """Numer wiersza prawdopodobieństw dla każdego stanu."""
        states = np.ravel_multi_index((visit_start, remaining, in_hand), _STATE_SHAPE)
        rows = self._row_of_state[states]
        if np.any(rows < 0):
            unknown = np.unique(states[rows < 0])
            points = [
                self._point((int(v), int(r), int(d)))
                for v, r, d in zip(*np.unravel_index(unknown, _STATE_SHAPE), strict=True)
            ]
            new = [p for p in dict.fromkeys(points) if p not in self._row_of_point]
            if new:
                self._add_points(new)
            self._row_of_state[unknown] = [self._row_of_point[p] for p in points]
            rows = self._row_of_state[states]
        return rows

    def draw(self, rng: np.random.Generator, rows: NDArray) -> NDArray:
        """Wylosowane pola jako indeksy SEGMENT_ORDER."""
        found = np.searchsorted(self._cumulative, rows + rng.random(rows.size), side="right")
        # Suma rows + u może zaokrąglić się do rows + 1, czyli do następnego wiersza.
        return np.minimum(found - rows * _N_SEGMENTS, _N_SEGMENTS - 1)


def simulate_legs(
    strategy: Strategy,
    shared: Profile,
    targets: TargetInput,
    *,
    start: int = START_SCORE,
    n_legs: int = N_LEGS,
    seed: int = SEED,
    max_visits: int = MAX_VISITS,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
) -> LegSample:
    """n_legs niezależnych legów od wyniku start do zera albo do max_visits podejść.

    Strategię wołamy raz dla każdego napotkanego stanu, więc musi być deterministyczna. To samo
    ziarno daje ten sam wynik. Legi przerwane limitem zostają w wyniku, z ostrzeżeniem.
    """
    start = new_visit(start).start
    if not (is_integer(n_legs) and is_integer(max_visits)):
        raise ValueError("liczba legów i limit podejść muszą być podane jako liczby całkowite")
    if n_legs < 2:
        raise ValueError("do błędu Monte Carlo potrzebne są co najmniej 2 legi")
    if max_visits < 1:
        raise ValueError("limit to co najmniej 1 podejście")

    rng = np.random.default_rng(seed)
    aims = _Aims(strategy, shared, targets, k, h)
    after = _after_table()
    visit_start = np.full(n_legs, start)
    remaining = visit_start.copy()
    in_hand = np.full(n_legs, DARTS_PER_VISIT)
    darts = np.zeros(n_legs, dtype=np.int64)
    visits = np.zeros(n_legs, dtype=np.int64)
    active = np.arange(n_legs)
    while active.size:
        # Każdy trwający leg rzuca jedną lotkę.
        rows = aims.rows(visit_start[active], remaining[active], in_hand[active])
        left = after[remaining[active], aims.draw(rng, rows)]
        bust = left == _BUST
        remaining[active] = np.where(bust, visit_start[active], left)
        darts[active] += 1
        in_hand[active] -= 1

        won = left == 0
        closed = active[bust | won | (in_hand[active] == 0)]
        visits[closed] += 1
        visit_start[closed] = remaining[closed]
        in_hand[closed] = DARTS_PER_VISIT
        active = active[~won & (visits[active] < max_visits)]

    notes = []
    unfinished = int(np.count_nonzero(remaining))
    if unfinished:
        notes.append(
            f"{unfinished} z {n_legs} legów przerwano po {max_visits} podejściach: oczekiwana "
            "liczba lotek i podejść jest dolnym ograniczeniem, a średnia z 3 lotek dotyczy tylko "
            "rozegranych podejść. Błąd Monte Carlo tego nie obejmuje"
        )
    if np.ptp(darts) == 0 or np.ptp(visits) == 0:
        notes.append(
            "wszystkie legi mają tyle samo lotek albo podejść: błąd Monte Carlo równy 0 "
            "nie oznacza, że wynik jest dokładny"
        )
    # Jedno ostrzeżenie, bo zerowy błąd po przerwaniu wszystkich legów to skutek limitu.
    warnings = (". ".join(notes),) if notes else ()
    return LegSample(start, seed, max_visits, darts, visits, remaining, warnings)
