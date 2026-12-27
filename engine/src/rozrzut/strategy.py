"""Najlepsza strategia 501: cel o najmniejszej oczekiwanej liczbie podejść w każdym stanie.

Stan to (wynik na początku podejścia s, obecny wynik r, lotki w ręce d). V(s) to oczekiwana
liczba podejść od s, a W(s, r, d) liczba podejść po bieżącym:

    W(s, r, 0) = V(r)
    W(s, r, d) = min po celach Σ p(pole) · (0 po wygranej, V(s) po „bust”, inaczej W(s, r', d − 1))
    V(s) = 1 + W(s, s, 3)

Wyniki liczymy rosnąco, więc nieznane jest tylko v = V(s), do którego wraca „bust” i podejście bez
punktów. Prawa strona jest wklęsłą, niemalejącą funkcją v o nachyleniu równym szansie powrotu do s.
Rozwiązuje ją iteracja strategii: najlepsze cele dla danego v dają prostą α + βv, a z niej
v = α / (1 − β). Celowy „bust” nie ma osobnej reguły, bo to zwykły cel.

Cel to punkt w mm, a nie nazwa pola: dzięki temu strategia wyrównuje znoszenie gracza.
"""

import math
from dataclasses import dataclass
from functools import cache

import numpy as np
from numpy.typing import ArrayLike, NDArray

from rozrzut.aim import MAX_DISTANCE, smallest_sd
from rozrzut.board import R_BOARD_EDGE, SECTORS, single_center, target_center
from rozrzut.fields import SEGMENT_ORDER, segment_probabilities
from rozrzut.leg import MAX_AIM_MM, Point, Strategy, strategy_point
from rozrzut.profile import (
    H_DEFAULT_MM,
    K_DEFAULT,
    Profile,
    ProfileError,
    TargetInput,
    profiles_at,
)
from rozrzut.rules import (
    BUST,
    DARTS_PER_VISIT,
    MIN_SCORE,
    START_SCORE,
    after_table,
    new_visit,
)

# Różnicę oczekiwanych podejść do tej wartości traktujemy jak remis: wygrywa cel bliżej środka.
TIE_VISITS = 1e-9
# Kroki siatki celów: pierwszy na całej tarczy, następne tylko wokół użytych punktów.
GRID_STEPS_MM = (4.0, 2.0, 1.0)

# Najwięcej punktów jedną lotką. Od wyniku MAX_DART + 2 jedna lotka nie daje „bust”.
_MAX_DART = 60
_NO_BUST = _MAX_DART + MIN_SCORE
_MISS = SEGMENT_ORDER.index("0")
# Względna zmiana V(s), przy której kończymy iterację. Zbieżność jest kwadratowa.
_CONVERGED = 1e-8
_MAX_ITERATIONS = 100
# Szansa opuszczenia wyniku s w jednym podejściu, poniżej której uznajemy, że się nie da.
_MIN_LEAVE = 1e-12
_LARGE_VISITS = 1e9
# Dokładność i limit kroków przy wyrównaniu znoszenia.
_CORRECTED_MM = 1e-9
_MAX_CORRECTIONS = 1000
# Tablice wartości mają jeden element więcej: indeks BUST = −1 to stan po „bust”.
_SIZE = START_SCORE + 2
_TABLE_SHAPE = (START_SCORE + 1, START_SCORE + 1, DARTS_PER_VISIT + 1)


def named_aims() -> dict[str, Point]:
    """81 środków pól: T1–T20, D1–D20, S1–S20 (część zewnętrzna), s1–s20 (wewnętrzna) i BULL."""
    numbers = SECTORS
    return (
        {f"T{n}": target_center(f"T{n}") for n in numbers}
        | {f"D{n}": target_center(f"D{n}") for n in numbers}
        | {f"S{n}": single_center(n, "outer") for n in numbers}
        | {f"s{n}": single_center(n, "inner") for n in numbers}
        | {"BULL": target_center("BULL")}
    )


# --- strategia jako tablica ----------------------------------------------------------------


@dataclass(frozen=True, eq=False)
class StrategyTable:
    """Punkt celowania dla każdego osiągalnego stanu. Sama jest strategią dla simulate_legs."""

    points: NDArray[np.float64]  # (n, 2) w mm
    index: NDArray[np.int32]  # [początek podejścia, wynik, lotki] → wiersz points, −1 = brak stanu

    def __call__(self, visit_start: int, remaining: int, darts_in_hand: int) -> Point:
        state = (visit_start, remaining, darts_in_hand)
        inside = all(0 <= v < size for v, size in zip(state, self.index.shape, strict=True))
        row = self.index[state] if inside else -1
        if row < 0:
            raise ValueError(
                f"do tego stanu nie da się dojść: początek podejścia {visit_start}, "
                f"wynik {remaining}, lotki w ręce {darts_in_hand}"
            )
        x, y = self.points[row]
        return float(x), float(y)


@dataclass(frozen=True, eq=False)
class Expected:
    """Oczekiwane liczby od danego wyniku do zera; indeks to wynik, dla 1 jest NaN."""

    visits: NDArray[np.float64]
    darts: NDArray[np.float64]


@dataclass(frozen=True, eq=False)
class Solution:
    """Strategia o najmniejszej oczekiwanej liczbie podejść.

    expected_darts to lotki przy tej strategii, a nie najmniejsza możliwa liczba lotek.
    """

    table: StrategyTable
    expected_visits: NDArray[np.float64]
    expected_darts: NDArray[np.float64]

    def aim(self, visit_start: int, remaining: int, darts_in_hand: int) -> Point:
        return self.table(visit_start, remaining, darts_in_hand)


@cache
def reachable(start: int) -> tuple[NDArray[np.int64], ...]:
    """Wyniki, które można mieć w podejściu od start, kolejno z 1, 2 i 3 lotkami w ręce."""
    after = after_table()
    levels = [np.array([start])]
    for _ in range(DARTS_PER_VISIT - 1):
        left = np.unique(after[levels[-1]])
        levels.append(left[left >= MIN_SCORE])
    return tuple(reversed(levels))


def _visit_lines(
    probs: NDArray, rows: NDArray, start: int, visits: NDArray, darts: NDArray
) -> tuple[float, float, float]:
    """Podejście od start przy ustalonych celach: α podejść, α lotek i szansa 1 − β.

    α to oczekiwana liczba do zera, gdy powrót do start kosztuje 0, a β to szansa tego powrotu,
    więc wartość od start to α / (1 − β). rows[r, d] to wiersz probs dla wyniku r i d lotek.
    """
    after = after_table()
    constant = np.stack([visits, darts])
    constant[:, [start, BUST]] = 0.0
    leave = np.ones(_SIZE)
    leave[[start, BUST]] = 0.0
    for in_hand, scores in enumerate(reachable(start), start=1):
        p, left = probs[rows[scores, in_hand]], after[scores]
        total = (p * constant[:, left]).sum(axis=2)
        total[1] += 1.0  # rzucona lotka
        stays = (p * leave[left]).sum(axis=1)
        constant[:, scores], leave[scores] = total, stays
    return 1.0 + float(constant[0, start]), float(constant[1, start]), float(leave[start])


def _cannot_finish(start: int) -> ValueError:
    return ValueError(f"z wyniku {start} nie da się skończyć lega przy tych celach i tym profilu")


def aim_probabilities(
    points: NDArray,
    shared: Profile,
    targets: TargetInput,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
) -> NDArray[np.float64]:
    """Prawdopodobieństwa pól (n, 63) dla punktów celowania z profilem w każdym punkcie."""
    shifts, covs = profiles_at(points, shared, targets, k=k, h=h)
    return segment_probabilities(points + shifts, covs, max_distance=MAX_DISTANCE)


# --- programowanie dynamiczne --------------------------------------------------------------


def _checked_aims(aims: ArrayLike) -> NDArray[np.float64]:
    """Cele bez powtórzeń, od najbliższego środkowi tarczy: przy remisie wygrywa pierwszy."""
    points = np.asarray(aims, dtype=float)
    if (
        points.ndim != 2
        or points.shape[1:] != (2,)
        or not points.size
        or not np.all(np.hypot(points[:, 0], points[:, 1]) <= MAX_AIM_MM)
    ):
        raise ValueError(
            f"cele mają być tablicą (n, 2) punktów w mm, n ≥ 1, najwyżej {MAX_AIM_MM:.0f} mm od "
            "środka tarczy"
        )
    points = np.unique(points, axis=0)
    # Zaokrąglenie, żeby punkty w tej samej odległości porządkowały x i y, a nie szum obliczeń.
    radius = np.hypot(points[:, 0], points[:, 1]).round(9)
    return points[np.lexsort((points[:, 1], points[:, 0], radius))]


def _best(values: NDArray) -> tuple[NDArray, NDArray]:
    """Najlepszy cel w każdej kolumnie (cele, stany) i jego wartość."""
    rows = (values <= values.min(axis=0) + TIE_VISITS).argmax(axis=0)
    return rows, values[rows, np.arange(values.shape[1])]


class _LastDart:
    """Ostatnia lotka w podejściu: dla każdego celu i wyniku prosta stała + nachylenie · v.

    Dla wyników niższych niż początek podejścia prosta od niego nie zależy, więc liczymy ją raz.
    Ostatnia kolumna należy do wyniku równego początkowi podejścia.
    """

    def __init__(self, probs: NDArray) -> None:
        self._probs = probs
        self._constant = np.zeros((len(probs), _NO_BUST + 1))
        self._slope = np.zeros_like(self._constant)

    def _set(self, column: int, score: int, visits: NDArray, returns: list[int]) -> None:
        constant, slope = visits.copy(), np.zeros(_SIZE)
        constant[returns], slope[returns] = 0.0, 1.0
        left = after_table()[score]
        self._constant[:, column] = self._probs @ constant[left]
        self._slope[:, column] = self._probs @ slope[left]

    def begin(self, start: int, visits: NDArray) -> None:
        self._set(_NO_BUST, start, visits, [start, BUST])

    def finish(self, start: int, visits: NDArray) -> None:
        """Zapisuje start jako niższy wynik następnych podejść; V(start) jest już znane."""
        if start < _NO_BUST:
            self._set(start, start, visits, [BUST])

    def best(self, scores: NDArray, start: int, v: float) -> tuple[NDArray, NDArray]:
        columns = np.where(scores == start, _NO_BUST, scores)
        return _best(self._constant[:, columns] + v * self._slope[:, columns])


def solve(
    aims: ArrayLike,
    shared: Profile,
    targets: TargetInput,
    *,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
    max_score: int = START_SCORE,
) -> Solution:
    """Najlepsza strategia, gdy celować wolno tylko w punkty aims (n, 2).

    Profil taki sam w każdym punkcie to targets = {}. max_score ogranicza wyniki, które liczymy.
    """
    max_score = new_visit(max_score).start
    points = _checked_aims(aims)
    probs = aim_probabilities(points, shared, targets, k, h)
    after = after_table()
    index = np.full(_TABLE_SHAPE, -1, dtype=np.int32)
    visits, darts = np.zeros(_SIZE), np.zeros(_SIZE)
    last_dart = _LastDart(probs)
    # Najlepsze W z 1 i 2 lotkami dla wyników, od których „bust” nie jest możliwy: nie zależą od
    # początku podejścia, jeśli jest wyższy.
    shared_values = np.zeros((DARTS_PER_VISIT, _SIZE))

    for start in range(MIN_SCORE, max_score + 1):
        one, two, _ = reachable(start)
        rows = index[start]
        free = []
        for in_hand, scores in ((1, one), (2, two)):
            known = (scores >= in_hand * _MAX_DART + MIN_SCORE) & (scores < start)
            rows[scores[known], in_hand] = index[scores[known], scores[known], in_hand]
            free.append(scores[~known])
        last_dart.begin(start, visits)
        v = visits[start - 1] + 5.0
        for _ in range(_MAX_ITERATIONS):
            after_one = shared_values[1].copy()
            rows[free[0], 1], after_one[free[0]] = last_dart.best(free[0], start, v)
            after_one[BUST] = v
            after_two = shared_values[2].copy()
            rows[free[1], 2], after_two[free[1]] = _best(probs @ after_one[after[free[1]]].T)
            after_two[BUST] = v
            rows[[start], 3], _ = _best(probs @ after_two[after[[start]]].T)

            alpha, alpha_darts, leave = _visit_lines(probs, rows, start, visits, darts)
            if leave < _MIN_LEAVE:
                if v >= _LARGE_VISITS:
                    raise _cannot_finish(start)
                # Za małe v wybiera powrót do start. Duże v wybiera cele, które z niego wychodzą.
                v = _LARGE_VISITS
                continue
            previous, v = v, alpha / leave
            if abs(v - previous) <= _CONVERGED * v:
                break
        else:
            raise RuntimeError(f"strategia od wyniku {start} nie zbiegła się")

        visits[start], darts[start] = v, alpha_darts / leave
        last_dart.finish(start, visits)
        for in_hand, values in ((1, after_one), (2, after_two)):
            if start >= in_hand * _MAX_DART + MIN_SCORE:
                shared_values[in_hand, start] = values[start]

    # W tablicy zostają tylko użyte punkty.
    used, compact = np.unique(index[index >= 0], return_inverse=True)
    index[index >= 0] = compact
    expected = _expected(visits, darts, max_score)
    return Solution(StrategyTable(points[used], index), expected.visits, expected.darts)


def _expected(visits: NDArray, darts: NDArray, max_score: int) -> Expected:
    out = []
    for values in (visits, darts):
        values = values[: START_SCORE + 1].copy()
        values[1], values[max_score + 1 :] = math.nan, math.nan
        out.append(values)
    return Expected(*out)


# --- siatka celów --------------------------------------------------------------------------


def aim_grid(step: float, radius: float = R_BOARD_EDGE) -> NDArray[np.float64]:
    """Punkty (n, 2) co step mm w kole o podanym promieniu, ze środkiem tarczy."""
    if not (step > 0 and radius > 0 and math.isfinite(radius)):
        raise ValueError("krok i promień siatki muszą być dodatnie")
    half = math.floor(radius / step)
    axis = np.arange(-half, half + 1) * step
    points = np.stack(np.meshgrid(axis, axis, indexing="ij"), axis=-1).reshape(-1, 2)
    return points[np.hypot(points[:, 0], points[:, 1]) <= radius]


def best_strategy(
    shared: Profile,
    targets: TargetInput,
    *,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
    steps: tuple[float, ...] = GRID_STEPS_MM,
    radius: float = R_BOARD_EDGE,
) -> Solution:
    """Najlepsza strategia z celami na całej tarczy.

    Zaczyna od siatki co steps[0] mm i 81 środków pól, więc nie przegrywa z żadną strategią, która
    celuje w te środki. Każdy następny krok dokłada 8 sąsiadów punktów, których strategia używa.
    Zagęszczenie jest lokalne: daje wynik nie gorszy niż rzadsza siatka, ale nie dowodzi, że
    lepszego punktu nie ma daleko od użytych.
    """
    named = np.array(list(named_aims().values()))
    points = np.concatenate([aim_grid(steps[0], radius), named])
    smallest_sd(profiles_at(points, shared, targets, k=k, h=h)[1], "strategię na siatce")
    solution = solve(points, shared, targets, k=k, h=h)
    for step in steps[1:]:
        used = solution.table.points
        around = aim_grid(step, 1.5 * step)  # punkt i 8 sąsiadów
        points = (used[:, None] + around[None]).reshape(-1, 2).round(6)
        points = points[np.hypot(points[:, 0], points[:, 1]) <= radius]
        # Użyte punkty bez zaokrąglenia, żeby wynik na pewno się nie pogorszył.
        solution = solve(np.concatenate([used, points]), shared, targets, k=k, h=h)
    return solution


# --- ocena dowolnej strategii i prosta zasada do porównania --------------------------------


def tabulate(strategy: Strategy) -> StrategyTable:
    """Strategia jako tablica: wywołana raz dla każdego osiągalnego stanu od 2 do 501."""
    rows: dict[Point, int] = {}
    index = np.full(_TABLE_SHAPE, -1, dtype=np.int32)
    for start in range(MIN_SCORE, START_SCORE + 1):
        for in_hand, scores in enumerate(reachable(start), start=1):
            for score in scores.tolist():
                point = strategy_point(strategy, (start, score, in_hand))
                index[start, score, in_hand] = rows.setdefault(point, len(rows))
    return StrategyTable(np.array(list(rows)), index)


def complete_table(strategy: Strategy) -> StrategyTable:
    """Strategia jako tablica z celem dla każdego osiągalnego stanu. Brak celu to błąd."""
    table = strategy if isinstance(strategy, StrategyTable) else tabulate(strategy)
    for start in range(MIN_SCORE, START_SCORE + 1):
        for in_hand, scores in enumerate(reachable(start), start=1):
            if np.any(table.index[start, scores, in_hand] < 0):
                raise ValueError(f"w tablicy strategii brak celu dla wyniku {start}")
    return table


def evaluate(
    strategy: Strategy,
    shared: Profile,
    targets: TargetInput,
    *,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
) -> Expected:
    """Oczekiwane podejścia i lotki dowolnej strategii, dokładnie, bez losowania.

    Gdy tę samą strategię oceniamy dla wielu profili, szybciej podać wynik tabulate.
    """
    table = complete_table(strategy)
    probs = aim_probabilities(table.points, shared, targets, k, h)
    visits, darts = np.zeros(_SIZE), np.zeros(_SIZE)
    for start in range(MIN_SCORE, START_SCORE + 1):
        alpha, alpha_darts, leave = _visit_lines(probs, table.index[start], start, visits, darts)
        if leave < _MIN_LEAVE:
            raise _cannot_finish(start)
        visits[start], darts[start] = alpha / leave, alpha_darts / leave
    return _expected(visits, darts, START_SCORE)


def first_dart_visits(
    solution: Solution,
    score: int,
    points: ArrayLike,
    shared: Profile,
    targets: TargetInput,
    *,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
) -> NDArray[np.float64]:
    """Mapa dla wyniku: oczekiwane podejścia, gdy pierwsza lotka od score idzie w dany punkt.

    Każda następna lotka idzie w cel z solution. W celu, który solution wybiera dla pierwszej
    lotki, to dokładnie solution.expected_visits[score].
    """
    after = after_table()
    values = np.zeros(_SIZE)
    values[:-1] = solution.expected_visits
    values[0], values[BUST] = 0.0, values[score]
    table = solution.table
    probs = aim_probabilities(table.points, shared, targets, k, h)
    for in_hand, scores in enumerate(reachable(score)[:-1], start=1):
        rows = table.index[score, scores, in_hand]
        values[scores] = (probs[rows] * values[after[scores]]).sum(axis=1)
    aims = np.asarray(points, dtype=float)
    return 1.0 + aim_probabilities(aims, shared, targets, k, h) @ values[after[score]]


def simple_strategy(visit_start: int, remaining: int, darts_in_hand: int) -> Point:
    """Prosta zasada z shared/control/leg.json, punkt odniesienia dla najlepszej strategii.

    Powyżej 60 T20, 41–60 pojedyncza zostawiająca 40, parzysty wynik do 40 od razu podwójna,
    nieparzysty pojedyncza zostawiająca największą z liczb 32, 16, 8, 4, 2.
    """
    if remaining > 60:
        return target_center("T20")
    if remaining > 40:
        return single_center(remaining - 40, "outer")
    if remaining % 2 == 0:
        return target_center(f"D{remaining // 2}")
    leave = next(p for p in (32, 16, 8, 4, 2) if p < remaining and remaining - p <= 20)
    return single_center(remaining - leave, "outer")


def switch_at(threshold: int, above: Strategy, below: Strategy) -> Strategy:
    """above przy obecnym wyniku powyżej threshold, także w środku podejścia, inaczej below."""

    def strategy(visit_start: int, remaining: int, darts_in_hand: int) -> Point:
        chosen = above if remaining > threshold else below
        return chosen(visit_start, remaining, darts_in_hand)

    return strategy


def drift_corrected(
    points: ArrayLike,
    shared: Profile,
    targets: TargetInput,
    *,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
) -> NDArray[np.float64]:
    """Punkty celowania p, przy których średnie trafienie p + przesunięcie(p) wypada w points."""
    centers = np.asarray(points, dtype=float)
    aims = centers
    for _ in range(_MAX_CORRECTIONS):
        previous = aims
        aims = centers - profiles_at(previous, shared, targets, k=k, h=h)[0]
        if np.abs(aims - previous).max() <= _CORRECTED_MM:
            return aims
    raise ProfileError(
        "nie da się wyrównać znoszenia: przesunięcie zbyt szybko zmienia się z celem"
    )
