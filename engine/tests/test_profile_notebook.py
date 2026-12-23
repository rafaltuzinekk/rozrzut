"""Zapisany notatnik z profilem i jego wyniki pasują do danych publicznych i do kodu.

Obok test_strategy_results.py to jedyne testy, które czytają data/public/. Liczby porównujemy
z tolerancją, bo wyniki powstają na innym systemie niż kontrole w CI.
"""

import copy
import json
import math
import re

import build_profile_results as results_script
import build_strategy_results as strategy_script
import pytest

from rozrzut.throws import read_throws

NOTEBOOK = results_script.RESULTS_FILE.with_name("my_profile.ipynb")
# Ścieżka bezwzględna z czyjegoś komputera: C:\, C:/, /Users/, /home/, AppData, file://.
LOCAL_PATH = re.compile(r"(?<![A-Za-z])[A-Za-z]:[\\/](?!/)|/Users/|/home/|AppData|file://", re.I)


def test_results_match_data_and_code() -> None:
    results = results_script.load_results()
    series = read_throws(results_script.DATA_FILE)
    assert results_script.differences(results, series) == []


def test_unusual_throws_exist_in_public_data() -> None:
    series = read_throws(results_script.DATA_FILE)
    removed = [*results_script.UNUSUAL, *results_script.FARTHEST]
    names = [["T20", 79], ["BULL", 51], ["BULL", 79], ["D20", 57]]
    assert results_script.removed_names(series, removed) == names


def test_decision_for_normal_model_has_no_loss() -> None:
    series = read_throws(results_script.DATA_FILE)
    decision = results_script._decision_part([s for s in series if s.target == "T20"], math.inf)
    assert decision["nu"] is None
    assert decision["loss"] == pytest.approx(0.0, abs=1e-6)
    assert decision["best"]["point"] == pytest.approx(decision["normal_point"], abs=1.0)


@pytest.mark.slow
def test_changed_result_is_detected_and_rounding_is_not() -> None:
    results = results_script.load_results()
    series = read_throws(results_script.DATA_FILE)
    within = copy.deepcopy(results)
    within["with_misses"]["targets"]["D20"]["sd"][1] += 0.02
    assert results_script.differences(within, series) == []
    changed = copy.deepcopy(results)
    changed["with_misses"]["targets"]["T20"]["sd"][0] += 0.5
    (message,) = results_script.differences(changed, series)
    assert "T20 sd_x" in message


@pytest.mark.parametrize(
    ("text", "found"),
    [
        (r"C:\Users\ktos\plik.py", True),
        ("C:/projekt/plik.py", True),
        ("/home/ktos/plik.py", True),
        ("file:///tmp/x", True),
        ("https://example.com/a", False),
        ("../scripts, my_profile_results.json, Cel: 5/9", False),
    ],
)
def test_local_path_pattern(text: str, found: bool) -> None:
    assert bool(LOCAL_PATH.search(text)) is found


def _texts(node: object, key: str = "") -> list[str]:
    """Wszystkie teksty z JSON razem z kluczami, bez obrazów w base64."""
    if key.startswith("image/"):
        return []
    if isinstance(node, dict):
        return [t for k, v in node.items() for t in (k, *_texts(v, k))]
    if isinstance(node, list):
        # Notatnik dzieli tekst na wiersze; ścieżka może być tylko w całości.
        if all(isinstance(v, str) for v in node):
            return ["".join(node)]
        return [t for v in node for t in _texts(v)]
    return [node] if isinstance(node, str) else []


@pytest.mark.parametrize(
    "path",
    [NOTEBOOK, results_script.RESULTS_FILE, strategy_script.RESULTS_FILE],
    ids=lambda p: p.name,
)
def test_no_local_paths(path) -> None:
    texts = _texts(json.loads(path.read_text(encoding="utf-8")))
    assert [m.group() for t in texts for m in LOCAL_PATH.finditer(t)] == []


def test_notebook_is_executed_in_order_without_errors() -> None:
    notebook = json.loads(NOTEBOOK.read_text(encoding="utf-8"))
    cells = [c for c in notebook["cells"] if c["cell_type"] == "code"]
    assert [c["execution_count"] for c in cells] == list(range(1, len(cells) + 1))
    assert not [o for c in cells for o in c["outputs"] if o["output_type"] == "error"]
