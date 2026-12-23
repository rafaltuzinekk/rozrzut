from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from hypothesis import given
from hypothesis import strategies as st

from rozrzut.throws import (
    MergeError,
    Series,
    Throw,
    ThrowsFileError,
    load_throws,
    merge_series,
    read_throws,
)

DATA = Path(__file__).resolve().parent / "data"
EXPORT_A = DATA / "export_a.csv"
EXPORT_B = DATA / "export_b.csv"
RAW = DATA / "valid_raw.csv"
PUBLIC = DATA / "valid_public.csv"
START = datetime(2026, 12, 20, 10, tzinfo=UTC)


def make_series(sid: str, updated: int | None, darts: int, source: str) -> Series:
    """Syntetyczna seria w T20: darts lotek, chwila zmiany START + updated sekund."""
    throws = tuple(
        Throw(
            sid,
            "T20",
            0.0,
            103.0,
            n,
            (n - 1) // 3 + 1,
            (n - 1) % 3 + 1,
            0.0,
            103.0,
            "T20",
            START + timedelta(seconds=n),
            line=n + 1,
        )
        for n in range(1, darts + 1)
    )
    stamp = None if updated is None else START + timedelta(seconds=updated)
    return Series(sid, "T20", stamp, throws, source)


def ids(series: list[Series]) -> list[tuple[str, int]]:
    return [(s.session_id, len(s.throws)) for s in series]


@pytest.mark.parametrize("order", [(EXPORT_A, EXPORT_B), (EXPORT_B, EXPORT_A)])
def test_newer_version_wins(order: tuple[Path, Path]) -> None:
    merged = load_throws(order)
    assert ids(merged) == [("aaa", 3), ("bbb", 1), ("ccc", 1)]
    assert merged[0].source == "export_b.csv"


def test_merge_series_matches_load_throws() -> None:
    files = [read_throws(EXPORT_A), read_throws(EXPORT_B)]
    assert merge_series(files) == load_throws([EXPORT_A, EXPORT_B])


def test_same_moment_same_content_kept_once() -> None:
    a = [make_series("x", 5, 3, "a.csv")]
    b = [make_series("x", 5, 3, "b.csv")]
    assert ids(merge_series([a, b])) == [("x", 3)]


def test_same_moment_different_content_is_error() -> None:
    a = [make_series("x", 5, 3, "a.csv")]
    b = [make_series("x", 5, 4, "b.csv")]
    for files in ([a, b], [b, a]):
        with pytest.raises(MergeError) as info:
            merge_series(files)
        (issue,) = info.value.issues
        assert "x" in issue.message and "a.csv" in issue.message and "b.csv" in issue.message


def test_target_center_within_tolerance_is_not_content() -> None:
    """Środek celu zaokrąglony inaczej to te same rzuty, a nie konflikt."""
    a = make_series("x", 5, 3, "a.csv")
    throws = tuple(replace(t, target_x_mm=0.005, target_y_mm=103.004) for t in a.throws)
    b = replace(a, throws=throws, source="b.csv")
    assert ids(merge_series([[a], [b]])) == [("x", 3)]


def test_older_conflict_does_not_matter() -> None:
    a = [make_series("x", 5, 3, "a.csv")]
    b = [make_series("x", 5, 4, "b.csv")]
    c = [make_series("x", 9, 6, "c.csv")]
    assert ids(merge_series([a, b, c])) == [("x", 6)]


def test_disjoint_series_are_added() -> None:
    a = [make_series("x", 5, 3, "a.csv")]
    b = [make_series("y", 5, 2, "b.csv")]
    assert sorted(ids(merge_series([b, a]))) == [("x", 3), ("y", 2)]


def test_single_public_file_alone() -> None:
    assert ids(load_throws([PUBLIC])) == [("s1", 7), ("s2", 3)]


@pytest.mark.parametrize("order", [(RAW, PUBLIC), (PUBLIC, RAW)])
def test_raw_and_public_cannot_be_merged(order: tuple[Path, Path]) -> None:
    for call in (lambda: load_throws(order), lambda: merge_series(map(read_throws, order))):
        with pytest.raises(MergeError) as info:
            call()
        (issue,) = info.value.issues
        assert "valid_raw.csv" in issue.message and "valid_public.csv" in issue.message


def test_two_public_files_cannot_be_merged() -> None:
    a = [make_series("s1", None, 3, "a.csv")]
    b = [make_series("s2", None, 3, "b.csv")]
    with pytest.raises(MergeError) as info:
        merge_series([a, b])
    assert "publiczn" in info.value.issues[0].message


def test_empty_files_are_fine() -> None:
    assert merge_series([]) == []
    assert ids(merge_series([[], [make_series("x", 1, 1, "a.csv")]])) == [("x", 1)]


def test_load_reports_errors_from_all_files(tmp_path: Path) -> None:
    broken = tmp_path / "zepsuty.csv"
    broken.write_text("abc\n", encoding="utf-8")
    with pytest.raises(ThrowsFileError) as info:
        load_throws([DATA / "many_errors.csv", EXPORT_A, broken])
    sources = [i.source for i in info.value.issues]
    assert sources.count("many_errors.csv") == 3
    assert "zepsuty.csv" in sources


# --- własność: kolejność plików nie ma znaczenia ---------------------------------------------

series_st = st.builds(
    make_series,
    sid=st.sampled_from(["a", "b", "c"]),
    updated=st.integers(0, 3),
    darts=st.integers(1, 4),
    source=st.just(""),
)


@st.composite
def files_st(draw: st.DrawFn) -> list[list[Series]]:
    files = draw(
        st.lists(st.lists(series_st, max_size=3, unique_by=lambda s: s.session_id), max_size=4)
    )
    return [
        [Series(s.session_id, s.target, s.updated, s.throws, f"f{i}.csv") for s in file]
        for i, file in enumerate(files)
    ]


def outcome(files: list[list[Series]]) -> object:
    try:
        return ("ok", merge_series(files))
    except MergeError as error:
        return ("error", sorted(i.message for i in error.issues))


@given(files_st(), st.randoms(use_true_random=False))
def test_merge_does_not_depend_on_file_order(files: list[list[Series]], rnd) -> None:
    shuffled = files[:]
    rnd.shuffle(shuffled)
    assert outcome(shuffled) == outcome(files)
