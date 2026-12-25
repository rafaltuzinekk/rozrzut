"""Profil i mapa celowania do sprawdzenia obliczeń TypeScriptu → shared/phone_profile.json.

Uruchomienie z engine/: uv run python scripts/build_phone_profile.py
Potrzebne po zmianie data/public/rzuty.csv albo metody. To wartości z silnika, a nie niezależna
kontrola modelu: ta jest w shared/control/.

Profil to [przesunięcie x, y, kowariancja xx, xy, yy] w mm i mm², a przedział [dół, góra] kolejno
dla: przesunięcie x i y, rozrzut x i y, korelacja. Krąg serii to [średnica] albo [średnica, dół,
góra] w mm, null, gdy serii brakuje rozrzutu. Lotka to [x, y], "X" (odbita) albo "0" (pudło
bez pozycji), a kolejne trójki to podejścia. Mapy używają profili z shared/phone_strategy.json.
"""

import sys
from collections.abc import Sequence
from concurrent.futures import ProcessPoolExecutor
from datetime import date

import build_phone_cases as phone_cases
import build_profile_results as profile_results
import numpy as np
from build_profile_results import DATA_FILE, ROOT, data_hash
from scipy.special import stdtrit

from rozrzut.aim import aim_map, expected_points
from rozrzut.board import segment_at, target_center
from rozrzut.profile import (
    Circle,
    PlayerProfile,
    Profile,
    ProfileCI,
    ProfileError,
    estimate_profile,
    series_circle,
    series_circles,
)
from rozrzut.strategy import aim_grid, first_dart_visits, named_aims, solve
from rozrzut.throws import Series, Throw, read_throws

CASES_FILE = ROOT / "shared" / "phone_profile.json"
COMMAND = "uv run python scripts/build_phone_profile.py"
NOTE = "Wartości z silnika w Pythonie do sprawdzenia TypeScriptu. Niezależne są w shared/control/."
T_DOF = (*range(1, 31), 100, 165, 1000)
SEED = 20261225
MAP_RADIUS_MM = 190.0
MAP_POINTS = 60
MAP_SCORES = (2, 3, 20, 32, 40, 50, 60, 61, 81, 100, 121, 170)

type Dart = tuple[float, float] | str
type Darts = dict[str, list[Dart]]


# --- serie ---------------------------------------------------------------------------------


def make_series(target: str, darts: Sequence[Dart]) -> Series:
    tx, ty = target_center(target)
    throws = []
    for i, dart in enumerate(darts):
        x, y = (None, None) if isinstance(dart, str) else dart
        throws.append(
            Throw(
                session_id=target,
                target=target,
                target_x_mm=tx,
                target_y_mm=ty,
                throw_no=i + 1,
                visit=i // 3 + 1,
                dart=i % 3 + 1,
                x_mm=x,
                y_mm=y,
                segment=dart if isinstance(dart, str) else segment_at(*dart),
                time=date(2026, 12, 25),
                line=i + 2,
            )
        )
    return Series(target, target, None, tuple(throws), "przypadek")


def series_cases() -> dict[str, Darts]:
    """Serie z przypadkami brzegowymi ze SPEC. Pozycje z dokładnością do 0,1 mm, jak w aplikacji."""
    rng = np.random.default_rng(SEED)

    def around(target: str, n: int, sd: tuple[float, float] = (22.0, 30.0)) -> list[Dart]:
        points = np.array(target_center(target)) + rng.normal((-4, 3), sd, size=(n, 2))
        return [(round(float(x), 1), round(float(y), 1)) for x, y in points]

    five = ("T20", "T19", "BULL", "D16", "D20")
    singles = ("BULL", *(f"T{n}" for n in range(1, 15)))
    t19, d20 = around("T19", 2), around("D20", 4)
    return {
        "dwa cele z pudłami i odbitymi": {
            "D20": [*around("D20", 11), "0", "X", *around("D20", 8), "0", "0", *around("D20", 7)],
            "D16": [*around("D16", 5), "0", *around("D16", 12)],
            "T20": [*around("T20", 13), "X"],
        },
        "ciasna grupa i jedno pudło": {"BULL": [*around("BULL", 20, (6.0, 5.0)), "0"]},
        "wynik na ograniczeniu": {
            "D20": [*around("D20", 3, (30.0, 30.0)), "0", "0", "0", "0", "0", "0", "0", "0", "0"]
        },
        "same pudła w jednym celu": {"D3": ["0", "0", "0"], "T20": around("T20", 9)},
        "za mało pozycji przy pudle": {"D3": [*around("D3", 2), "0"], "T20": around("T20", 9)},
        "bez jednego podejścia nie ma rozrzutu": {
            "T20": around("T20", 9),
            "T19": [t19[0], "X", "X", t19[1], "X", "X"],
        },
        "bez jednego podejścia nie ma profilu": {"D20": [*d20[:2], "0", *d20[2:], "0"]},
        "cel z jedną lotką i cel z dwiema": {
            "BULL": around("BULL", 1),
            "T19": around("T19", 2),
            "T20": around("T20", 12),
        },
        "pięć celów po jednym podejściu": {target: around(target, 3) for target in five},
        "wszystkie lotki w jednym punkcie": {"T20": [(3.1, 101.4)] * 6},
        "zerowy rozrzut w poziomie": {"T20": [(3.1, float(y)) for _, y in around("T20", 9)]},
        "same odbite": {"T20": ["X", "X", "X"]},
        "jedna lotka": {"T20": around("T20", 1)},
        "piętnaście celów po jednej lotce": {target: around(target, 1) for target in singles},
        # Pudła przy lotkach prawie w jednej linii: wiarygodność ma prawie płaski kierunek.
        "prawie w jednej linii i pudło, obok dobry cel": {
            "BULL": [(4.5, 0.7), (2.3, -0.2), (-10.5, -0.7), "0"],
            "T20": around("T20", 9),
        },
        "prawie w pionie i cztery pudła": {
            "BULL": [(2.3, 21.4), (0.5, -8.5), (0.5, -30.9), (-2.8, -4.5), "0", "0", "0", "0"]
        },
        "dokładnie w pionie i dziewięć pudeł": {
            "D11": [*((3.1, y) for y in (32.7, -8.0, 32.9, -9.6, 27.5)), *["0"] * 9]
        },
    }


def _numbers(profile: Profile | None) -> list[float] | None:
    return None if profile is None else [*profile.shift, *(profile.cov or ())]


def _interval(ci: ProfileCI | None) -> list[list[float]] | None:
    if ci is None:
        return None
    return [[i.low, i.high] for i in (ci.shift_x, ci.shift_y, ci.sd_x, ci.sd_y, ci.corr)]


def profile_dict(result: PlayerProfile) -> dict:
    return {
        "targets": {
            target: {
                "n": tp.n,
                "positioned": tp.n_positioned,
                "censored": tp.n_censored,
                "bounced": tp.n_bounced,
                "visits": tp.n_visits,
                "profile": _numbers(tp.profile),
                "ci": _interval(tp.ci),
            }
            for target, tp in result.targets.items()
        },
        "shared": _numbers(result.shared),
        "shared_ci": _interval(result.shared_ci),
        "cautious": _numbers(result.cautious()),
    }


def circle_numbers(circle: Circle | None) -> list[float] | None:
    if circle is None:
        return None
    return [circle.value, *((circle.ci.low, circle.ci.high) if circle.ci else ())]


def circles_part(series: Sequence[Series]) -> dict[str, list[float] | None]:
    """Krąg każdej serii, także krótszej niż próg z aplikacji."""
    return {s.session_id: circle_numbers(series_circle(s)) for s in series}


def estimate_part(series: Sequence[Series]) -> dict | None:
    """Wynik silnika albo None, gdy z tych lotek profilu nie da się policzyć."""
    try:
        return profile_dict(estimate_profile(series, intervals="jackknife"))
    except ProfileError:
        return None


# --- mapy ----------------------------------------------------------------------------------


def map_points() -> np.ndarray:
    points = np.random.default_rng(SEED).uniform(-MAP_RADIUS_MM, MAP_RADIUS_MM, (200, 2)).round(2)
    return points[np.hypot(points[:, 0], points[:, 1]) <= MAP_RADIUS_MM][:MAP_POINTS]


def best_part(shared: Profile, targets: dict) -> dict:
    """Najlepszy cel oczekiwanych punktów: punkt i punkty z jednej lotki."""
    best = aim_map(shared, targets).best
    return {"point": list(best.point), "expected": best.expected}


def map_part(shared: Profile, targets: dict) -> dict:
    """Punkty z jednej lotki i podejścia do zera w points, przy celach z siatki 8 mm."""
    points = map_points()
    aims = np.concatenate([aim_grid(phone_cases.PHONE_STEP_MM), list(named_aims().values())])
    solution = solve(aims, shared, targets, max_score=phone_cases.MAX_SCORE)
    return {
        "expected": expected_points(points, shared, targets).tolist(),
        "visits": {
            str(score): first_dart_visits(solution, score, points, shared, targets).tolist()
            for score in MAP_SCORES
        },
    }


def saved_profiles() -> dict[str, tuple[Profile, dict]]:
    cases = phone_cases.load_cases()["cases"]
    return {name: phone_cases.saved_profile(case) for name, case in cases.items()}


def author_part() -> dict:
    series = read_throws(DATA_FILE)
    result = estimate_profile(series, intervals="jackknife")
    return {
        **profile_dict(result),
        "circles": {name: circle_numbers(c) for name, c in series_circles(series).items()},
        "best": best_part(result.cautious(), result.inputs()),
    }


def build() -> dict:
    inputs = saved_profiles()
    cases = series_cases()
    series = [[make_series(t, d) for t, d in case.items()] for case in cases.values()]
    with ProcessPoolExecutor(5) as pool:
        author = pool.submit(author_part)
        columns = list(zip(*inputs.values(), strict=True))
        best, maps = pool.map(best_part, *columns), pool.map(map_part, *columns)
        expected, circles = pool.map(estimate_part, series), pool.map(circles_part, series)
        return {
            "note": NOTE,
            "command": COMMAND,
            "data_file": DATA_FILE.name,
            "data_sha256": data_hash(DATA_FILE),
            "t_975": {str(dof): float(stdtrit(dof, 0.975)) for dof in T_DOF},
            "author": author.result(),
            "series": [
                {"name": name, "darts": darts, "expected": result, "circles": own}
                for (name, darts), result, own in zip(cases.items(), expected, circles, strict=True)
            ],
            "map_points": map_points().tolist(),
            "maps": {
                name: {"best": one, **part}
                for name, one, part in zip(inputs, best, maps, strict=True)
            },
        }


def load_cases() -> dict:
    return profile_results.load_results(CASES_FILE, DATA_FILE, COMMAND)


def main() -> int:
    CASES_FILE.write_text(phone_cases.dump(build()), encoding="utf-8", newline="\n")
    print(f"zapisano {CASES_FILE.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
