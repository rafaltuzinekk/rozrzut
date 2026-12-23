"""Wersja rzutów do repozytorium: data/raw/ → data/public/rzuty.csv.

Uruchomienie z engine/: uv run python scripts/publish_data.py [pliki] [--out plik]
Bez podanych plików bierze wszystkie data/raw/rzuty-*.csv. Zasady wersji publicznej opisuje
data/README.md. Przy błędzie w danych albo eksporcie bez serii istniejący plik publiczny
zostaje bez zmian.
"""

import argparse
import sys
from collections.abc import Sequence
from dataclasses import replace
from datetime import datetime
from pathlib import Path

from rozrzut.throws import (
    MergeError,
    Series,
    Throw,
    ThrowsFileError,
    format_public,
    load_throws,
    parse_throws,
)

DATA_DIR = Path(__file__).resolve().parents[2] / "data"
RAW_DIR = DATA_DIR / "raw"
PUBLIC_FILE = DATA_DIR / "public" / "rzuty.csv"


def _without_private(series: Series) -> list[Throw]:
    """Rzuty bez session_id i godzin, do porównania wersji surowej z publiczną."""
    out = []
    for t in series.throws:
        day = t.time.date() if isinstance(t.time, datetime) else t.time
        out.append(replace(t, session_id="", time=day))
    return out


def _check_same_throws(original: Sequence[Series], text: str) -> None:
    public = {s.session_id: s for s in parse_throws(text)}
    same = len(public) == len(original) and all(
        _without_private(public[f"s{number}"]) == _without_private(s)
        for number, s in enumerate(original, start=1)
    )
    if not same:
        raise RuntimeError("wersja publiczna różni się od surowej, plik nie został zapisany")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Tworzy publiczną wersję pliku z rzutami.")
    parser.add_argument("files", nargs="*", type=Path, help="eksporty CSV z aplikacji")
    parser.add_argument("--out", type=Path, default=PUBLIC_FILE)
    args = parser.parse_args(argv)

    files = args.files or sorted(RAW_DIR.glob("rzuty-*.csv"))
    if not files:
        print("Brak plików rzuty-*.csv w data/raw/.", file=sys.stderr)
        return 1
    try:
        series = load_throws(files)
        text = format_public(series)
    except (ThrowsFileError, MergeError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    if not series:
        print("W podanych plikach nie ma żadnej serii, plik publiczny bez zmian.", file=sys.stderr)
        return 1
    _check_same_throws(series, text)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(text, encoding="utf-8", newline="\n")
    for number, s in enumerate(series, start=1):
        print(f"s{number}: {s.target}, {len(s.throws)} lotek")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
