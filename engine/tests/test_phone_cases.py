"""Przypadki do sprawdzenia TypeScriptu pasują do danych publicznych i do kodu."""

import build_phone_cases as cases_script
import numpy as np
import pytest

from rozrzut.fields import SEGMENT_ORDER

NAMES = list(cases_script.profiles())
# Różne systemy różnią się zaokrągleniami, a po zagęszczaniu wygrać może inny, prawie równy cel.
TOL_REFERENCE = 0.002


@pytest.fixture(scope="module")
def saved() -> dict:
    return cases_script.load_cases()


def test_file_describes_the_same_problem(saved: dict) -> None:
    assert saved["segments"] == list(SEGMENT_ORDER)
    assert saved["max_score"] == 181
    assert list(saved["cases"]) == NAMES


@pytest.mark.parametrize("name", NAMES)
def test_points_and_fixed_grid_match_code(saved: dict, name: str) -> None:
    case, now = saved["cases"][name], cases_script.quick_part(name)
    assert case["shared"] == pytest.approx(now["shared"], rel=1e-9)
    assert case["targets"].keys() == now["targets"].keys()
    for target, value in now["targets"].items():
        assert case["targets"][target] == pytest.approx(value, rel=1e-9)
    assert len(case["points"]) == len(now["points"])
    for old, new in zip(case["points"], now["points"], strict=True):
        assert old["point"] == new["point"]
        assert old["profile"] == pytest.approx(new["profile"], rel=1e-9)
        assert old["probabilities"] == pytest.approx(new["probabilities"], abs=1e-12)
    for key in ("visits", "darts"):
        assert case["grid_8_mm"][key] == pytest.approx(now["grid_8_mm"][key], rel=1e-8)


@pytest.mark.parametrize("name", NAMES)
def test_reference_is_not_worse_than_fixed_grid(saved: dict, name: str) -> None:
    case = saved["cases"][name]
    fixed, reference = np.array(case["grid_8_mm"]["visits"]), np.array(case["reference_visits"])
    assert len(fixed) == len(reference) == 180
    assert np.all(reference <= fixed + TOL_REFERENCE)


@pytest.mark.slow
@pytest.mark.parametrize("name", NAMES)
def test_reference_matches_code(saved: dict, name: str) -> None:
    now = cases_script.reference_visits(name)
    assert saved["cases"][name]["reference_visits"] == pytest.approx(now, abs=TOL_REFERENCE)
