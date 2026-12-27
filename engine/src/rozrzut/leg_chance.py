"""Szansa na lega dwóch graczy, dokładnie, bez losowania (SPEC, „Szansa na lega”).

Strategia nie patrzy na wynik rywala, więc liczby podejść obu graczy do zera są niezależne. Dla
każdego gracza raz liczymy tablicę S[n][s]: szansę, że po n podejściach od wyniku s leg jeszcze
trwa. Z niej P(N_s = n) = S[n − 1][s] − S[n][s], a szansa tego, kto zaczyna podejście, to
Σ P(N_a = n) · S_b[n − 1][b].
"""

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from rozrzut.leg import MAX_VISITS, Strategy
from rozrzut.profile import H_DEFAULT_MM, K_DEFAULT, Profile, TargetInput
from rozrzut.rules import BUST, DARTS_PER_VISIT, MIN_SCORE, START_SCORE, after_table, new_visit
from rozrzut.strategy import StrategyTable, aim_probabilities, complete_table, reachable

# Sumy urywamy, gdy szansa, że leg jeszcze trwa, spada poniżej tej wartości dla każdego wyniku.
UNFINISHED = 1e-6
# Tablice wartości mają jeden element więcej: indeks BUST = −1 to stan po „bust”.
_SIZE = START_SCORE + 2

# Wynik na początku podejścia, obecny wynik i lotki w ręce.
type State = tuple[int, int, int]


@dataclass(frozen=True, eq=False)
class LegPlayer:
    """Wszystko, co zależy od gracza, a nie od stanu lega."""

    table: StrategyTable
    probabilities: NDArray[np.float64]  # [wiersz table.points, pole]
    unfinished: NDArray[np.float64]  # S[n][s], n od 0

    def visit_chances(self, score: int) -> NDArray[np.float64]:
        """Szanse, że od score gracz skończy dokładnie w podejściu 1, 2, 3, …"""
        return -np.diff(self.unfinished[:, new_visit(score).start])


def _visit_values(player: LegPlayer, state: State, ends: NDArray[np.float64]) -> float:
    """Średnia wartość końca podejścia. ends to wartości dla wyniku, a ends[0] dla wygranej."""
    start, remaining, darts = state
    player.table(*state)  # stan, do którego nie da się dojść, to błąd
    after = after_table()
    values = ends.copy()
    values[BUST] = ends[start]
    for in_hand in range(1, darts + 1):
        # Po tylu lotkach, ile zostaje przed tym stanem, wyniki są wśród osiągalnych od start.
        scores = np.array([remaining]) if in_hand == darts else reachable(start)[in_hand - 1]
        rows = player.table.index[start, scores, in_hand]
        values[scores] = (player.probabilities[rows] * values[after[scores]]).sum(axis=1)
    return float(values[remaining])


def _transitions(table: StrategyTable, probabilities: NDArray) -> NDArray[np.float64]:
    """Szansa [s, s′], że po podejściu od s zostaje s′. Wygrana to brakująca reszta wiersza."""
    after = after_table()
    out = np.zeros((START_SCORE + 1, START_SCORE + 1))
    for start in range(MIN_SCORE, START_SCORE + 1):
        weights = np.zeros(_SIZE)
        weights[start] = 1.0
        bust = 0.0
        for in_hand in range(DARTS_PER_VISIT, 0, -1):
            scores = reachable(start)[in_hand - 1]
            p = weights[scores, None] * probabilities[table.index[start, scores, in_hand]]
            weights = np.bincount(after[scores].ravel() % _SIZE, p.ravel(), minlength=_SIZE)
            bust += weights[BUST]
            weights[[0, BUST]] = 0.0
        out[start] = weights[:-1]
        out[start, start] += bust
    return out


def leg_player(
    strategy: Strategy,
    shared: Profile,
    targets: TargetInput,
    *,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
) -> LegPlayer:
    """Przygotowuje gracza do lega dla dowolnej strategii."""
    table = complete_table(strategy)
    probabilities = aim_probabilities(table.points, shared, targets, k, h)
    transitions = _transitions(table, probabilities)
    rows = [np.where(np.arange(START_SCORE + 1) >= MIN_SCORE, 1.0, 0.0)]
    while rows[-1].max() >= UNFINISHED and len(rows) <= MAX_VISITS:
        rows.append(transitions @ rows[-1])
    return LegPlayer(table, probabilities, np.array(rows))


def leg_chance(player: LegPlayer, state: State, rival: LegPlayer, rival_score: int) -> float:
    """Szansa na lega gracza, który jest w podejściu w stanie state, gdy rywal ma rival_score."""
    start, _, darts = state
    chances = rival.visit_chances(rival_score)
    if darts == DARTS_PER_VISIT:
        player.table(*state)
        own = player.visit_chances(start)
        n = min(len(own), len(chances))
        return float(own[:n] @ rival.unfinished[:n, rival_score])
    # Po tym podejściu zaczyna rywal, a gracz wygrywa, gdy rywalowi się to nie uda.
    n = min(len(chances), len(player.unfinished) - 1)
    ends = np.zeros(_SIZE)
    ends[:-1] = 1.0 - chances[:n] @ player.unfinished[:n]
    return _visit_values(player, state, ends)


def finish_chance(player: LegPlayer, state: State) -> float:
    """Szansa na zejście, czyli na zakończenie lega w tym podejściu."""
    ends = np.zeros(_SIZE)
    ends[0] = 1.0
    return _visit_values(player, state, ends)
