"""Pliki do sprawdzenia TypeScriptu mają aktualne odpowiedzi silnika."""

import json
from pathlib import Path

import build_csv_cases as cases_script


def test_saved_answers_match_code(tmp_path: Path) -> None:
    saved = json.loads(cases_script.CASES_FILE.read_text(encoding="utf-8"))
    assert saved == cases_script.build(tmp_path), f"Uruchom z engine/: {cases_script.COMMAND}"


def test_cases_cover_both_verdicts() -> None:
    saved = json.loads(cases_script.CASES_FILE.read_text(encoding="utf-8"))
    for group, minimum in (("files", 20), ("merges", 5)):
        accepted = sum("series" in case for case in saved[group])
        assert accepted >= minimum
        assert len(saved[group]) - accepted >= minimum
