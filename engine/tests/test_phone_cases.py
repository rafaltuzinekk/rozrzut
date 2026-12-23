"""Przypadki do sprawdzenia TypeScriptu pasują do danych publicznych i do kodu."""

import build_phone_cases as cases_script
import numpy as np
import pytest

from rozrzut.fields import SEGMENT_ORDER
from rozrzut.profile import Profile, shared_profile

NAMES = list(cases_script.profiles())
# Różne systemy różnią się zaokrągleniami, a po zagęszczaniu wygrać może inny, prawie równy cel.
TOL_REFERENCE = 0.002
# Dopasowanie celów z pudłami bez pozycji daje na Windowsie i Linuksie profil różny względnie o ok.
# 2,4e-7. Dlatego dopasowany profil porównujemy z tą tolerancją (mm i mm²), a resztę liczymy
# z profilu zapisanego w pliku i porównujemy ostro.
TOL_PROFILE = 1e-3


@pytest.fixture(scope="module")
def saved() -> dict:
    return cases_script.load_cases()


def test_file_describes_the_same_problem(saved: dict) -> None:
    assert saved["segments"] == list(SEGMENT_ORDER)
    assert saved["max_score"] == 181
    assert list(saved["cases"]) == NAMES


@pytest.mark.parametrize("name", NAMES)
def test_profiles_match_data(saved: dict, name: str) -> None:
    case, now = saved["cases"][name], cases_script.profile_part(*cases_script.profiles()[name])
    assert case["shared"] == pytest.approx(now["shared"], abs=TOL_PROFILE)
    assert case["targets"].keys() == now["targets"].keys()
    for target, (n, *numbers) in now["targets"].items():
        saved_n, *saved_numbers = case["targets"][target]
        assert saved_n == n
        assert saved_numbers == pytest.approx(numbers, abs=TOL_PROFILE)


@pytest.mark.parametrize("name", NAMES)
def test_points_and_fixed_grid_match_code(saved: dict, name: str) -> None:
    case = saved["cases"][name]
    now = cases_script.quick_part(*cases_script.saved_profile(case))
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
    case = saved["cases"][name]
    now = cases_script.reference_visits(*cases_script.saved_profile(case))
    assert case["reference_visits"] == pytest.approx(now, abs=TOL_REFERENCE)


def test_rounding_in_fitted_profile_does_not_matter(
    saved: dict, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Tyle różni się dopasowanie celów z pudłami bez pozycji między Windowsem a Linuksem.
    fitted = cases_script.profiles()
    _, targets = fitted["author"]
    for target in ("D20", "D16"):
        n, profile = targets[target]
        shift, cov = (
            tuple(v * (1 + 2.4e-7) for v in part) for part in (profile.shift, profile.cov)
        )
        targets[target] = (n, Profile(shift, cov))
    fitted["author"] = (shared_profile(targets), targets)
    monkeypatch.setattr(cases_script, "profiles", lambda: fitted)
    test_profiles_match_data(saved, "author")
    test_points_and_fixed_grid_match_code(saved, "author")
