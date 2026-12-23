"""Wersja publiczna pliku z rzutami: format_public i skrypt publish_data.py."""

import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

import publish_data
import pytest
from hypothesis import given
from hypothesis import strategies as st

from rozrzut.board import R_BOARD_EDGE, is_on_board, segment_at
from rozrzut.throws import Series, Throw, format_public, load_throws, parse_throws, read_throws

DATA = Path(__file__).resolve().parent / "data"
RAW = DATA / "valid_raw.csv"
PUBLIC = DATA / "valid_public.csv"
START = datetime(2026, 12, 20, 22, tzinfo=UTC)

Position = tuple[float, float] | None


def make_series(
    sid: str, positions: list[Position], start: datetime = START, blank: str = "0"
) -> Series:
    """Syntetyczna seria w T20; pozycja None to lotka bez współrzędnych z polem blank."""
    throws = tuple(
        Throw(
            sid,
            "T20",
            0.0,
            103.0,
            n,
            (n - 1) // 3 + 1,
            (n - 1) % 3 + 1,
            None if p is None else p[0],
            None if p is None else p[1],
            blank if p is None else segment_at(*p),
            start + timedelta(seconds=n),
            line=n + 1,
        )
        for n, p in enumerate(positions, start=1)
    )
    return Series(sid, "T20", start + timedelta(hours=1), throws, "raw.csv")


def content(series: Series) -> list[tuple]:
    """Treść rzutów bez tego, co wersja publiczna zmienia: session_id i godziny."""
    return [
        (t.target, t.target_x_mm, t.target_y_mm, t.throw_no, t.visit, t.dart)
        + (t.x_mm, t.y_mm, t.segment, t.time.isoformat()[:10])
        for t in series.throws
    ]


def test_public_version_keeps_throws_and_drops_private_columns() -> None:
    original = read_throws(RAW)
    text = format_public(original)
    assert "session_updated_iso" not in text
    assert "a1b2" not in text and "c3d4" not in text
    assert not re.search(r"\d{2}:\d{2}", text)
    public = parse_throws(text)
    assert [s.session_id for s in public] == ["s1", "s2"]
    assert [content(s) for s in public] == [content(s) for s in original]


def test_public_text_format() -> None:
    lines = format_public(read_throws(RAW)).split("\n")
    header = PUBLIC.read_text(encoding="utf-8").splitlines()[0]
    assert lines[0] == header
    assert lines[1] == "s1,T20,0.00,103.00,1,1,1,0,103,T20,2026-12-20"
    assert lines[2] == "s1,T20,0.00,103.00,2,1,2,5.2,95.1,S20,2026-12-20"
    # Pudło bez pozycji i lotka odbita: puste współrzędne, nigdy zero.
    assert lines[5] == "s1,T20,0.00,103.00,5,2,2,,,0,2026-12-20"
    assert lines[6] == "s1,T20,0.00,103.00,6,2,3,,,X,2026-12-20"
    assert lines[-1] == ""


def test_series_are_numbered_by_start_also_above_nine() -> None:
    # Pierwotne id są w kolejności odwrotnej do rozpoczęcia, a x mówi, która to seria.
    series = [
        make_series(f"id{99 - n}", [(float(n), 103.0)], START + timedelta(minutes=n))
        for n in range(12)
    ]
    rows = [line.split(",") for line in format_public(series[::-1]).splitlines()[1:]]
    assert [(row[0], row[7]) for row in rows] == [(f"s{n + 1}", str(n)) for n in range(12)]


def test_date_is_utc_date_of_each_throw() -> None:
    late = make_series(
        "a", [(0.0, 103.0), (1.0, 103.0)], START.replace(hour=23, minute=59) + timedelta(seconds=58)
    )
    dates = [line.split(",")[-1] for line in format_public([late]).splitlines()[1:]]
    assert dates == ["2026-12-20", "2026-12-21"]


def test_no_series_gives_header_only() -> None:
    assert parse_throws(format_public([])) == []


def test_public_input_is_rejected() -> None:
    with pytest.raises(ValueError, match="publiczn"):
        format_public(read_throws(PUBLIC))


def test_repeated_session_is_rejected() -> None:
    series = read_throws(RAW)
    with pytest.raises(ValueError, match="a1b2"):
        format_public([*series, series[0]])


coordinate = st.floats(-R_BOARD_EDGE, R_BOARD_EDGE)
position = st.none() | st.tuples(coordinate, coordinate).filter(lambda p: is_on_board(*p))


@given(positions=st.lists(position, min_size=1, max_size=9), blank=st.sampled_from(["0", "X"]))
def test_round_trip(positions: list[Position], blank: str) -> None:
    original = make_series("a", positions, blank=blank)
    (public,) = parse_throws(format_public([original]))
    assert content(public) == content(original)


def test_script_writes_public_file(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "public" / "rzuty.csv"
    assert publish_data.main([str(RAW), "--out", str(out)]) == 0
    assert out.read_bytes() == format_public(read_throws(RAW)).encode("utf-8")
    assert "s1" in capsys.readouterr().out


def test_script_merges_overlapping_exports(tmp_path: Path) -> None:
    out = tmp_path / "rzuty.csv"
    exports = [DATA / "export_a.csv", DATA / "export_b.csv"]
    assert publish_data.main([*map(str, exports), "--out", str(out)]) == 0
    assert [len(s.throws) for s in read_throws(out)] == [
        len(s.throws) for s in load_throws(exports)
    ]


def test_script_keeps_old_file_when_input_is_bad(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "rzuty.csv"
    out.write_text("stara treść", encoding="utf-8")
    assert publish_data.main([str(DATA / "many_errors.csv"), "--out", str(out)]) == 1
    assert out.read_text(encoding="utf-8") == "stara treść"
    assert "many_errors.csv, wiersz" in capsys.readouterr().err


def test_script_keeps_old_file_when_export_has_no_series(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    empty, out = tmp_path / "rzuty-pusty.csv", tmp_path / "rzuty.csv"
    empty.write_text(RAW.read_text(encoding="utf-8").splitlines()[0] + "\n", encoding="utf-8")
    out.write_text("stara treść", encoding="utf-8")
    assert publish_data.main([str(empty), "--out", str(out)]) == 1
    assert out.read_text(encoding="utf-8") == "stara treść"
    assert "serii" in capsys.readouterr().err


def test_script_without_input_files(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(publish_data, "RAW_DIR", tmp_path)
    assert publish_data.main(["--out", str(tmp_path / "rzuty.csv")]) == 1
    assert not (tmp_path / "rzuty.csv").exists()
