"""Szansa na lega, droga i plan B do sprawdzenia TypeScriptu → shared/phone_leg.json.

Uruchomienie z engine/: uv run python scripts/build_phone_leg.py
Potrzebne po zmianie data/public/rzuty.csv albo metody, po build_phone_cases.py
i build_phone_profile.py: stąd są profile graczy i cele powyżej 170. To wartości z silnika, a nie
niezależna kontrola modelu: ta jest w shared/control/.

author to profil ostrożny autora z phone_profile.json, a 9x7_drift to przypadek
z phone_strategy.json. Strategie są na siatce 8 mm z 81 środkami pól, takiej samej w obu językach.
reference to ci sami gracze (autor z autorem) na siatce zagęszczanej do 1 mm.
"""

import sys
from concurrent.futures import ProcessPoolExecutor

import build_phone_cases as phone_cases
import build_phone_profile as phone_profile
import build_profile_results as profile_results
import numpy as np
from build_profile_results import DATA_FILE, ROOT, data_hash

from rozrzut.leg import Point
from rozrzut.leg_chance import LegPlayer, State, finish_chance, leg_chance, leg_player
from rozrzut.profile import Profile, TargetInput
from rozrzut.route import TOP_FINISH, find_route
from rozrzut.strategy import Solution, aim_grid, best_strategy, named_aims, solve, switch_at

CASES_FILE = ROOT / "shared" / "phone_leg.json"
COMMAND = "uv run python scripts/build_phone_leg.py"
NOTE = "Wartości z silnika w Pythonie do sprawdzenia TypeScriptu. Niezależne są w shared/control/."
PLAYERS = ("author", "9x7_drift")
PAIRS = (("author", "author"), ("author", "9x7_drift"), ("9x7_drift", "author"))
VISIT_SCORES = (2, 3, 16, 40, 81, 121, 170, *range(171, 183), 240, 301, 501)
STATES: tuple[State, ...] = (
    *((score, score, 3) for score in (501, 240, 182, 181, 175, 171, 170, 121, 81, 48, 40, 32)),
    *((score, score, 3) for score in (16, 5, 3, 2)),
    *(
        (501, 441, 2),
        (501, 381, 1),
        (240, 180, 2),
        (240, 120, 1),
        (182, 122, 2),
        (182, 62, 1),
        (181, 171, 2),
    ),
    *((181, 121, 2), (181, 61, 1), (170, 110, 2), (170, 50, 1), (113, 3, 1), (93, 3, 1)),
    *((60, 40, 2), (48, 32, 2), (48, 8, 1), (32, 16, 1), (16, 3, 1), (4, 2, 1)),
)
RIVAL_SCORES = (501, 170, 40, 2)
REFERENCE_SCORES = (501, 170, 121, 81, 48, 32, 2)


def players() -> dict[str, tuple[Profile, TargetInput, Point]]:
    """Profil do wyboru celu, profile celów i cel powyżej 170."""
    saved = phone_profile.load_cases()
    author = saved["author"]
    targets = {
        name: [target["n"], *target["profile"]]
        for name, target in author["targets"].items()
        if target["profile"]
    }
    drift = phone_cases.load_cases()["cases"]["9x7_drift"]
    return {
        "author": (
            *phone_cases.saved_profile({"shared": author["cautious"], "targets": targets}),
            tuple(author["best"]["point"]),
        ),
        "9x7_drift": (
            *phone_cases.saved_profile(drift),
            tuple(saved["maps"]["9x7_drift"]["best"]["point"]),
        ),
    }


def _player(solution: Solution, shared: Profile, targets: TargetInput, above: Point) -> LegPlayer:
    return leg_player(switch_at(TOP_FINISH, lambda *_: above, solution.aim), shared, targets)


def grid_player(shared: Profile, targets: TargetInput, above: Point) -> LegPlayer:
    """Gracz z najlepszą strategią na siatce 8 mm."""
    aims = np.concatenate([aim_grid(phone_cases.PHONE_STEP_MM), list(named_aims().values())])
    return _player(solve(aims, shared, targets), shared, targets, above)


def reference_player(shared: Profile, targets: TargetInput, above: Point) -> LegPlayer:
    """Gracz z najlepszą strategią na siatce zagęszczanej do 1 mm."""
    return _player(best_strategy(shared, targets), shared, targets, above)


def visits_part(player: LegPlayer) -> dict[str, list[float]]:
    return {str(score): player.visit_chances(score).tolist() for score in VISIT_SCORES}


def state_part(player: LegPlayer, rival: LegPlayer, state: State, rival_score: int) -> dict:
    route = find_route(player, state)
    return {
        "state": list(state),
        "rival_score": rival_score,
        "chance": leg_chance(player, state, rival, rival_score),
        "finish": finish_chance(player, state),
        "route": [aim.name for aim in route.aims],
        "points": [list(aim.point) for aim in route.aims],
        "leaves": route.leaves,
        "ends_in_bust": route.ends_in_bust,
        "plan_b": [[option.points, option.next.name] for option in route.plan_b],
    }


def grid_part(prepared: dict[str, LegPlayer]) -> dict:
    return {
        "visits": {name: visits_part(player) for name, player in prepared.items()},
        "pairs": [
            {
                "players": [name, rival],
                "states": [
                    state_part(
                        prepared[name], prepared[rival], state, RIVAL_SCORES[i % len(RIVAL_SCORES)]
                    )
                    for i, state in enumerate(STATES)
                ],
            }
            for name, rival in PAIRS
        ],
    }


def reference_part(player: LegPlayer) -> list[dict]:
    """Szansa i zejście autora na początku podejścia, gdy rywal ma ten sam profil."""
    return [
        {
            "score": score,
            "rival_score": rival_score,
            "chance": leg_chance(player, (score, score, 3), player, rival_score),
            "finish": finish_chance(player, (score, score, 3)),
        }
        for score in REFERENCE_SCORES
        for rival_score in RIVAL_SCORES
    ]


def load_cases() -> dict:
    return profile_results.load_results(CASES_FILE, DATA_FILE, COMMAND)


def build() -> dict:
    inputs = players()
    with ProcessPoolExecutor(3) as pool:
        reference = pool.submit(reference_player, *inputs["author"])
        grid = {name: pool.submit(grid_player, *inputs[name]) for name in PLAYERS}
        prepared = {name: player.result() for name, player in grid.items()}
        return {
            "note": NOTE,
            "command": COMMAND,
            "data_file": DATA_FILE.name,
            "data_sha256": data_hash(DATA_FILE),
            **grid_part(prepared),
            "reference": reference_part(reference.result()),
        }


def main() -> int:
    CASES_FILE.write_text(phone_cases.dump(build()), encoding="utf-8", newline="\n")
    print(f"zapisano {CASES_FILE.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
