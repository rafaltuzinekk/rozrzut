import json
import math
from pathlib import Path

import pytest
from hypothesis import assume, given
from hypothesis import strategies as st

from rozrzut.board import (
    R_BOARD_EDGE,
    R_DOUBLE_OUTER,
    SECTORS,
    SEGMENTS,
    TARGETS,
    is_on_board,
    segment_at,
    segment_score,
    target_center,
)

SHARED = Path(__file__).resolve().parents[2] / "shared"
CONTROL = json.loads((SHARED / "control" / "segments.json").read_text(encoding="utf-8"))
RING_EDGES = (6.35, 15.9, 99.0, 107.0, 162.0, 170.0)
ALL_TARGETS = ["BULL"] + [f"{p}{n}" for p in "TD" for n in range(1, 21)]


@pytest.mark.parametrize("case", CONTROL, ids=lambda c: f"({c['x']},{c['y']})->{c['segment']}")
def test_control_segments(case: dict) -> None:
    assert segment_at(case["x"], case["y"]) == case["segment"]


def test_segment_names() -> None:
    expected = {"DB", "SB", "0"} | {f"{p}{n}" for p in "SDT" for n in range(1, 21)}
    assert expected == SEGMENTS
    assert set(ALL_TARGETS) == TARGETS


@pytest.mark.parametrize(
    ("segment", "points"),
    [("T20", 60), ("D20", 40), ("S5", 5), ("T1", 3), ("SB", 25), ("DB", 50), ("0", 0), ("X", 0)],
)
def test_segment_score(segment: str, points: int) -> None:
    assert segment_score(segment) == points


def test_segment_score_unknown() -> None:
    with pytest.raises(ValueError):
        segment_score("T21")


@pytest.mark.parametrize(
    ("target", "x", "y"),
    [
        ("BULL", 0, 0),
        ("T20", 0, 103),
        ("D20", 0, 166),
        ("D3", 0, -166),
        ("T19", -31.83, -97.96),
        ("D6", 166, 0),
        ("D11", -166, 0),
    ],
)
def test_target_center(target: str, x: float, y: float) -> None:
    cx, cy = target_center(target)
    assert cx == pytest.approx(x, abs=0.01)
    assert cy == pytest.approx(y, abs=0.01)


@pytest.mark.parametrize("target", ALL_TARGETS)
def test_target_center_lies_in_its_field(target: str) -> None:
    expected = "DB" if target == "BULL" else target
    assert segment_at(*target_center(target)) == expected


@pytest.mark.parametrize("target", ["T21", "S20", "D0", "bull", ""])
def test_target_center_unknown(target: str) -> None:
    with pytest.raises(ValueError):
        target_center(target)


def test_is_on_board_edge() -> None:
    assert is_on_board(0, 225.5)
    assert not is_on_board(0, 225.6)
    assert segment_at(0, 225.5) == "0"
    assert segment_at(0, 300) == "0"


coord = st.floats(min_value=-300, max_value=300, allow_nan=False)


def clockwise_angle(x: float, y: float) -> float:
    return math.degrees(math.atan2(x, y)) % 360


def rotate_clockwise(x: float, y: float, degrees: float) -> tuple[float, float]:
    r, a = math.hypot(x, y), math.radians(clockwise_angle(x, y) + degrees)
    return r * math.sin(a), r * math.cos(a)


@given(coord, coord)
def test_every_point_has_exactly_one_field(x: float, y: float) -> None:
    assert segment_at(x, y) in SEGMENTS


@given(coord, coord)
def test_beyond_double_ring_scores_zero(x: float, y: float) -> None:
    r = math.hypot(x, y)
    assume(abs(r - R_DOUBLE_OUTER) > 1e-6)
    assert (segment_at(x, y) == "0") == (r > R_DOUBLE_OUTER)
    assume(abs(r - R_BOARD_EDGE) > 1e-6)
    assert is_on_board(x, y) == (r <= R_BOARD_EDGE)


def ring(segment: str) -> str:
    return segment if segment in {"DB", "SB", "0"} else segment[0]


@given(coord, coord)
def test_rotation_by_18_degrees_keeps_ring_and_moves_number(x: float, y: float) -> None:
    r = math.hypot(x, y)
    assume(all(abs(r - edge) > 1e-6 for edge in RING_EDGES))
    a = clockwise_angle(x, y)
    assume(min(abs((a - 9) % 18), 18 - abs((a - 9) % 18)) > 1e-6)
    before = segment_at(x, y)
    after = segment_at(*rotate_clockwise(x, y, 18))
    assert ring(after) == ring(before)
    if ring(before) in {"S", "D", "T"}:
        i = SECTORS.index(int(before[1:]))
        assert int(after[1:]) == SECTORS[(i + 1) % 20]
