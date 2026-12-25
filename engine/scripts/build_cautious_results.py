"""Ile punktów kosztuje mała liczba lotek i ile oddaje profil ostrożny → cautious_results.json.

Uruchomienie z engine/: uv run python scripts/build_cautious_results.py [--workers N]
Powtarza symulację z docs/SPEC.md, punkt „Profil ostrożny”, według zapisanych tam ustawień. Nie
używa danych, więc trzeba ją liczyć od nowa tylko po zmianie metody.

Mapę oczekiwanych punktów liczy splot tarczy z rozkładem trafień przez FFT, bo profil jest taki sam
w każdym punkcie celowania.
"""

import argparse
import io
import json
import math
import os
import sys
import time
from collections.abc import Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import build_profile_results as profile_results
import numpy as np
from build_profile_results import ROOT
from numpy.typing import NDArray
from scipy import fft

from rozrzut.board import (
    R_DOUBLE_BULL,
    R_DOUBLE_INNER,
    R_DOUBLE_OUTER,
    R_SINGLE_BULL,
    R_TREBLE_INNER,
    R_TREBLE_OUTER,
    SECTOR_DEG,
    SECTORS,
)
from rozrzut.profile import CAUTIOUS_WEIGHT, Profile, cautious_profile, target_profile
from rozrzut.strategy import aim_grid

RESULTS_FILE = ROOT / "engine" / "notebooks" / "cautious_results.json"
COMMAND = "uv run python scripts/build_cautious_results.py"

SEED = 1
PLAYERS = 400
THROWS = (15, 30, 99)
SIZE_MM = (8.0, 50.0)  # √(σx · σy), log-jednostajnie
LOG_SHAPE = (0.05, 0.22)  # średnia i odchylenie log(σy / σx)
CORR_SD, CORR_LIMIT = 0.15, 0.6
DRIFT = 0.2  # odchylenie znoszenia w osi jako ułamek wielkości rozrzutu
TYPICAL_SD_MM = 31.0

# Tabela ze SPEC: średnia strata i jej błąd standardowy. Kolejność losowania jest tu inna, więc
# różnica do MAX_ERRORS błędów to przypadek.
SPEC_TABLE = {
    15: {"measured": (1.46, 0.09), "cautious": (0.68, 0.03), "typical": (3.23, 0.19)},
    30: {"measured": (0.69, 0.04), "cautious": (0.47, 0.03), "typical": (2.38, 0.15)},
    99: {"measured": (0.22, 0.01), "cautious": (0.20, 0.01), "typical": (0.45, 0.03)},
}
MAX_ERRORS = 4
NOTE = (
    "Średnia strata punktów z 3 lotek względem najlepszego celu, z prawdziwym profilem gracza. "
    "measured: sam pomiar, cautious: profil ostrożny, typical: mieszanie z rozrzutem 31 mm."
)

# Splot na siatce 1 mm. Okres 768 mm zostawia ponad 400 mm między celem a powtórzeniem tarczy.
_SIZE = 768
# Parzysta liczba próbek na mm: żadna nie wypada na drucie, którego promień to całe milimetry.
_SUBPIXELS = 8
GRID = aim_grid(1.0, R_DOUBLE_OUTER)
_ROWS = tuple(GRID.astype(int).T % _SIZE)


@dataclass(frozen=True, eq=False)
class Player:
    truth: Profile
    offsets: NDArray[np.float64]  # trafienia względem punktu celowania, w kolejności rzutów


def players(count: int = PLAYERS) -> list[Player]:
    rng = np.random.default_rng(SEED)
    out = []
    for _ in range(count):
        size = math.exp(rng.uniform(*np.log(SIZE_MM)))
        shape = math.exp(rng.normal(*LOG_SHAPE))
        corr = min(max(rng.normal(0, CORR_SD), -CORR_LIMIT), CORR_LIMIT)
        x, y = rng.normal(0, DRIFT * size, size=2)
        sd = (size / math.sqrt(shape), size * math.sqrt(shape))
        truth = Profile.from_sd((x, y), sd, corr)
        offsets = rng.multivariate_normal(truth.shift, truth.matrix(), size=max(THROWS))
        out.append(Player(truth, offsets))
    return out


def estimates(offsets: NDArray) -> dict[str, Profile]:
    """Trzy sposoby szacowania profilu z lotek w jeden cel."""
    n = len(offsets)
    measured = target_profile("BULL", offsets)
    assert measured.cov is not None
    xx, xy, yy = measured.cov
    weight, dof = CAUTIOUS_WEIGHT, n - 1
    typical = weight * TYPICAL_SD_MM**2
    x, y = measured.shift
    return {
        "measured": measured,
        "cautious": cautious_profile(measured, n, 1),
        "typical": Profile(
            (x * n / (n + weight), y * n / (n + weight)),
            (
                (dof * xx + typical) / (dof + weight),
                dof * xy / (dof + weight),
                (dof * yy + typical) / (dof + weight),
            ),
        ),
    }


def _scores(x: NDArray, y: NDArray) -> NDArray[np.float64]:
    """Punkty pola w (x, y): to samo co segment_score(segment_at(x, y)), dla tablic."""
    r = np.hypot(x, y)
    sector = np.floor((np.degrees(np.arctan2(x, y)) / SECTOR_DEG + 0.5) % len(SECTORS))
    number = np.array(SECTORS)[sector.astype(int) % len(SECTORS)]
    treble = (r >= R_TREBLE_INNER) & (r <= R_TREBLE_OUTER)
    double = (r >= R_DOUBLE_INNER) & (r <= R_DOUBLE_OUTER)
    return np.select(
        [r <= R_DOUBLE_BULL, r <= R_SINGLE_BULL, r > R_DOUBLE_OUTER, treble, double],
        [50, 25, 0, 3 * number, 2 * number],
        number,
    ).astype(float)


@cache
def _board() -> tuple[NDArray, NDArray, NDArray]:
    """Transformata punktów na tarczy (średnia w każdym mm²) i częstości w rad/mm."""
    half = math.ceil(R_DOUBLE_OUTER) + 1
    inside = np.arange(-half, half + 1)
    parts = (np.arange(_SUBPIXELS) + 0.5) / _SUBPIXELS - 0.5
    fine = (inside[:, None] + parts).ravel()
    # Próbki z |x| = |y| leżą na granicy sektorów (45°), więc bierzemy średnią z obu jej stron.
    x, y = fine[:, None], fine[None, :]
    scores = (_scores(x, y * (1 - 1e-9)) + _scores(x, y * (1 + 1e-9))) / 2
    shape = (inside.size, _SUBPIXELS, inside.size, _SUBPIXELS)
    board = np.zeros((_SIZE, _SIZE))
    board[np.ix_(inside % _SIZE, inside % _SIZE)] = scores.reshape(shape).mean(axis=(1, 3))
    wx = 2 * math.pi * fft.fftfreq(_SIZE)[:, None]
    wy = 2 * math.pi * fft.rfftfreq(_SIZE)[None, :]
    return fft.rfft2(board), wx, wy


def points_map(profile: Profile) -> NDArray[np.float64]:
    """Oczekiwane punkty jednej lotki w punktach GRID przy tym samym profilu wszędzie."""
    board, wx, wy = _board()
    assert profile.cov is not None
    xx, xy, yy = profile.cov
    # Uśrednienie w mm² dodaje do rozrzutu 1/12 mm² w każdej osi, więc tu je odejmujemy.
    xx, yy = xx - 1 / 12, yy - 1 / 12
    spread = np.exp(-(xx * wx**2 + 2 * xy * wx * wy + yy * wy**2) / 2)
    drift = np.exp(1j * (profile.shift[0] * wx + profile.shift[1] * wy))
    return fft.irfft2(board * spread * drift, s=(_SIZE, _SIZE))[_ROWS]


def losses(player: Player) -> list[list[float]]:
    """Strata punktów z 3 lotek: [liczba lotek][sposób szacowania]."""
    truth = points_map(player.truth)
    best = truth.max()
    return [
        [
            3 * float(best - truth[points_map(profile).argmax()])
            for profile in estimates(player.offsets[:n]).values()
        ]
        for n in THROWS
    ]


def settings() -> dict:
    return {
        "seed": SEED,
        "players": PLAYERS,
        "throws": list(THROWS),
        "size_mm": list(SIZE_MM),
        "log_shape": list(LOG_SHAPE),
        "corr_sd": CORR_SD,
        "corr_limit": CORR_LIMIT,
        "drift": DRIFT,
        "weight": CAUTIOUS_WEIGHT,
        "typical_sd_mm": TYPICAL_SD_MM,
        "grid_mm": 1.0,
        "radius_mm": R_DOUBLE_OUTER,
    }


def build(workers: int) -> dict:
    with ProcessPoolExecutor(workers) as pool:
        values = np.array(list(pool.map(losses, players(), chunksize=10)))
    loss: dict[str, dict] = {}
    for i, (throws, row) in enumerate(SPEC_TABLE.items()):
        loss[str(throws)] = {}
        for j, (name, (expected, error)) in enumerate(row.items()):
            mean = float(values[:, i, j].mean())
            loss[str(throws)][name] = {
                "mean": mean,
                "error": float(values[:, i, j].std(ddof=1)) / math.sqrt(len(values)),
                "spec_errors": (mean - expected) / error,
            }
    return {"note": NOTE, "command": COMMAND, "settings": settings(), "loss": loss}


def load_results(results_file: Path = RESULTS_FILE) -> dict:
    return json.loads(results_file.read_text(encoding="utf-8"))


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Symulacja profilu ostrożnego.")
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    args = parser.parse_args(argv)
    # Konsola Windows ma domyślnie stronę kodową bez polskich liter.
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8")
    start = time.perf_counter()
    results = build(args.workers)
    RESULTS_FILE.write_text(profile_results._dump(results), encoding="utf-8", newline="\n")
    for throws, row in results["loss"].items():
        cells = (
            f"{name} {v['mean']:.2f} ± {v['error']:.2f} ({v['spec_errors']:+.1f} błędu od SPEC)"
            for name, v in row.items()
        )
        print(f"{throws} lotek: " + ", ".join(cells))
    print(f"{RESULTS_FILE.name}: {time.perf_counter() - start:.0f} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
