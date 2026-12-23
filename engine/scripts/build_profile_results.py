"""Wolne obliczenia do notatnika z profilem: data/public/rzuty.csv → my_profile_results.json.

Uruchomienie z engine/: uv run python scripts/build_profile_results.py [--workers N]
Potrzebne tylko po zmianie danych albo metody. Notatnik wczytuje wynik przez load_results, które
zatrzymuje się, gdy plik z rzutami jest inny niż ten, z którego powstały wyniki. Test
aktualności używa differences: liczby porównuje z tolerancją, bo systemy różnią się
zaokrągleniami.
"""

import argparse
import hashlib
import io
import json
import math
import os
import re
import sys
import time
from collections.abc import Mapping, Sequence
from concurrent.futures import Future, ProcessPoolExecutor, as_completed
from pathlib import Path

from rozrzut.aim import AimPoint, aim_map, expected_points
from rozrzut.board import target_center
from rozrzut.diagnostics import (
    CommonNu,
    Observations,
    TFit,
    decision_loss,
    expected_points_t,
    fit_common_nu,
    fit_t,
    observations,
    simulate_null_lr,
    t_inputs,
    with_enough_throws,
    without_throws,
    without_unplaced_misses,
)
from rozrzut.profile import (
    SEED,
    PlayerProfile,
    Profile,
    ProfileCI,
    estimate_from_fields,
    estimate_profile,
    field_counts,
    shared_profile,
)
from rozrzut.throws import Series, read_throws

ROOT = Path(__file__).resolve().parents[2]
DATA_FILE = ROOT / "data" / "public" / "rzuty.csv"
RESULTS_FILE = ROOT / "engine" / "notebooks" / "my_profile_results.json"
COMMAND = "uv run python scripts/build_profile_results.py"

N_BOOT = 2000
N_BOOT_SMALL = 20  # powtarzany w teście aktualności
N_BOOT_FIELDS = 500
N_NULL = 2000
NULL_CHUNK = 20
NU_GRID = (5.0, 7.0, 10.0, 15.0, 20.0, 30.0)
COMPARED_TARGETS = ("T20", "T19", "BULL")

# Nietypowe lotki, których wpływ na test ogonów sprawdzamy. We wszystkich innych wynikach zostają.
# Seria i numer lotki: s1 to T20, s3 to BULL, s4 to D20.
UNUSUAL = (("s1", 79), ("s3", 51), ("s3", 79))
FARTHEST = (("s4", 57),)

TOL_MM = 0.05
TOL_CI = 0.1  # końce przedziałów przesunięcia i rozrzutu, mm
TOL_CORR = 0.005
TOL_POINTS = 0.02  # punkty z 3 lotek
TOL_LR = 0.05
TOL_INV_NU = 0.01


class StaleResultsError(RuntimeError):
    """Wyniki policzono z innego pliku z rzutami."""


# --- zapis i odczyt -------------------------------------------------------------------------


def data_hash(path: Path) -> str:
    """SHA-256 pliku z końcami linii LF: Git na Windows zmienia je na CRLF."""
    data = path.read_bytes().replace(b"\r\n", b"\n")
    return hashlib.sha256(data).hexdigest()


def load_results(
    results_file: Path = RESULTS_FILE, data_file: Path = DATA_FILE, command: str = COMMAND
) -> dict:
    """Zapisane wyniki; błąd z poleceniem, gdy ich nie ma albo pochodzą z innych rzutów."""
    if not results_file.exists():
        raise StaleResultsError(f"Brak pliku {results_file.name}. Uruchom z engine/: {command}")
    results = json.loads(results_file.read_text(encoding="utf-8"))
    if results["data_sha256"] != data_hash(data_file):
        raise StaleResultsError(
            f"{results_file.name} powstał z innej wersji pliku {data_file.name}. "
            f"Uruchom z engine/: {command}"
        )
    return results


def to_profile(value: Mapping) -> Profile:
    return Profile.from_sd(tuple(value["shift"]), tuple(value["sd"]), value["corr"])


def to_inputs(targets: Mapping[str, Mapping]) -> dict[str, tuple[int, Profile]]:
    return {t: (row["n"], to_profile(row)) for t, row in targets.items()}


def target_order(series: Sequence[Series]) -> list[str]:
    """Cele w kolejności rzucania, każdy raz, także gdy ma kilka serii."""
    return list(dict.fromkeys(s.target for s in series))


def removed_names(
    series: Sequence[Series], removed: Sequence[tuple[str, int]]
) -> list[list[str | int]]:
    """[cel, throw_no] lotek podanych jako (session_id, throw_no); przy kilku seriach z numerem."""
    targets = [s.target for s in series]
    names = {
        s.session_id: s.target if targets.count(s.target) == 1 else f"{s.target} ({s.session_id})"
        for s in series
    }
    return [[names[session], number] for session, number in removed]


def _profile_dict(profile: Profile) -> dict:
    return {"shift": list(profile.shift), "sd": list(profile.sd), "corr": profile.corr}


def _ci_dict(ci: ProfileCI | None) -> dict | None:
    if ci is None:
        return None
    names = ("shift_x", "shift_y", "sd_x", "sd_y", "corr")
    return {name: [getattr(ci, name).low, getattr(ci, name).high] for name in names}


def _aim_dict(point: AimPoint) -> dict:
    return {"point": list(point.point), "segment": point.segment, "three_darts": 3 * point.expected}


def _player_dict(player: PlayerProfile) -> dict:
    inputs = player.inputs()
    aim = aim_map(player.shared, inputs)
    centers = [target_center(t) for t in COMPARED_TARGETS]
    compared = 3 * expected_points(centers, player.shared, inputs)
    return {
        "targets": {
            t: {
                "n": row.n,
                "n_censored": row.n_censored,
                "n_bounced": row.n_bounced,
                "n_visits": row.n_visits,
                **_profile_dict(row.profile),
                "ci": _ci_dict(row.ci),
                "warnings": list(row.warnings),
            }
            for t, row in player.targets.items()
            if row.profile is not None
        },
        "shared": {**_profile_dict(player.shared), "ci": _ci_dict(player.shared_ci)},
        "warnings": list(player.warnings),
        "aim": {
            "best": _aim_dict(aim.best),
            "regions": [{**_aim_dict(r.best), "area_mm2": r.area_mm2} for r in aim.regions],
            "targets": dict(zip(COMPARED_TARGETS, map(float, compared), strict=True)),
        },
    }


def _finite(nu: float) -> float | None:
    """JSON nie ma nieskończoności: None to ν = ∞, czyli rozkład normalny."""
    return None if math.isinf(nu) else nu


def _rounded(value: object) -> object:
    if isinstance(value, float):
        return round(value, 6)
    if isinstance(value, dict):
        return {k: _rounded(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_rounded(v) for v in value]
    return value


def _dump(results: dict) -> str:
    text = json.dumps(_rounded(results), ensure_ascii=False, indent=1)
    # Listy samych liczb w jednym wierszu, żeby plik dało się czytać.
    return re.sub(r"\[\s+([-\d.e,\s]+?)\s+\]", lambda m: f"[{' '.join(m[1].split())}]", text) + "\n"


# --- części liczone w osobnych procesach ----------------------------------------------------


def _profile_part(series: Sequence[Series], n_boot: int) -> dict:
    return _player_dict(estimate_profile(series, n_boot=n_boot))


def _fields_part(series: Sequence[Series], target: str, n_boot: int) -> dict:
    fit = estimate_from_fields({target: field_counts(series)[target]}, n_boot=n_boot)
    return {
        "n": fit.n,
        **_profile_dict(fit.profile),
        "ci": _ci_dict(fit.ci),
        "warnings": list(fit.warnings),
    }


def _t_fits_dict(fit: CommonNu, obs: Observations) -> dict:
    inputs = t_inputs(fit.t, obs)
    return {
        "nu": _finite(fit.nu),
        "lr": fit.lr,
        "targets": {t: {"n": n, **_profile_dict(p)} for t, (n, p) in inputs.items()},
        "lr_by_target": {t: 2 * (fit.t[t].log_lik - fit.normal[t].log_lik) for t in inputs},
    }


def _tails_part(series: Sequence[Series]) -> dict:
    """Wspólne ν i osobne ν dla każdego celu."""
    obs = observations(series)
    out = _t_fits_dict(fit_common_nu(obs), obs)
    out["single"] = {}
    for target, data in obs.items():
        fit = fit_common_nu({target: data})
        out["single"][target] = {"nu": _finite(fit.nu), "lr": fit.lr}
    return out


def _influence_part(series: Sequence[Series], removed: Sequence[tuple[str, int]]) -> dict:
    fit = fit_common_nu(observations(without_throws(series, removed)))
    return {"removed": removed_names(series, removed), "nu": _finite(fit.nu), "lr": fit.lr}


def _decision_part(series: Sequence[Series], nu: float) -> dict:
    """Strata na decyzji przy ustalonym ν, z profilem t dopasowanym dla tego ν; dla ν = ∞ to 0."""
    player = estimate_profile(series, n_boot=0)
    obs = observations(series)
    fits = {t: fit_t(t, points, c, nu) for t, (points, c) in obs.items()}
    inputs = t_inputs(fits, obs)
    loss = decision_loss(player.shared, player.inputs(), shared_profile(inputs), inputs, nu)
    return {
        "nu": _finite(nu),
        "normal_point": list(loss.normal_point),
        "best": _aim_dict(loss.best),
        "three_darts_at_normal_point": 3 * loss.at_normal,
        "loss": loss.points,
    }


def _null_part(
    obs: Observations, normal: Mapping[str, TFit], seed: int, indices: Sequence[int]
) -> list[float]:
    return [simulate_null_lr(obs, normal, seed, i) for i in indices]


def null_distribution(
    pool: ProcessPoolExecutor, obs: Observations, normal: Mapping[str, TFit], n: int, seed: int
) -> list[Future]:
    """Losowania z modelu normalnego w porcjach; wynik nie zależy od liczby procesów."""
    chunks = [range(i, min(i + NULL_CHUNK, n)) for i in range(0, n, NULL_CHUNK)]
    return [pool.submit(_null_part, obs, normal, seed, chunk) for chunk in chunks]


def p_value(lr: float, null: Sequence[float]) -> float:
    return (1 + sum(v >= lr for v in null)) / (1 + len(null))


# --- całość ---------------------------------------------------------------------------------


def _show_progress(null: Sequence[Future], parts: Mapping[str, Sequence[Future]]) -> None:
    """Wypisuje postęp losowań ν z czasem do końca i nazwy pozostałych części po każdej z nich."""
    start = time.perf_counter()
    names = {future: name for name, futures in parts.items() for future in futures}
    names.update(dict.fromkeys(null, "losowania ν"))
    left = {name: len(futures) for name, futures in parts.items()} | {"losowania ν": len(null)}
    for future in as_completed(names):
        future.result()
        name = names[future]
        left[name] -= 1
        elapsed = time.perf_counter() - start
        done = len(null) - left["losowania ν"]
        if name == "losowania ν" and left[name] and done % max(1, len(null) // 10) == 0:
            rest = elapsed / done * left[name]
            print(
                f"{elapsed:4.0f} s  losowania ν: {100 * done // len(null)}%, "
                f"do końca ok. {rest:.0f} s",
                flush=True,
            )
        elif not left[name]:
            waiting = ", ".join(n for n, count in left.items() if count) or "nic"
            print(f"{elapsed:4.0f} s  gotowe: {name}; zostało: {waiting}", flush=True)


def build(data_file: Path, workers: int) -> dict:
    series = with_enough_throws(read_throws(data_file))
    without = without_unplaced_misses(series)
    obs = observations(series)
    # Dopasowanie w głównym procesie: od niego zależą symulacja i strata przy dopasowanym ν.
    main_fit = fit_common_nu(obs)
    nus = [main_fit.nu, *NU_GRID]
    removals = [*[(r,) for r in UNUSUAL], UNUSUAL, FARTHEST]

    with ProcessPoolExecutor(workers) as pool:
        # Najdłuższa część pierwsza, żeby nie czekać na nią na końcu.
        with_misses = pool.submit(_profile_part, series, N_BOOT)
        null = null_distribution(pool, obs, main_fit.normal, N_NULL, SEED)
        decisions = [pool.submit(_decision_part, series, nu) for nu in nus]
        fields = {t: pool.submit(_fields_part, series, t, N_BOOT_FIELDS) for t in sorted(obs)}
        without_misses = pool.submit(_profile_part, without, N_BOOT)
        small = pool.submit(_profile_part, series, N_BOOT_SMALL)
        tails = pool.submit(_tails_part, series)
        tails_without = pool.submit(_tails_part, without)
        influence = [pool.submit(_influence_part, series, r) for r in removals]

        parts = {
            "profil z pudłami": [with_misses, small],
            "profil bez pudeł": [without_misses],
            "profile z pól": list(fields.values()),
            "dopasowania t": [tails, tails_without, *influence],
            "strata na decyzji": decisions,
        }
        _show_progress(null, parts)
        null_values = [v for part in null for v in part.result()]
        tails_dict = tails.result()
        rows = [{"removed": [], "nu": tails_dict["nu"], "lr": tails_dict["lr"]}]
        rows += [part.result() for part in influence]
        for row in rows:
            row["p"] = p_value(row["lr"], null_values)
        fitted, *by_nu = [part.result() for part in decisions]
        return {
            "data_file": data_file.name,
            "data_sha256": data_hash(data_file),
            "settings": {
                "seed": SEED,
                "n_boot": N_BOOT,
                "n_boot_small": N_BOOT_SMALL,
                "n_boot_fields": N_BOOT_FIELDS,
                "n_null": N_NULL,
            },
            "with_misses": with_misses.result(),
            "without_misses": without_misses.result(),
            "small_bootstrap": small.result(),
            "fields": {t: part.result() for t, part in fields.items()},
            "tails": {
                "with_misses": tails_dict,
                "without_misses": tails_without.result(),
                "p": rows[0]["p"],
                "null_zero": sum(v == 0 for v in null_values),
                "null_positive": sorted(v for v in null_values if v > 0),
                "influence": rows,
                "decision": fitted,
                "decision_by_nu": by_nu,
            },
        }


# --- aktualność -----------------------------------------------------------------------------


def differences(results: Mapping, series: Sequence[Series]) -> list[str]:
    """Czym zapisane wyniki różnią się od policzonych teraz, ponad tolerancję.

    Sprawdza to, co liczy się w kilka sekund: oszacowania, mały bootstrap, najlepszy punkt
    i dopasowanie t. Długich bootstrapów i p nie powtarza.
    """
    out: list[str] = []
    series = with_enough_throws(series)

    def check(name: str, saved: float, now: float, tolerance: float) -> None:
        if not abs(saved - now) <= tolerance:
            out.append(f"{name}: zapisane {saved:.4f}, teraz {now:.4f}")

    def check_profile(name: str, saved: Mapping, now: Mapping) -> None:
        for key in ("shift", "sd"):
            for axis, a, b in zip("xy", saved[key], now[key], strict=True):
                check(f"{name} {key}_{axis}", a, b, TOL_MM)
        check(f"{name} corr", saved["corr"], now["corr"], TOL_CORR)
        for key, interval in (now.get("ci") or {}).items():
            tolerance = TOL_CORR if key == "corr" else TOL_CI
            for side, a, b in zip(("od", "do"), saved["ci"][key], interval, strict=True):
                check(f"{name} przedział {key} {side}", a, b, tolerance)

    def check_player(name: str, saved: Mapping, now: Mapping) -> None:
        if saved["targets"].keys() != now["targets"].keys():
            out.append(f"{name}: inne cele")
            return
        for t, row in now["targets"].items():
            check(f"{name} {t} n", saved["targets"][t]["n"], row["n"], 0)
            check_profile(f"{name} {t}", saved["targets"][t], row)
        check_profile(f"{name} wspólny", saved["shared"], now["shared"])
        # Wartość, a nie współrzędne: prawie równe punkty mogą się zamienić miejscami.
        best = "three_darts"
        check(f"{name} mapa", saved["aim"]["best"][best], now["aim"]["best"][best], TOL_POINTS)
        for t, value in now["aim"]["targets"].items():
            check(f"{name} mapa {t}", saved["aim"]["targets"][t], value, TOL_POINTS)

    check_player("z pudłami", results["small_bootstrap"], _profile_part(series, N_BOOT_SMALL))
    for name, key, data in (
        ("z pudłami", "with_misses", series),
        ("bez pudeł", "without_misses", without_unplaced_misses(series)),
    ):
        now = _profile_part(data, 0)
        check_player(f"{name}, pełny bootstrap", results[key], now)

    tails = results["tails"]["with_misses"]
    if tails["nu"] is not None:
        obs = observations(series)
        starts = to_inputs(tails["targets"])

        def lr_at(inv_nu: float) -> float:
            total = 0.0
            for t, (points, c) in obs.items():
                start = starts[t][1]
                total += fit_t(t, points, c, 1 / inv_nu, start).log_lik
                total -= fit_t(t, points, c, math.inf, start).log_lik
            return 2 * total

        inv = 1 / tails["nu"]
        lr = lr_at(inv)
        check("2Δlog L", tails["lr"], lr, TOL_LR)
        # Maksimum leży w granicach tolerancji, gdy po obu stronach wiarygodność jest niższa.
        if max(lr_at(max(inv - TOL_INV_NU, 1e-3)), lr_at(inv + TOL_INV_NU)) > lr:
            out.append(f"ν: maksimum nie leży przy zapisanym {tails['nu']:.2f}")
        inputs = to_inputs(tails["targets"])
        decision = results["tails"]["decision"]
        points = [decision["normal_point"], decision["best"]["point"]]
        now_points = 3 * expected_points_t(points, shared_profile(inputs), inputs, tails["nu"])
        check(
            "model t w punkcie modelu normalnego",
            decision["three_darts_at_normal_point"],
            float(now_points[0]),
            TOL_POINTS,
        )
        check(
            "model t, najlepszy punkt",
            decision["best"]["three_darts"],
            float(now_points[1]),
            TOL_POINTS,
        )
    return out


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Liczy wolne wyniki do notatnika z profilem.")
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) - 2))
    args = parser.parse_args(argv)
    # Konsola Windows ma domyślnie stronę kodową bez polskich liter i ν.
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8")
    # Procesy liczą równolegle, więc każdy ma używać jednego wątku algebry liniowej.
    for name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[name] = "1"
    start = time.perf_counter()
    results = build(DATA_FILE, args.workers)
    RESULTS_FILE.parent.mkdir(parents=True, exist_ok=True)
    RESULTS_FILE.write_text(_dump(results), encoding="utf-8", newline="\n")
    print(f"{RESULTS_FILE.name}: {time.perf_counter() - start:.0f} s, procesy: {args.workers}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
