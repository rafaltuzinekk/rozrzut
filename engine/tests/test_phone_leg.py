"""Szansa na lega, droga i plan B do sprawdzenia TypeScriptu pasują do kodu."""

from functools import cache

import build_phone_leg as cases_script
import pytest

from rozrzut.leg_chance import LegPlayer

# Różne systemy różnią się zaokrągleniami, a po zagęszczaniu wygrać może inny, prawie równy cel.
TOL_REFERENCE = 1e-4


@cache
def prepared() -> dict[str, LegPlayer]:
    inputs = cases_script.players()
    return {name: cases_script.grid_player(*inputs[name]) for name in cases_script.PLAYERS}


@pytest.fixture(scope="module")
def saved() -> dict:
    return cases_script.load_cases()


def test_grid_matches_code(saved: dict) -> None:
    now = cases_script.grid_part(prepared())
    assert saved["visits"].keys() == now["visits"].keys()
    for name, scores in now["visits"].items():
        assert saved["visits"][name].keys() == scores.keys()
        for score, chances in scores.items():
            assert saved["visits"][name][score] == pytest.approx(chances, abs=1e-9)
    assert [pair["players"] for pair in saved["pairs"]] == [p["players"] for p in now["pairs"]]
    for old, new in zip(saved["pairs"], now["pairs"], strict=True):
        for a, b in zip(old["states"], new["states"], strict=True):
            close = {key: pytest.approx(b[key], abs=1e-9) for key in ("chance", "finish")}
            assert a == {**b, **close}


def test_chosen_aims_match_code(saved: dict) -> None:
    now = cases_script.aims_part(prepared())
    for a, b in zip(saved["aims"], now, strict=True):
        assert a["fields"].keys() == b["fields"].keys()
        for name, chances in b["fields"].items():
            assert a["fields"][name] == pytest.approx(chances, abs=1e-9)
        assert a["own"] == pytest.approx(b["own"], abs=1e-9)
        rest = b.keys() - {"fields", "own"}
        assert {key: a[key] for key in rest} == {key: b[key] for key in rest}


def test_reference_is_close_to_the_grid(saved: dict) -> None:
    now = cases_script.reference_part(prepared()["author"])
    for old, new in zip(saved["reference"], now, strict=True):
        assert (old["score"], old["rival_score"]) == (new["score"], new["rival_score"])
        for key in ("chance", "finish"):
            assert old[key] == pytest.approx(new[key], abs=0.005)


@pytest.mark.slow
def test_reference_matches_code(saved: dict) -> None:
    player = cases_script.reference_player(*cases_script.players()["author"])
    for old, new in zip(saved["reference"], cases_script.reference_part(player), strict=True):
        for key in ("chance", "finish"):
            assert old[key] == pytest.approx(new[key], abs=TOL_REFERENCE)
