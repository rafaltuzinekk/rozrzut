"""Cele i punkty ekranu startowego (shared/start.json) pasują do silnika."""

import json
from pathlib import Path

import build_phone_cases as phone_cases
import build_profile_results as profile_results
import build_start_table as start_table
import numpy as np
import pytest

from rozrzut.aim import aim_map, expected_points
from rozrzut.board import R_DOUBLE_OUTER, segment_at, target_center
from rozrzut.profile import Profile

# Punkty z 3 lotek w pliku są zaokrąglone do 0,001.
TOL_POINTS = 0.001
# Przeskok celu z T20 do T19 jest między 16 a 17 mm. Pełna mapa dla reszty to test slow.
QUICK_SDS = (10, 16, 17, 30)


def _read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def saved() -> dict:
    return _read(start_table.START_FILE)


def _profile(sd: float) -> Profile:
    return Profile.from_sd((0.0, 0.0), (sd, sd), 0.0)


def _three_darts(points: list, profile: Profile, targets: dict | None = None) -> np.ndarray:
    return 3 * expected_points(points, profile, targets or {})


def test_slider_covers_5_to_60_mm(saved: dict) -> None:
    assert [row[0] for row in saved["slider"]] == list(range(5, 61))


def test_points_match_engine(saved: dict) -> None:
    for sd, x, y, best, t20 in saved["slider"]:
        now = _three_darts([(x, y), target_center("T20")], _profile(sd))
        assert [best, t20] == pytest.approx(now, abs=TOL_POINTS), f"rozrzut {sd} mm"


def test_no_neighbour_is_better(saved: dict) -> None:
    steps = [(i, j) for i in (-1, 0, 1) for j in (-1, 0, 1)]
    for sd, x, y, best, _ in saved["slider"]:
        near = [(x + i, y + j) for i, j in steps if np.hypot(x + i, y + j) <= R_DOUBLE_OUTER]
        assert _three_darts(near, _profile(sd)).max() <= best + TOL_POINTS, f"rozrzut {sd} mm"


def test_best_aim_jumps_from_t20_to_t19(saved: dict) -> None:
    aims = {row[0]: segment_at(row[1], row[2]) for row in saved["slider"]}
    assert (aims[16], aims[17]) == ("T20", "T19")


@pytest.mark.parametrize(
    "sd",
    [
        pytest.param(sd, marks=[] if sd in QUICK_SDS else pytest.mark.slow)
        for sd in start_table.SLIDER_SDS_MM
    ],
)
def test_best_aim_matches_full_map(saved: dict, sd: int) -> None:
    row = saved["slider"][sd - start_table.SLIDER_SDS_MM[0]]
    best = aim_map(_profile(sd), {}).best
    assert row[:3] == [sd, *best.point]
    assert row[3] == pytest.approx(3 * best.expected, abs=TOL_POINTS)


def test_example_is_the_author_profile(saved: dict) -> None:
    example, cases = saved["example"], _read(phone_cases.CASES_FILE)
    shared, targets = phone_cases.saved_profile(cases["cases"]["author"])
    assert saved["data_sha256"] == cases["data_sha256"]
    assert example["profile"] == pytest.approx([*shared.shift, *shared.cov], abs=0.01)
    now = _three_darts([example["aim"], target_center("T20")], shared, targets)
    assert [example["best"], example["t20"]] == pytest.approx(now, abs=0.01)


def test_example_matches_notebook(saved: dict) -> None:
    results = _read(profile_results.RESULTS_FILE)
    example, notebook = saved["example"], results["with_misses"]
    assert saved["data_sha256"] == results["data_sha256"]
    assert example["aim"] == notebook["aim"]["best"]["point"]
    assert example["best"] == pytest.approx(
        notebook["aim"]["best"]["three_darts"], abs=profile_results.TOL_POINTS
    )
    assert example["t20"] == pytest.approx(
        notebook["aim"]["targets"]["T20"], abs=profile_results.TOL_POINTS
    )
    counted = sum(row["n"] + row["n_bounced"] for row in notebook["targets"].values())
    assert example["throws"] == counted
