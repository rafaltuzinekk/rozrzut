"""Zasady podejścia w 501 (SPEC, „Strategia 501”)."""

import json
from pathlib import Path

import pytest
from hypothesis import given
from hypothesis import strategies as st

from rozrzut.board import SEGMENTS, segment_score
from rozrzut.fields import SEGMENT_ORDER
from rozrzut.rules import (
    BUST,
    RulesError,
    Visit,
    after_table,
    is_double,
    new_visit,
    play_visit,
    score_after,
    throw,
)

SHARED = Path(__file__).resolve().parents[2] / "shared"
VISITS = json.loads((SHARED / "control" / "visits.json").read_text(encoding="utf-8"))

starts = st.integers(2, 501)
# Małe wyniki osobno, bo tam zdarzają się wygrane i „bust”.
any_start = st.one_of(starts, st.integers(2, 60))
segments = st.sampled_from(sorted(SEGMENTS | {"X"}))


def play_until_closed(start: int, darts: list[str]) -> Visit:
    visit = new_visit(start)
    for segment in darts:
        if visit.status != "open":
            break
        visit = throw(visit, segment)
    return visit


@pytest.mark.parametrize("case", VISITS, ids=lambda c: f"{c['start']}-{'-'.join(c['darts'])}")
def test_control_visits(case: dict) -> None:
    visit = play_visit(case["start"], case["darts"])
    assert visit.remaining == case["after"]
    assert visit.darts == len(case["darts"])
    assert visit.points == case["start"] - case["after"]
    assert (visit.status == "won") == (case["after"] == 0)
    assert (visit.status == "bust") == case["note"].startswith("bust")


@given(any_start, st.lists(segments, min_size=3, max_size=3))
def test_score_after_visit_is_never_negative_one_or_higher(start: int, darts: list[str]) -> None:
    visit = play_until_closed(start, darts)
    assert visit.status in {"done", "won", "bust"}
    assert 0 <= visit.remaining <= start
    assert visit.remaining != 1
    assert 1 <= visit.darts <= 3
    assert visit.points == start - visit.remaining


@given(any_start, st.lists(segments, min_size=3, max_size=3))
def test_visit_adds_up(start: int, darts: list[str]) -> None:
    visit = play_until_closed(start, darts)
    thrown = darts[: visit.darts]
    if visit.status == "bust":
        assert (visit.points, visit.remaining) == (0, start)
        left = start - sum(map(segment_score, thrown))
        assert left < 0 or left == 1 or (left == 0 and not is_double(thrown[-1]))
    else:
        assert visit.points == sum(map(segment_score, thrown))
    if visit.status == "won":
        assert thrown[-1] == "DB" or thrown[-1].startswith("D")


def test_doubles() -> None:
    assert {s for s in SEGMENTS | {"X"} if is_double(s)} == {"DB"} | {f"D{n}" for n in range(1, 21)}


@pytest.mark.parametrize(
    ("remaining", "segment", "after"),
    [(40, "D20", 0), (40, "S20", 20), (20, "S20", None), (3, "D1", None), (2, "S1", None)]
    + [(2, "T20", None), (50, "DB", 0), (25, "SB", None), (2, "X", 2), (2, "0", 2)],
)
def test_score_after(remaining: int, segment: str, after: int | None) -> None:
    assert score_after(remaining, segment) == after


@pytest.mark.parametrize(
    ("start", "darts"),
    [(40, ["D20"]), (10, ["S20"]), (501, ["0", "0", "0"])],
    ids=["po wygranej", "po bust", "czwarta"],
)
def test_dart_after_closed_visit_is_an_error(start: int, darts: list[str]) -> None:
    visit = play_visit(start, darts)
    with pytest.raises(RulesError, match="podejście jest skończone"):
        throw(visit, "S1")
    with pytest.raises(RulesError, match="podejście jest skończone"):
        play_visit(start, [*darts, "S1"])


def test_visit_can_stay_open() -> None:
    visit = play_visit(100, ["T20", "X"])
    assert visit == Visit(start=100, remaining=40, darts=2, status="open")
    assert new_visit(100) == play_visit(100, [])


@pytest.mark.parametrize("start", [1, 0, -5, 502, 40.0, "40", True, None])
def test_wrong_start(start: object) -> None:
    with pytest.raises(RulesError, match="od 2 do 501"):
        new_visit(start)  # type: ignore[arg-type]


@pytest.mark.parametrize("segment", ["D21", "", "BULL", "t20"])
def test_unknown_segment(segment: str) -> None:
    with pytest.raises(ValueError, match="nieznane pole"):
        throw(new_visit(501), segment)
    with pytest.raises(ValueError, match="nieznane pole"):
        is_double(segment)


@given(remaining=any_start, segment=st.sampled_from(SEGMENT_ORDER))
def test_after_table_repeats_score_after(remaining: int, segment: str) -> None:
    left = after_table()[remaining, SEGMENT_ORDER.index(segment)]
    assert (None if left == BUST else left) == score_after(remaining, segment)
