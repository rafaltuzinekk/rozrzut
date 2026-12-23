"""Cele i punkty ekranu startowego aplikacji → shared/start.json.

Uruchomienie z engine/: uv run python scripts/build_start_table.py [--workers N]
Potrzebne po zmianie data/public/rzuty.csv albo metody.

slider: [rozrzut, cel x, cel y, punkty w najlepszym celu, punkty w środku T20] w mm i punktach
z 3 lotek. Rozrzut jest równy w obu osiach i bez przesunięcia. example to profil autora:
[przesunięcie x, y, kowariancja xx, xy, yy], a cel i punkty liczymy z profili wszystkich celów.
"""

import argparse
import sys
from concurrent.futures import ProcessPoolExecutor

import build_phone_cases as phone_cases
from build_profile_results import DATA_FILE, ROOT, data_hash

from rozrzut.aim import aim_map, expected_points
from rozrzut.board import target_center
from rozrzut.profile import Profile, TargetInput
from rozrzut.throws import read_throws

START_FILE = ROOT / "shared" / "start.json"
COMMAND = "uv run python scripts/build_start_table.py"
SLIDER_SDS_MM = range(5, 61)
NOTE = "Cele i punkty ekranu startowego, policzone w silniku. Kolumny opisuje skrypt."


def aim_part(shared: Profile, targets: TargetInput) -> tuple[list[float], float, float]:
    """Najlepszy cel oraz punkty z 3 lotek w nim i w środku T20."""
    best = aim_map(shared, targets).best
    t20 = expected_points([target_center("T20")], shared, targets)[0]
    return list(best.point), round(3 * best.expected, 3), round(3 * float(t20), 3)


def slider_row(sd: int) -> list[float]:
    aim, best, t20 = aim_part(Profile.from_sd((0.0, 0.0), (sd, sd), 0.0), {})
    return [sd, *aim, best, t20]


def example_part() -> dict:
    shared, targets = phone_cases.profiles()["author"]
    aim, best, t20 = aim_part(shared, targets)
    return {
        "throws": sum(len(series.throws) for series in read_throws(DATA_FILE)),
        "aim": aim,
        "best": best,
        "t20": t20,
        "profile": [round(value, 6) for value in (*shared.shift, *shared.cov)],
    }


def build(workers: int) -> dict:
    with ProcessPoolExecutor(workers) as pool:
        example = pool.submit(example_part)
        slider = list(pool.map(slider_row, SLIDER_SDS_MM))
        return {
            "note": NOTE,
            "command": COMMAND,
            "data_file": DATA_FILE.name,
            "data_sha256": data_hash(DATA_FILE),
            "slider": slider,
            "example": example.result(),
        }


def main() -> int:
    parser = argparse.ArgumentParser(description="Cele i punkty ekranu startowego.")
    parser.add_argument("--workers", type=int, default=4)
    text = phone_cases.dump(build(parser.parse_args().workers))
    START_FILE.write_text(text, encoding="utf-8", newline="\n")
    print(f"zapisano {START_FILE.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
