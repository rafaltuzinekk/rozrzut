"""Profil i mapa do sprawdzenia TypeScriptu pasują do danych publicznych i do kodu."""

import build_phone_profile as cases_script
import numpy as np
import pytest

SERIES = cases_script.series_cases()
MAPS = list(cases_script.saved_profiles())
# Dopasowanie celów z pudłami różni się między systemami względnie o ok. 2,4e-7, a wariancja
# z usuwania podejść to różnice takich dopasowań. Stąd tolerancja w mm i mm², a przy bardzo
# szerokich przedziałach (skala log) względna. Na Linuksie koniec jednego z nich różni się od
# zapisanego o 2,7e-5 („ciasna grupa i jedno pudło”), a wszystkie inne liczby najwyżej o 1,1e-6.
TOL = 1e-3
TOL_RELATIVE = 2e-4


@pytest.fixture(scope="module")
def saved() -> dict:
    return cases_script.load_cases()


def assert_close(saved: object, now: object, where: str = "") -> None:
    if isinstance(now, dict):
        assert isinstance(saved, dict) and saved.keys() == now.keys(), where
        for key, value in now.items():
            assert_close(saved[key], value, f"{where}/{key}")
    elif isinstance(now, (list, tuple)):
        assert isinstance(saved, list) and len(saved) == len(now), where
        for a, b in zip(saved, now, strict=True):
            assert_close(a, b, where)
    elif isinstance(now, float):
        assert saved == pytest.approx(now, abs=TOL, rel=TOL_RELATIVE), where
    else:
        assert saved == now, where


def test_file_has_all_cases(saved: dict) -> None:
    assert [case["name"] for case in saved["series"]] == list(SERIES)
    assert list(saved["maps"]) == MAPS
    assert saved["map_points"] == cases_script.map_points().tolist()


def test_author_profile_matches_data(saved: dict) -> None:
    assert_close(saved["author"], cases_script.author_part())


@pytest.mark.parametrize("index", range(len(SERIES)), ids=list(SERIES))
def test_series_match_code(saved: dict, index: int) -> None:
    case, darts = saved["series"][index], list(SERIES.values())[index]
    assert_close(case["darts"], darts)
    series = [cases_script.make_series(target, thrown) for target, thrown in darts.items()]
    assert_close(case["expected"], cases_script.estimate_part(series))
    assert_close(case["circles"], cases_script.circles_part(series))


@pytest.mark.parametrize("name", MAPS)
def test_maps_match_code(saved: dict, name: str) -> None:
    case, now = saved["maps"][name], cases_script.map_part(*cases_script.saved_profiles()[name])
    assert case["expected"] == pytest.approx(now["expected"], abs=1e-9)
    for score, values in now["visits"].items():
        assert case["visits"][score] == pytest.approx(values, rel=1e-8)


# Mapa Pythona przy wąskim rozrzucie trwa kilkanaście sekund, więc te przypadki liczy CI.
@pytest.mark.parametrize(
    "name",
    [
        name if name in ("author", "40x50") else pytest.param(name, marks=pytest.mark.slow)
        for name in MAPS
    ],
)
def test_best_aims_match_code(saved: dict, name: str) -> None:
    best = cases_script.best_part(*cases_script.saved_profiles()[name])
    assert saved["maps"][name]["best"]["point"] == best["point"]
    assert saved["maps"][name]["best"]["expected"] == pytest.approx(best["expected"], abs=1e-9)


def test_series_cover_missing_intervals_and_profiles(saved: dict) -> None:
    expected = {case["name"]: case["expected"] for case in saved["series"]}
    assert expected["same odbite"] is None
    assert expected["piętnaście celów po jednej lotce"] is None
    five = expected["pięć celów po jednym podejściu"]
    assert five["shared_ci"] is None and len(five["shared"]) == 5
    circles = {case["name"]: list(case["circles"].values()) for case in saved["series"]}
    assert circles["same odbite"] == [None]
    assert [len(circle) for circle in circles["pięć celów po jednym podejściu"]] == [1] * 5
    assert len(saved["author"]["circles"]) == 5
    assert np.isfinite(expected["ciasna grupa i jedno pudło"]["shared"]).all()
