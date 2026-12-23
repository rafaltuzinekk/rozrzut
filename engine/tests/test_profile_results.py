"""Skrypt build_profile_results.py: odczyt, odcisk danych i niezależność od liczby procesów."""

import json
import math
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from pathlib import Path

import build_profile_results as results_script
import numpy as np
import pytest

from rozrzut.diagnostics import fit_common_nu
from rozrzut.throws import Series, read_throws


def write_results(tmp_path: Path, data: bytes) -> tuple[Path, Path]:
    data_file, results_file = tmp_path / "rzuty.csv", tmp_path / "wyniki.json"
    data_file.write_bytes(data)
    content = {"data_sha256": results_script.data_hash(data_file), "x": 1}
    results_file.write_text(json.dumps(content), encoding="utf-8")
    return results_file, data_file


def test_load_results_for_unchanged_data(tmp_path: Path) -> None:
    files = write_results(tmp_path, b"a,b\n1,2\n")
    assert results_script.load_results(*files)["x"] == 1


def test_line_endings_do_not_change_data(tmp_path: Path) -> None:
    results_file, data_file = write_results(tmp_path, b"a,b\n1,2\n")
    data_file.write_bytes(b"a,b\r\n1,2\r\n")
    assert results_script.load_results(results_file, data_file)["x"] == 1


def test_one_changed_byte_stops_with_command(tmp_path: Path) -> None:
    results_file, data_file = write_results(tmp_path, b"a,b\n1,2\n")
    data_file.write_bytes(b"a,b\n1,3\n")
    with pytest.raises(results_script.StaleResultsError, match="build_profile_results.py"):
        results_script.load_results(results_file, data_file)


def test_missing_results_stop_with_command(tmp_path: Path) -> None:
    _, data_file = write_results(tmp_path, b"a,b\n1,2\n")
    with pytest.raises(results_script.StaleResultsError, match="build_profile_results.py"):
        results_script.load_results(tmp_path / "nie_ma.json", data_file)


def test_null_distribution_does_not_depend_on_workers() -> None:
    points = np.random.default_rng(1).normal(0, 15, size=(40, 2))
    obs = {"BULL": (points, 0)}
    normal = fit_common_nu(obs).normal
    runs = []
    for workers in (1, 2):
        with ProcessPoolExecutor(workers) as pool:
            parts = results_script.null_distribution(pool, obs, normal, 45, seed=3)
            runs.append([v for part in parts for v in part.result()])
    assert len(runs[0]) == 45
    assert runs[0] == runs[1]


def series_with_second_t20() -> tuple[list[Series], list[Series]]:
    """Małe serie w T20 (a1b2) i drugi cel oraz to samo z drugą serią w T20."""
    series = read_throws(Path(__file__).parent / "data" / "valid_raw.csv")
    first = next(s for s in series if s.target == "T20")
    second = replace(
        first, session_id="s6", throws=tuple(replace(t, session_id="s6") for t in first.throws)
    )
    return series, [*series, second]


def test_target_order_has_each_target_once() -> None:
    one, two = series_with_second_t20()
    assert results_script.target_order(two) == [s.target for s in one]


def test_removed_throw_is_named_by_target_and_by_series_when_needed() -> None:
    one, two = series_with_second_t20()
    sid = next(s.session_id for s in one if s.target == "T20")
    assert results_script.removed_names(one, [(sid, 2)]) == [["T20", 2]]
    assert results_script.removed_names(two, [(sid, 2)]) == [[f"T20 ({sid})", 2]]


def test_p_value_is_never_zero() -> None:
    assert results_script.p_value(5.0, [0.0] * 99) == 0.01
    assert results_script.p_value(0.0, [0.0] * 99) == 1.0


def test_dump_is_valid_json_with_number_lists_in_one_line() -> None:
    text = results_script._dump({"a": [1.23456789, -2.0], "b": [{"c": (1, 2)}], "d": None})
    assert json.loads(text) == {"a": [1.234568, -2.0], "b": [{"c": [1, 2]}], "d": None}
    assert '"a": [1.234568, -2.0]' in text


def test_infinite_nu_is_saved_as_null() -> None:
    assert results_script._finite(math.inf) is None
    assert results_script._finite(12.5) == 12.5
