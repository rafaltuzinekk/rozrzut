"""Cele i punkty ekranu startowego aplikacji → shared/start.json.

Uruchomienie z engine/: uv run python scripts/build_start_table.py [--workers N]
Potrzebne po zmianie metody. Suwak nie zależy od rzutów.

slider: [rozrzut, cel x, cel y, punkty w najlepszym celu, punkty w środku T20] w mm i punktach
z 3 lotek. Rozrzut jest równy w obu osiach i bez przesunięcia.
"""

import argparse
import sys
from concurrent.futures import ProcessPoolExecutor

import build_phone_cases as phone_cases
from build_profile_results import ROOT

from rozrzut.aim import aim_map, expected_points
from rozrzut.board import target_center
from rozrzut.profile import Profile

START_FILE = ROOT / "shared" / "start.json"
COMMAND = "uv run python scripts/build_start_table.py"
SLIDER_SDS_MM = range(5, 61)
NOTE = "Cele i punkty ekranu startowego, policzone w silniku. Kolumny opisuje skrypt."


def slider_row(sd: int) -> list[float]:
    """Najlepszy cel oraz punkty z 3 lotek w nim i w środku T20."""
    profile = Profile.from_sd((0.0, 0.0), (sd, sd), 0.0)
    best = aim_map(profile, {}).best
    t20 = expected_points([target_center("T20")], profile, {})[0]
    return [sd, *best.point, round(3 * best.expected, 3), round(3 * float(t20), 3)]


def build(workers: int) -> dict:
    with ProcessPoolExecutor(workers) as pool:
        slider = list(pool.map(slider_row, SLIDER_SDS_MM))
    return {"note": NOTE, "command": COMMAND, "slider": slider}


def main() -> int:
    parser = argparse.ArgumentParser(description="Cele i punkty ekranu startowego.")
    parser.add_argument("--workers", type=int, default=4)
    text = phone_cases.dump(build(parser.parse_args().workers))
    START_FILE.write_text(text, encoding="utf-8", newline="\n")
    print(f"zapisano {START_FILE.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
