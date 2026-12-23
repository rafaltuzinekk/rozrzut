"""Zapisane porównanie strategii pasuje do danych publicznych i do kodu.

Obok test_profile_notebook.py to jedyne testy, które czytają data/public/.
"""

from functools import cache

import build_strategy_results as results_script
import numpy as np
import pytest
from test_strategy import losses_above_170

from rozrzut.diagnostics import VisitBootstrap
from rozrzut.profile import shared_profile
from rozrzut.strategy import Solution, best_strategy, evaluate
from rozrzut.throws import read_throws

# Różne systemy różnią się zaokrągleniami, a prawie równe cele mogą zamienić się miejscami.
TOL_VISITS = 0.002


@pytest.fixture(scope="module")
def results() -> dict:
    return results_script.load_results()


@cache
def public_bootstrap() -> VisitBootstrap:
    return VisitBootstrap(read_throws(results_script.DATA_FILE))


def best(**options: object) -> Solution:
    targets = public_bootstrap().full
    return best_strategy(shared_profile(targets), targets, **options)


def assert_same(saved: dict[str, float], visits: np.ndarray) -> None:
    for start, value in saved.items():
        assert visits[int(start)] == pytest.approx(value, abs=TOL_VISITS)


def test_simple_strategies_match_data_and_code(results: dict) -> None:
    targets = public_bootstrap().full
    # Najlepsza strategia jest tu niepotrzebna, więc wystarczy bardzo rzadka siatka.
    tables = results_script.strategies(best(steps=(40.0,)), targets)
    for name in ("simple", "simple_corrected"):
        visits = evaluate(tables[name], shared_profile(targets), targets).visits
        assert_same(results["strategies"][name]["expected_visits"], visits)
        assert_same(results["control_grid_4_mm"][name], visits)


def test_saved_comparison_is_consistent(results: dict) -> None:
    rows = results["strategies"]
    assert list(rows) == list(results_script.DESCRIPTIONS)
    assert results["note"] == results_script.NOTE
    assert results["settings"]["n_boot"] == results_script.N_BOOT
    simple = rows["simple"]["expected_visits"]
    for name, row in rows.items():
        for start, visits in row["expected_visits"].items():
            assert rows["best"]["expected_visits"][start] <= visits + 1e-6
            if name != "simple":
                gain = row["gain_over_simple"][start]
                assert gain["visits"] == pytest.approx(simple[start] - visits, abs=2e-6)
                assert gain["ci"][0] <= gain["visits"] <= gain["ci"][1]


def test_bootstrap_draw_depends_only_on_its_number() -> None:
    bootstrap = public_bootstrap()
    tables = {"simple": results_script.tabulate(results_script.simple_strategy)}
    together = results_script.boot_part(bootstrap, tables, [0, 1])
    alone = results_script.boot_part(bootstrap, tables, [1])
    assert np.array_equal(together[1], alone[0])


@pytest.mark.slow
def test_best_strategies_match_data_and_code(results: dict) -> None:
    targets = public_bootstrap().full
    tables = results_script.strategies(best(), targets)
    for name, table in tables.items():
        visits = evaluate(table, shared_profile(targets), targets).visits
        assert_same(results["strategies"][name]["expected_visits"], visits)


@pytest.mark.slow
def test_coarse_grid_control(results: dict) -> None:
    now = results_script.control_visits(public_bootstrap().full)
    for name, saved in results["control_grid_4_mm"].items():
        assert now[name] == pytest.approx(saved, abs=TOL_VISITS)
    # Wartości policzone niezależnie na tej samej siatce, z dokładnością do 0,01.
    assert now["t20_above_170"]["501"] == pytest.approx(18.89, abs=0.01)
    assert now["t19_above_170"]["501"] == pytest.approx(18.51, abs=0.01)


@pytest.mark.slow
def test_most_points_are_enough_above_170() -> None:
    targets = public_bootstrap().full
    assert losses_above_170(shared_profile(targets), targets, 4.0).max() < 1e-4


@pytest.mark.slow
def test_aims_within_scoring_area() -> None:
    # Niezależny rachunek na siatce 4 mm dał ok. 18,9 podejścia przy celach do 170 mm.
    assert best(radius=170.0).expected_visits[501] < 18.95
