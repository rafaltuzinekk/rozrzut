"""Najlepsza strategia 501 i prosta zasada na data/public/rzuty.csv → strategy_results.json.

Uruchomienie z engine/: uv run python scripts/build_strategy_results.py [--workers N]
Potrzebne po zmianie danych albo metody. Z --full-grid zamiast tego liczy strategię na pełnej
siatce 1 mm i tylko wypisuje wynik: to kontrola lokalnego zagęszczania, ok. 1 GB pamięci.

Oczekiwane podejścia są dokładne, bez losowania. Przedziały zysku pokazują niepewność profilu:
wszystkie strategie są ustalone na pełnych danych i oceniane na profilach z bootstrapu po
podejściach. Szukanie strategii od nowa w każdym losowaniu zawyżałoby zysk.
"""

import argparse
import io
import os
import sys
import time
from collections.abc import Mapping, Sequence
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import build_profile_results as profile_results
import numpy as np
from build_profile_results import DATA_FILE, ROOT, data_hash
from numpy.typing import NDArray

from rozrzut.board import target_center
from rozrzut.diagnostics import VisitBootstrap
from rozrzut.leg import Point, Strategy
from rozrzut.profile import H_DEFAULT_MM, K_DEFAULT, SEED, TargetInput, shared_profile
from rozrzut.strategy import (
    GRID_STEPS_MM,
    Solution,
    StrategyTable,
    aim_grid,
    best_strategy,
    drift_corrected,
    evaluate,
    named_aims,
    simple_strategy,
    solve,
    switch_at,
    tabulate,
)
from rozrzut.throws import read_throws

RESULTS_FILE = ROOT / "engine" / "notebooks" / "strategy_results.json"
COMMAND = "uv run python scripts/build_strategy_results.py"

N_BOOT = 200
BOOT_CHUNK = 5
STARTS = (501, 170, 48)
THRESHOLD = 170
# Kontrola: rzadka siatka na całej tarczy.
CONTROL_STEPS_MM = GRID_STEPS_MM[:1]

SIMPLE = "simple"
T20, T19 = "t20_above_170", "t19_above_170"
DESCRIPTIONS = {
    SIMPLE: "prosta zasada, środki pól",
    "simple_corrected": "prosta zasada z wyrównanym znoszeniem",
    "best_above_170": "powyżej 170 najlepsza, od 170 w dół prosta zasada",
    T20: "powyżej 170 środek T20, od 170 w dół najlepsza",
    T19: "powyżej 170 środek T19, od 170 w dół najlepsza",
    "best": "najlepsza strategia",
}
NOTE = (
    "Porównanie zakłada, że profil jest poprawny. Przedział obejmuje tylko niepewność profilu "
    "z tych rzutów, a nie błąd modelu. Nowe rzuty z 23 grudnia 2026, których tu nie ma, sugerują, "
    "że model zaniża wynik w T20 (50,2 pkt z 3 lotek wobec przewidywanych 42), więc przewaga T19 "
    "nad T20 jest niepewna."
)


def load_results(results_file: Path = RESULTS_FILE, data_file: Path = DATA_FILE) -> dict:
    return profile_results.load_results(results_file, data_file, COMMAND)


def _always(target: str) -> Strategy:
    center: Point = target_center(target)
    return lambda visit_start, remaining, darts_in_hand: center


def strategies(best: Solution, targets: TargetInput) -> dict[str, StrategyTable]:
    """Sześć porównywanych strategii; próg 170 dotyczy obecnego wyniku."""
    simple = tabulate(simple_strategy)
    corrected = drift_corrected(simple.points, shared_profile(targets), targets)
    mixed = {
        "best_above_170": switch_at(THRESHOLD, best.aim, simple_strategy),
        T20: switch_at(THRESHOLD, _always("T20"), best.aim),
        T19: switch_at(THRESHOLD, _always("T19"), best.aim),
    }
    tables = {
        SIMPLE: simple,
        "simple_corrected": StrategyTable(corrected, simple.index),
        **{name: tabulate(strategy) for name, strategy in mixed.items()},
        "best": best.table,
    }
    return {name: tables[name] for name in DESCRIPTIONS}


def _expected(
    tables: Mapping[str, StrategyTable], targets: TargetInput
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Podejścia i lotki [strategia, wynik ze STARTS]."""
    shared = shared_profile(targets)
    results = [evaluate(table, shared, targets) for table in tables.values()]
    starts = list(STARTS)
    return np.array([r.visits[starts] for r in results]), np.array(
        [r.darts[starts] for r in results]
    )


def _by_start(values: NDArray) -> dict[str, float]:
    return {str(start): float(v) for start, v in zip(STARTS, values, strict=True)}


def boot_part(
    bootstrap: VisitBootstrap, tables: Mapping[str, StrategyTable], draws: Sequence[int]
) -> list[NDArray[np.float64]]:
    """Podejścia w losowaniach o podanych numerach; ziarno zależy tylko od numeru losowania."""
    return [
        _expected(tables, bootstrap.draw(np.random.default_rng([SEED, draw])))[0] for draw in draws
    ]


def control_visits(targets: TargetInput) -> dict[str, dict[str, float]]:
    """To samo porównanie na siatce co 4 mm, bez zagęszczania."""
    best = best_strategy(shared_profile(targets), targets, steps=CONTROL_STEPS_MM)
    tables = strategies(best, targets)
    visits, _ = _expected(tables, targets)
    return {name: _by_start(row) for name, row in zip(tables, visits, strict=True)}


def comparison(
    tables: Mapping[str, StrategyTable],
    bootstrap: VisitBootstrap,
    samples: Sequence[NDArray[np.float64]],
) -> dict:
    """Podejścia, lotki i zysk wobec prostej zasady z przedziałem 95%."""
    visits, darts = _expected(tables, bootstrap.full)
    drawn = np.array(samples)
    names = list(tables)

    def gain(name: str, other: str) -> dict[str, dict]:
        i, j = names.index(name), names.index(other)
        out = {}
        for column, start in enumerate(STARTS):
            value = float(visits[j, column] - visits[i, column])
            low, high = bootstrap.interval(value, drawn[:, j, column] - drawn[:, i, column])
            out[str(start)] = {"visits": value, "ci": [low, high]}
        return out

    rows = {}
    for i, name in enumerate(names):
        rows[name] = {
            "description": DESCRIPTIONS[name],
            "expected_visits": _by_start(visits[i]),
            "expected_darts": _by_start(darts[i]),
        }
        if name != SIMPLE:
            rows[name]["gain_over_simple"] = gain(name, SIMPLE)
    return {"strategies": rows, "t19_gain_over_t20_above_170": gain(T19, T20)["501"]}


def build(data_file: Path, workers: int, n_boot: int = N_BOOT) -> dict:
    bootstrap = VisitBootstrap(read_throws(data_file))
    targets = bootstrap.full
    start = time.perf_counter()
    best = best_strategy(shared_profile(targets), targets)
    print(f"najlepsza strategia dla całego 501: {time.perf_counter() - start:.1f} s", flush=True)
    tables = strategies(best, targets)
    draws = range(n_boot)
    with ProcessPoolExecutor(workers) as pool:
        control = pool.submit(control_visits, targets)
        parts = [
            pool.submit(boot_part, bootstrap, tables, draws[i : i + BOOT_CHUNK])
            for i in range(0, n_boot, BOOT_CHUNK)
        ]
        samples = []
        for done, part in enumerate(parts, start=1):
            samples += part.result()
            if done % 10 == 0:
                elapsed = time.perf_counter() - start
                print(f"{elapsed:4.0f} s  losowania: {len(samples)}/{n_boot}", flush=True)
        return {
            "note": NOTE,
            "data_file": data_file.name,
            "data_sha256": data_hash(data_file),
            "settings": {
                "seed": SEED,
                "n_boot": n_boot,
                "k": K_DEFAULT,
                "h_mm": H_DEFAULT_MM,
                "grid_steps_mm": list(GRID_STEPS_MM),
            },
            **comparison(tables, bootstrap, samples),
            "control_grid_4_mm": control.result(),
        }


def full_grid(data_file: Path) -> None:
    targets = VisitBootstrap(read_throws(data_file)).full
    aims = np.concatenate([aim_grid(1.0), list(named_aims().values())])
    start = time.perf_counter()
    solution = solve(aims, shared_profile(targets), targets)
    values = ", ".join(f"od {s}: {solution.expected_visits[s]:.4f}" for s in STARTS)
    print(f"pełna siatka 1 mm, {len(aims)} punktów, {time.perf_counter() - start:.0f} s: {values}")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Porównuje strategie 501 na danych publicznych.")
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) - 2))
    parser.add_argument("--full-grid", action="store_true", help="tylko kontrola na siatce 1 mm")
    args = parser.parse_args(argv)
    # Konsola Windows ma domyślnie stronę kodową bez polskich liter.
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8")
    if args.full_grid:
        full_grid(DATA_FILE)
        return 0
    # Procesy liczą równolegle, więc każdy ma używać jednego wątku algebry liniowej.
    for name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[name] = "1"
    start = time.perf_counter()
    results = build(DATA_FILE, args.workers)
    RESULTS_FILE.write_text(profile_results._dump(results), encoding="utf-8", newline="\n")
    print(f"{RESULTS_FILE.name}: {time.perf_counter() - start:.0f} s, procesy: {args.workers}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
