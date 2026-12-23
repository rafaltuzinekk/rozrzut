"""Przypadki do sprawdzenia obliczeń TypeScriptu → shared/phone_strategy.json.

Uruchomienie z engine/: uv run python scripts/build_phone_cases.py
Potrzebne po zmianie data/public/rzuty.csv albo metody. To wartości z silnika, a nie niezależna
kontrola modelu: ta jest w shared/control/.

Listy visits i darts zaczynają się od wyniku 2. Profil to [przesunięcie x, y, kowariancja xx, xy,
yy] w mm i mm², a cel ma na początku liczbę lotek n.
"""

import json
import re
import sys
from concurrent.futures import ProcessPoolExecutor

import build_profile_results as profile_results
import numpy as np
from build_profile_results import DATA_FILE, ROOT, data_hash

from rozrzut.aim import MAX_DISTANCE
from rozrzut.board import R_BOARD_EDGE
from rozrzut.diagnostics import VisitBootstrap
from rozrzut.fields import SEGMENT_ORDER, segment_probabilities
from rozrzut.profile import (
    H_DEFAULT_MM,
    K_DEFAULT,
    Profile,
    TargetInput,
    profiles_at,
    shared_profile,
)
from rozrzut.rules import MIN_SCORE
from rozrzut.strategy import GRID_STEPS_MM, aim_grid, best_strategy, named_aims, solve
from rozrzut.throws import read_throws

CASES_FILE = ROOT / "shared" / "phone_strategy.json"
COMMAND = "uv run python scripts/build_phone_cases.py"
# Najwyższy start, od którego „bust” jest możliwy przy wyniku do 170 (SPEC, „Strategia 501”).
MAX_SCORE = 181
PHONE_STEP_MM = 8.0
POINTS = (
    (0.0, 0.0),
    (0.0, 103.0),
    (0.0, 166.0),
    (-31.8, -98.0),
    (-134.3, -97.6),
    (24.0, 153.7),
    (57.5, 0.0),
    (3.0, -7.0),
    (-120.0, 120.0),
    (166.0, 0.0),
    (0.0, -225.5),
    (159.0, 159.0),
    (-222.0, 10.0),
)
NOTE = "Wartości z silnika w Pythonie do sprawdzenia TypeScriptu. Niezależne są w shared/control/."


def profiles() -> dict[str, tuple[Profile, TargetInput]]:
    """Profil wspólny i profile celów każdego przypadku."""
    author = VisitBootstrap(read_throws(DATA_FILE)).full
    return {
        "author": (shared_profile(author), author),
        "9x7_drift": (Profile.from_sd((-6.0, 4.0), (9.0, 7.0), 0.3), {}),
        "40x50": (Profile.from_sd((0.0, 0.0), (40.0, 50.0), 0.0), {}),
        "10x20_drift": (Profile.from_sd((-5.0, 5.0), (10.0, 20.0), 0.5), {}),
    }


def load_cases() -> dict:
    return profile_results.load_results(CASES_FILE, DATA_FILE, COMMAND)


def _numbers(profile: Profile) -> list[float]:
    if profile.cov is None:
        raise ValueError("przypadki do sprawdzenia wymagają rozrzutu w każdym celu")
    return [*profile.shift, *profile.cov]


def profile_part(shared: Profile, targets: TargetInput) -> dict:
    return {
        "shared": _numbers(shared),
        "targets": {target: [n, *_numbers(profile)] for target, (n, profile) in targets.items()},
    }


def saved_profile(case: dict) -> tuple[Profile, TargetInput]:
    """Odwrotność profile_part: profil wspólny i profile celów zapisane w pliku."""

    def profile(numbers: list[float]) -> Profile:
        x, y, *cov = numbers
        return Profile((x, y), tuple(cov))

    targets = {target: (n, profile(numbers)) for target, (n, *numbers) in case["targets"].items()}
    return profile(case["shared"]), targets


def quick_part(shared: Profile, targets: TargetInput) -> dict:
    """Profil w punktach, prawdopodobieństwa i strategia na siatce 8 mm."""
    points = np.array(POINTS)
    shifts, covs = profiles_at(points, shared, targets)
    probabilities = segment_probabilities(points + shifts, covs, max_distance=MAX_DISTANCE)
    aims = np.concatenate([aim_grid(PHONE_STEP_MM), list(named_aims().values())])
    solution = solve(aims, shared, targets, max_score=MAX_SCORE)
    scores = slice(MIN_SCORE, MAX_SCORE + 1)
    return {
        "points": [
            {
                "point": list(point),
                "profile": [*shift.tolist(), *cov[[0, 0, 1], [0, 1, 1]].tolist()],
                "probabilities": row.tolist(),
            }
            for point, shift, cov, row in zip(POINTS, shifts, covs, probabilities, strict=True)
        ],
        "grid_8_mm": {
            "visits": solution.expected_visits[scores].tolist(),
            "darts": solution.expected_darts[scores].tolist(),
        },
    }


def reference_visits(shared: Profile, targets: TargetInput) -> list[float]:
    """Podejścia na siatce zagęszczanej do 1 mm: względem nich liczymy stratę telefonu."""
    solution = best_strategy(shared, targets)
    return solution.expected_visits[MIN_SCORE : MAX_SCORE + 1].tolist()


def _dump(results: dict) -> str:
    text = json.dumps(results, ensure_ascii=False, indent=1)
    # Listy samych liczb w jednym wierszu. Bez zaokrąglania, bo sprawdzamy różnice rzędu 1e-9.
    return re.sub(r"\[\s+([-\d.e,\s]+?)\s+\]", lambda m: f"[{' '.join(m[1].split())}]", text) + "\n"


def build() -> dict:
    inputs = profiles()
    with ProcessPoolExecutor(len(inputs)) as pool:
        references = pool.map(reference_visits, *zip(*inputs.values(), strict=True))
        quick = pool.map(quick_part, *zip(*inputs.values(), strict=True))
        cases = {
            name: {**profile_part(*profile), **part, "reference_visits": reference}
            for (name, profile), part, reference in zip(
                inputs.items(), quick, references, strict=True
            )
        }
    return {
        "note": NOTE,
        "command": COMMAND,
        "data_file": DATA_FILE.name,
        "data_sha256": data_hash(DATA_FILE),
        "k": K_DEFAULT,
        "h_mm": H_DEFAULT_MM,
        "radius_mm": R_BOARD_EDGE,
        "max_score": MAX_SCORE,
        "reference_steps_mm": list(GRID_STEPS_MM),
        "segments": list(SEGMENT_ORDER),
        "cases": cases,
    }


def main() -> int:
    CASES_FILE.write_text(_dump(build()), encoding="utf-8", newline="\n")
    print(f"zapisano {CASES_FILE.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
