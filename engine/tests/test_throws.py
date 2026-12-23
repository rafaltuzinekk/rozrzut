from datetime import UTC, date, datetime
from pathlib import Path

import pytest

from rozrzut.throws import Issue, ThrowsFileError, parse_throws, read_throws

DATA = Path(__file__).resolve().parent / "data"
RAW = DATA / "valid_raw.csv"
PUBLIC = DATA / "valid_public.csv"


def raw_lines() -> list[str]:
    return RAW.read_text(encoding="utf-8").splitlines()


def edited(row: int, column: str, value: str, lines: list[str] | None = None) -> str:
    """valid_raw.csv z jednym polem zmienionym. row to numer wiersza w pliku (nagłówek = 1)."""
    lines = lines or raw_lines()
    header = lines[0].split(",")
    cells = lines[row - 1].split(",")
    cells[header.index(column)] = value
    lines[row - 1] = ",".join(cells)
    return "\n".join(lines) + "\n"


def issues_of(text: str) -> tuple[Issue, ...]:
    with pytest.raises(ThrowsFileError) as info:
        parse_throws(text, source="test.csv")
    return info.value.issues


def single_issue(text: str) -> Issue:
    issues = issues_of(text)
    assert len(issues) == 1, issues
    return issues[0]


# --- poprawne pliki -------------------------------------------------------------------------


def test_valid_raw_file() -> None:
    series = read_throws(RAW)
    assert [s.session_id for s in series] == ["a1b2", "c3d4"]
    t20, bull = series
    assert t20.target == "T20"
    assert t20.updated == datetime(2026, 12, 20, 10, 5, tzinfo=UTC)
    assert bull.updated == datetime(2026, 12, 20, 11, 0, 9, 500000, tzinfo=UTC)
    assert [t.throw_no for t in t20.throws] == list(range(1, 8))
    assert [t.segment for t in t20.throws] == ["T20", "S20", "S20", "0", "0", "X", "T1"]
    first = t20.throws[0]
    assert (first.x_mm, first.y_mm) == (0.0, 103.0)
    assert (first.target_x_mm, first.target_y_mm) == (0.0, 103.0)
    assert (first.visit, first.dart) == (1, 1)
    assert first.time == datetime(2026, 12, 20, 10, 0, 1, tzinfo=UTC)
    assert first.line == 2
    assert t20.throws[3].x_mm == 2.0 and t20.throws[3].y_mm == 180.0
    assert t20.source == "valid_raw.csv"
    assert [t.segment for t in bull.throws] == ["DB", "SB", "S10"]


def test_valid_public_file() -> None:
    series = read_throws(PUBLIC)
    assert [s.session_id for s in series] == ["s1", "s2"]
    assert all(s.updated is None for s in series)
    assert series[0].throws[0].time == date(2026, 12, 20)
    assert not isinstance(series[0].throws[0].time, datetime)


def test_empty_position_is_none_not_zero() -> None:
    throws = read_throws(RAW)[0].throws
    miss, bounce = throws[4], throws[5]
    assert (miss.segment, miss.x_mm, miss.y_mm) == ("0", None, None)
    assert (bounce.segment, bounce.x_mm, bounce.y_mm) == ("X", None, None)


def test_bom_and_crlf_give_same_series(tmp_path: Path) -> None:
    text = RAW.read_text(encoding="utf-8")
    for name, content in [
        ("bom.csv", b"\xef\xbb\xbf" + text.encode()),
        ("crlf.csv", text.replace("\n", "\r\n").encode()),
        ("bom_crlf.csv", b"\xef\xbb\xbf" + text.replace("\n", "\r\n").encode()),
        ("cr.csv", text.replace("\n", "\r").encode()),
    ]:
        path = tmp_path / name
        path.write_bytes(content)
        assert read_throws(path) == read_throws(RAW), name


def test_blank_lines_are_skipped_but_counted() -> None:
    lines = raw_lines()
    text = "\n".join([lines[0], "", lines[1], lines[2]] + lines[3:]) + "\n\n"
    issue = single_issue(text.replace(",S20,", ",T5,", 1))
    assert issue.line == 4


def test_header_only_is_empty_file() -> None:
    assert parse_throws(raw_lines()[0] + "\n") == []


@pytest.mark.parametrize("text", ["", "\n\n", "\r\n"])
def test_no_header_is_error(text: str) -> None:
    issue = single_issue(text)
    assert "nagłówk" in issue.message


def test_not_utf8(tmp_path: Path) -> None:
    path = tmp_path / "zle.csv"
    path.write_bytes(raw_lines()[0].encode() + b"\n\xff\xfe\n")
    with pytest.raises(ThrowsFileError) as info:
        read_throws(path)
    (issue,) = info.value.issues
    assert "UTF-8" in issue.message
    assert issue.source == "zle.csv"


def test_error_text_names_file_and_line() -> None:
    with pytest.raises(ThrowsFileError) as info:
        parse_throws(edited(3, "x_mm", "abc"), source="rzuty.csv")
    assert "rzuty.csv, wiersz 3:" in str(info.value)


# --- nagłówek -------------------------------------------------------------------------------


def test_missing_column() -> None:
    lines = [",".join(line.split(",")[:9] + line.split(",")[10:]) for line in raw_lines()]
    issue = single_issue("\n".join(lines))
    assert issue.line == 1
    assert "segment" in issue.message


def test_unknown_column() -> None:
    lines = [line + ",extra" for line in raw_lines()]
    issue = single_issue("\n".join(lines))
    assert issue.line == 1
    assert "extra" in issue.message


def test_duplicate_column() -> None:
    lines = [line + "," + line.split(",")[9] for line in raw_lines()]
    issue = single_issue("\n".join(lines))
    assert issue.line == 1
    assert "segment" in issue.message


def test_semicolon_separator_hint() -> None:
    issue = single_issue("\n".join(line.replace(",", ";") for line in raw_lines()))
    assert issue.line == 1
    assert "przecin" in issue.message


def test_columns_in_any_order() -> None:
    rows = [line.split(",") for line in raw_lines()]
    swapped = "\n".join(",".join([r[1], r[0], *r[2:]]) for r in rows)
    assert parse_throws(swapped) == read_throws(RAW)


def test_wrong_number_of_fields() -> None:
    lines = raw_lines()
    lines[2] += ",1"
    issue = single_issue("\n".join(lines))
    assert issue.line == 3


# --- pojedyncze wiersze ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("row", "column", "value", "fragment"),
    [
        (3, "x_mm", "abc", "liczb"),
        (3, "y_mm", "nan", "liczb"),
        (3, "x_mm", "inf", "liczb"),
        (3, "x_mm", '"5,2"', "liczb"),
        (3, "x_mm", " 5.2", "liczb"),
        (3, "target_x_mm", "zero", "liczb"),
        (3, "throw_no", "2.0", "całkowit"),
        (3, "visit", "0", "całkowit"),
        # Python czyta też cyfry spoza ASCII, a liczbę z tysięcy cyfr odrzuca własnym wyjątkiem.
        (3, "x_mm", "٥.٢", "liczb"),
        (3, "throw_no", "1٢", "całkowit"),
        (3, "throw_no", "1" * 5000, "całkowit"),
        (3, "throw_no", "1" * 10, "całkowit"),
        (3, "time_iso", "202٦-12-20T10:00:02.000Z", "time_iso"),
        (3, "session_id", "", "session_id"),
        (3, "segment", "T21", "nieznane pole"),
        (3, "segment", "x", "nieznane pole"),
        (3, "segment", "T20", "różni się"),
        (3, "x_mm", "", "jedna współrzędna"),
        (3, "y_mm", "", "jedna współrzędna"),
        (7, "x_mm", "1", "jedna współrzędna"),
        (3, "visit", "2", "visit"),
        (3, "dart", "3", "dart"),
        (3, "time_iso", "2026-12-20 10:00:02", "time_iso"),
        (3, "time_iso", "2026-12-20T10:00:02+01:00", "time_iso"),
        (3, "time_iso", "2026-02-30T10:00:02.000Z", "time_iso"),
        (3, "time_iso", "2026-12-20", "time_iso"),
        (3, "time_iso", "", "time_iso"),
        (3, "time_iso", "2026-12-20T24:00:00.000Z", "time_iso"),
        (3, "time_iso", "2026-12-20T10:60:00.000Z", "time_iso"),
        (3, "session_updated_iso", "2026-12-20T24:00:00Z", "session_updated_iso"),
        (3, "session_updated_iso", "wczoraj", "session_updated_iso"),
        (3, "session_updated_iso", "2026-13-01T10:05:00.000Z", "session_updated_iso"),
    ],
)
def test_row_error(row: int, column: str, value: str, fragment: str) -> None:
    issues = issues_of(edited(row, column, value))
    assert [i.line for i in issues] == [row] or all(i.line == row for i in issues), issues
    assert any(fragment in i.message for i in issues), issues


def test_unknown_target() -> None:
    lines = raw_lines()
    lines[1:8] = [line.replace(",T20,", ",T21,", 1) for line in lines[1:8]]
    issues = issues_of("\n".join(lines))
    assert [i.line for i in issues] == list(range(2, 9))
    assert all("nieznany cel" in i.message for i in issues)


@pytest.mark.parametrize(
    ("x", "y", "ok"),
    [
        ("0.005", "103.00", True),
        ("-0.01", "103.00", True),
        ("0.012", "103.00", False),
        ("0.02", "103.00", False),
        # Tolerancja dotyczy odległości, nie każdej osi osobno: √(0,008² + 0,008²) ≈ 0,0113.
        ("0.008", "103.008", False),
    ],
)
def test_target_center_tolerance(x: str, y: str, ok: bool) -> None:
    text = edited(4, "target_y_mm", y, edited(4, "target_x_mm", x).splitlines())
    if ok:
        assert parse_throws(text)[0].throws[2].target_x_mm == float(x)
    else:
        issue = single_issue(text)
        assert issue.line == 4
        assert "środek celu" in issue.message


def test_target_center_of_other_target() -> None:
    issue = single_issue(edited(9, "target_y_mm", "103.00"))
    assert issue.line == 9
    assert "środek celu" in issue.message


def test_bounce_with_position() -> None:
    issue = single_issue(edited(8, "segment", "X"))
    assert issue.line == 8
    assert "X" in issue.message and "pozycj" in issue.message


def test_field_without_position() -> None:
    issue = single_issue(edited(6, "segment", "S20"))
    assert issue.line == 6
    assert "bez pozycji" in issue.message


@pytest.mark.parametrize(("y", "ok"), [("170.1", True), ("225.6", True), ("225.7", False)])
def test_miss_with_position_outside_board(y: str, ok: bool) -> None:
    text = edited(5, "y_mm", y, edited(5, "x_mm", "0").splitlines())
    if ok:
        parse_throws(text)
    else:
        issue = single_issue(text)
        assert issue.line == 5
        assert "225,6" in issue.message


@pytest.mark.parametrize("y", ["169", "170", "103", "0"])
def test_miss_with_position_inside_scoring_area(y: str) -> None:
    issue = single_issue(edited(5, "y_mm", y, edited(5, "x_mm", "0").splitlines()))
    assert issue.line == 5
    assert "170" in issue.message


# --- serie ----------------------------------------------------------------------------------


def renumbered(changes: dict[int, int]) -> str:
    """Zmienia throw_no (z dopasowanymi visit i dart) w podanych wierszach."""
    lines = raw_lines()
    for row, no in changes.items():
        text = edited(row, "throw_no", str(no), lines)
        text = edited(row, "visit", str((no - 1) // 3 + 1), text.splitlines())
        lines = edited(row, "dart", str((no - 1) % 3 + 1), text.splitlines()).splitlines()
    return "\n".join(lines) + "\n"


def test_throw_numbers_must_start_at_one() -> None:
    issue = single_issue(renumbered({9: 4, 10: 5, 11: 6}))
    assert issue.line == 9
    assert "throw_no" in issue.message


def test_throw_numbers_gap() -> None:
    issue = single_issue(renumbered({8: 8}))
    assert issue.line == 8
    assert "throw_no" in issue.message


def test_throw_number_repeated() -> None:
    issue = single_issue(renumbered({8: 6}))
    assert issue.line == 8
    assert "powtórz" in issue.message


def test_rows_of_series_in_any_order() -> None:
    lines = raw_lines()
    shuffled = [lines[0], lines[9], *reversed(lines[1:8]), lines[8], lines[10]]
    assert parse_throws("\n".join(shuffled)) == read_throws(RAW)


def test_series_with_two_targets() -> None:
    lines = raw_lines()
    extra = lines[8].replace("c3d4,BULL,0.00,0.00", "a1b2,BULL,0.00,0.00")
    lines.append(extra.replace(",1,1,1,", ",8,3,2,").replace("11:00:09.500Z", "10:05:00.000Z"))
    issue = single_issue("\n".join(lines))
    assert issue.line == 12
    assert "BULL" in issue.message and "T20" in issue.message and "wiersz 2" in issue.message


def test_series_with_two_update_times() -> None:
    issue = single_issue(edited(5, "session_updated_iso", "2026-12-20T10:06:00.000Z"))
    assert issue.line == 5
    assert "session_updated_iso" in issue.message and "wiersz 2" in issue.message


def test_public_file_with_full_timestamp() -> None:
    lines = PUBLIC.read_text(encoding="utf-8").splitlines()
    lines[3] = lines[3].replace("2026-12-20", "2026-12-20T10:00:03.000Z")
    issue = single_issue("\n".join(lines))
    assert issue.line == 4
    assert "time_iso" in issue.message


def test_unassignable_row_does_not_hide_other_series_errors() -> None:
    """Wiersz bez serii wyłącza tylko sprawdzanie luk, bo brakująca lotka mogła być w nim."""
    lines = raw_lines()
    lines[2] += ",1"  # wiersz 3: zła liczba pól, nie wiadomo, do której serii należy
    lines[9] = lines[9].replace("c3d4,BULL", "c3d4,D20")  # wiersz 10: inny cel w serii
    lines[10] = lines[10].replace(",3,1,3,", ",2,1,2,")  # wiersz 11: powtórzony throw_no
    issues = issues_of("\n".join(lines))
    assert [i.line for i in issues] == [3, 10, 10, 11]
    assert "pól" in issues[0].message
    assert any("cel D20" in i.message for i in issues if i.line == 10)
    assert "powtórz" in issues[3].message


def test_all_errors_at_once_sorted_by_line() -> None:
    with pytest.raises(ThrowsFileError) as info:
        read_throws(DATA / "many_errors.csv")
    issues = info.value.issues
    assert [i.line for i in issues] == [3, 5, 6]
    assert "różni się" in issues[0].message
    assert "liczb" in issues[1].message
    assert "X" in issues[2].message
    assert all(i.source == "many_errors.csv" for i in issues)


# --- poprawki po przeglądzie ----------------------------------------------------------------


def test_broken_first_row_does_not_blame_valid_rows() -> None:
    """Zły cel w pierwszym wierszu serii to jeden błąd, a nie zarzut wobec poprawnych wierszy."""
    issue = single_issue(edited(2, "target", "T21"))
    assert issue.line == 2
    assert "nieznany cel" in issue.message


def test_broken_first_update_time_does_not_blame_valid_rows() -> None:
    issue = single_issue(edited(2, "session_updated_iso", "wczoraj"))
    assert issue.line == 2
    assert "session_updated_iso" in issue.message


def test_one_odd_target_in_series_is_reported_once() -> None:
    issue = single_issue(edited(5, "target", "T21"))
    assert issue.line == 5
    assert "nieznany cel" in issue.message


def test_multiline_field_reports_line_where_record_starts() -> None:
    """Pole w cudzysłowie może mieć znak nowej linii; numer wiersza to początek rekordu."""
    lines = raw_lines()
    text = edited(3, "x_mm", '"5\n.2"', lines[:])
    # Po wstawieniu nowej linii lotka bez pozycji (dawny wiersz 6) zaczyna się w linii 7.
    text = edited(7, "segment", "S20", text.split("\n")[:-1])
    issues = issues_of(text)
    assert [i.line for i in issues] == [3, 7]
    assert "liczb" in issues[0].message
    assert "bez pozycji" in issues[1].message


def test_unclosed_quote_reports_line_where_it_starts() -> None:
    lines = raw_lines()
    lines[2] = '"' + lines[2]
    issues = issues_of("\n".join(lines) + "\n")
    assert issues[0].line == 3


def test_header_after_blank_lines_reports_its_own_line() -> None:
    issues = issues_of("\n\nabc\n")
    assert issues
    assert all(i.line == 3 for i in issues)
