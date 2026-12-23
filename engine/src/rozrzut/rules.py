"""Zasady 501 dla jednego podejścia: start bez podwójnej, koniec na podwójnej albo DB.

„Bust” (wynik poniżej zera, równy 1 albo zero bez podwójnej) kończy podejście i cofa wynik do
stanu z jego początku. Zasady są w docs/SPEC.md, punkt „Strategia 501”.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from functools import cache, reduce
from typing import Literal

import numpy as np
from numpy.typing import NDArray

from rozrzut.board import segment_score
from rozrzut.fields import SEGMENT_ORDER

START_SCORE = 501
MIN_SCORE = 2
DARTS_PER_VISIT = 3
# Wartość w after_table; jako indeks wskazuje ostatni element tablicy.
BUST = -1


class RulesError(ValueError):
    """Zapis gry niezgodny z zasadami. Komunikat trafia do użytkownika."""


@dataclass(frozen=True)
class Visit:
    start: int
    remaining: int  # po „bust” równe start
    darts: int  # lotki faktycznie rzucone
    status: Literal["open", "done", "won", "bust"]

    @property
    def points(self) -> int:
        return self.start - self.remaining


def is_double(segment: str) -> bool:
    """Czy pole kończy lega: D1–D20 albo DB."""
    segment_score(segment)  # nieznane pole to błąd
    return segment.startswith("D")


def score_after(remaining: int, segment: str) -> int | None:
    """Wynik po jednej lotce albo None, gdy to „bust”. 0 oznacza wygraną."""
    left = remaining - segment_score(segment)
    if left >= MIN_SCORE or (left == 0 and is_double(segment)):
        return left
    return None


@cache
def after_table() -> NDArray[np.int64]:
    """score_after dla [obecny wynik, pole w kolejności SEGMENT_ORDER]; BUST oznacza „bust”."""
    table = np.full((START_SCORE + 1, len(SEGMENT_ORDER)), BUST)
    for remaining in range(MIN_SCORE, START_SCORE + 1):
        for i, segment in enumerate(SEGMENT_ORDER):
            left = score_after(remaining, segment)
            if left is not None:
                table[remaining, i] = left
    table.flags.writeable = False
    return table


def is_integer(value: object) -> bool:
    """Czy to liczba całkowita, także z numpy. bool się nie liczy."""
    return isinstance(value, (int, np.integer)) and not isinstance(value, bool)


def new_visit(start: int) -> Visit:
    if not is_integer(start) or not MIN_SCORE <= start <= START_SCORE:
        raise RulesError(
            f"wynik ma być liczbą całkowitą od {MIN_SCORE} do {START_SCORE}, a jest {start!r}"
        )
    return Visit(int(start), int(start), 0, "open")


def throw(visit: Visit, segment: str) -> Visit:
    """Podejście po kolejnej lotce. Lotka po wygranej, „bust” albo trzeciej lotce to błąd."""
    if visit.status != "open":
        raise RulesError(f"podejście jest skończone po {visit.darts}. lotce, a jest kolejna")
    darts = visit.darts + 1
    left = score_after(visit.remaining, segment)
    if left is None:
        return Visit(visit.start, visit.start, darts, "bust")
    if left == 0:
        return Visit(visit.start, 0, darts, "won")
    return Visit(visit.start, left, darts, "done" if darts == DARTS_PER_VISIT else "open")


def play_visit(start: int, segments: Iterable[str]) -> Visit:
    """Podejście od wyniku start. Przed trzecią lotką, bez wygranej i „bust”, zostaje „open”."""
    return reduce(throw, segments, new_visit(start))
