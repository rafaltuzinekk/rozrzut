import json
import math
import tracemalloc
from pathlib import Path

import numpy as np
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from scipy import integrate

from rozrzut import fields as fields_module
from rozrzut.board import R_BOARD_EDGE, SECTORS, segment_at, target_center
from rozrzut.fields import (
    MIN_SD_MM,
    SEGMENT_ORDER,
    outside_probability,
    segment_probabilities,
    segment_probability_map,
)

SHARED = Path(__file__).resolve().parents[2] / "shared"
CONTROL = json.loads((SHARED / "control" / "profile.json").read_text(encoding="utf-8"))
FIELDS = CONTROL["field_probabilities"]
INDEX = {name: i for i, name in enumerate(SEGMENT_ORDER)}


def _cov(sd: tuple[float, float], corr: float) -> np.ndarray:
    sx, sy = sd
    return np.array([[sx * sx, corr * sx * sy], [corr * sx * sy, sy * sy]])


def _case_mean_cov(case: dict) -> tuple[np.ndarray, np.ndarray]:
    cx, cy = target_center(case["target"])
    mean = np.array([cx + case["shift"][0], cy + case["shift"][1]])
    return mean, _cov(tuple(case["sd"]), case["corr"])


def test_segment_order() -> None:
    expected = (
        ("DB", "SB")
        + tuple(f"S{n}" for n in range(1, 21))
        + tuple(f"D{n}" for n in range(1, 21))
        + tuple(f"T{n}" for n in range(1, 21))
        + ("0",)
    )
    assert expected == SEGMENT_ORDER


@pytest.mark.parametrize(
    "case", FIELDS["cases"], ids=lambda c: f"{c['target']}-{c['sd'][0]}x{c['sd'][1]}-{c['corr']}"
)
def test_control_field_probabilities(case: dict) -> None:
    mean, cov = _case_mean_cov(case)
    probs = segment_probability_map(mean, cov)
    tolerance = FIELDS["tolerance"]
    for name in SEGMENT_ORDER:
        expected = case["probabilities"].get(name, 0.0)
        assert probs[name] == pytest.approx(expected, abs=tolerance), name


finite_mean = st.tuples(
    st.floats(-250, 250, allow_nan=False), st.floats(-250, 250, allow_nan=False)
)
sds = st.tuples(st.floats(0.5, 80), st.floats(0.5, 80))
corrs = st.floats(-0.9, 0.9)


# Koszt rośnie przy małym σ daleko od środka tarczy (więcej przedziałów kąta), stąd bez limitu.
@settings(deadline=None)
@given(finite_mean, sds, corrs)
def test_probabilities_are_non_negative_and_sum_to_one(
    mean: tuple[float, float], sd: tuple[float, float], corr: float
) -> None:
    probs = segment_probabilities(np.array(mean), _cov(sd, corr))
    assert probs.shape == (len(SEGMENT_ORDER),)
    assert np.all(probs >= 0)
    assert probs.sum() == pytest.approx(1.0, abs=1e-9)


# Koszt rośnie przy małym σ daleko od środka tarczy (więcej przedziałów kąta), stąd bez limitu.
@settings(deadline=None)
@given(finite_mean, sds, corrs)
def test_rotation_by_one_sector_keeps_ring_and_shifts_number(
    mean: tuple[float, float], sd: tuple[float, float], corr: float
) -> None:
    alpha = math.radians(18)
    # Obrót o 18° zgodnie z ruchem wskazówek zegara w układzie z y w górę.
    rot = np.array([[math.cos(alpha), math.sin(alpha)], [-math.sin(alpha), math.cos(alpha)]])
    cov = _cov(sd, corr)
    before = segment_probability_map(np.array(mean), cov)
    after = segment_probability_map(rot @ np.array(mean), rot @ cov @ rot.T)
    for name in ("DB", "SB", "0"):
        assert after[name] == pytest.approx(before[name], abs=1e-9)
    for i, number in enumerate(SECTORS):
        following = SECTORS[(i + 1) % len(SECTORS)]
        for ring in "SDT":
            assert after[f"{ring}{following}"] == pytest.approx(before[f"{ring}{number}"], abs=1e-9)


def test_agrees_with_monte_carlo() -> None:
    case = FIELDS["cases"][1]
    mean, cov = _case_mean_cov(case)
    rng = np.random.default_rng(1234)
    n = 100_000
    points = rng.multivariate_normal(mean, cov, size=n)
    counts = dict.fromkeys(SEGMENT_ORDER, 0)
    for x, y in points:
        counts[segment_at(float(x), float(y))] += 1
    probs = segment_probability_map(mean, cov)
    for name in SEGMENT_ORDER:
        p = probs[name]
        se = math.sqrt(max(p * (1 - p), 1e-12) / n)
        assert abs(counts[name] / n - p) < 4 * se + 1e-9, name


@pytest.mark.parametrize("case", FIELDS["cases"], ids=lambda c: c["target"])
def test_denser_quadrature_changes_nothing(case: dict) -> None:
    mean, cov = _case_mean_cov(case)
    base = segment_probabilities(mean, cov)
    dense = segment_probabilities(mean, cov, refine=4)
    assert np.max(np.abs(base - dense)) < 1e-10


def _density(cov: np.ndarray, mean: np.ndarray):
    inv = np.linalg.inv(cov)
    norm = 1 / (2 * math.pi * math.sqrt(np.linalg.det(cov)))

    def f(x: float, y: float) -> float:
        d = np.array([x, y]) - mean
        return norm * math.exp(-0.5 * d @ inv @ d)

    return f


def test_agrees_with_cartesian_dblquad() -> None:
    case = FIELDS["cases"][1]
    mean, cov = _case_mean_cov(case)
    f = _density(cov, mean)
    r = 170.0
    inside, _ = integrate.dblquad(
        lambda y, x: f(x, y),
        -r,
        r,
        lambda x: -math.sqrt(max(r * r - x * x, 0.0)),
        lambda x: math.sqrt(max(r * r - x * x, 0.0)),
        epsabs=1e-12,
        epsrel=1e-12,
    )
    probs = segment_probability_map(mean, cov)
    assert probs["0"] == pytest.approx(1 - inside, abs=1e-8)

    # T20 osobno: wycinek pierścienia 99–107 mm w kącie ±9° od pionu, x = r sin θ, y = r cos θ.
    t20, _ = integrate.dblquad(
        lambda rr, th: f(rr * math.sin(th), rr * math.cos(th)) * rr,
        -math.radians(9),
        math.radians(9),
        99.0,
        107.0,
        epsabs=1e-12,
        epsrel=1e-12,
    )
    assert probs["T20"] == pytest.approx(t20, abs=1e-8)


def _grid(n: int, seed: int) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    means = rng.uniform(-180, 180, size=(n, 2))
    sx = rng.uniform(1, 50, size=n)
    sy = rng.uniform(1, 50, size=n)
    rho = rng.uniform(-0.8, 0.8, size=n)
    covs = np.empty((n, 2, 2))
    covs[:, 0, 0] = sx * sx
    covs[:, 1, 1] = sy * sy
    covs[:, 0, 1] = covs[:, 1, 0] = rho * sx * sy
    return means, covs


def test_batch_equals_single() -> None:
    means, covs = _grid(40, 7)
    batch = segment_probabilities(means, covs)
    assert batch.shape == (40, len(SEGMENT_ORDER))
    for i in range(40):
        assert np.max(np.abs(batch[i] - segment_probabilities(means[i], covs[i]))) <= 1e-12


def test_batch_keeps_leading_shape() -> None:
    means, covs = _grid(12, 8)
    out = segment_probabilities(means.reshape(3, 4, 2), covs.reshape(3, 4, 2, 2))
    assert out.shape == (3, 4, len(SEGMENT_ORDER))
    flat = segment_probabilities(means, covs)
    assert np.max(np.abs(out.reshape(12, -1) - flat)) <= 1e-12


def test_result_does_not_depend_on_chunk_size() -> None:
    means, covs = _grid(600, 9)
    reference = segment_probabilities(means, covs)
    for max_bytes in (1, 200_000, 5_000_000):
        out = segment_probabilities(means, covs, max_bytes=max_bytes)
        assert np.max(np.abs(out - reference)) <= 1e-12, max_bytes


def test_skipping_far_rays_loses_at_most_the_stated_mass() -> None:
    means, covs = _grid(300, 12)
    means[0], covs[0] = 0.0, np.diag([4.0, 900.0])
    reference = segment_probabilities(means, covs)
    for distance in (4.0, 8.0):
        out = segment_probabilities(means, covs, max_distance=distance)
        lost = reference.sum(axis=1) - out.sum(axis=1)
        limit = math.exp(-(distance**2) / 2) + 1e-13
        assert np.max(lost) <= limit
        assert np.max(np.abs(out - reference)) <= limit


def test_memory_stays_within_limit() -> None:
    means, covs = _grid(1000, 10)
    limit = 20_000_000
    segment_probabilities(means[:5], covs[:5], max_bytes=limit)
    tracemalloc.start()
    try:
        segment_probabilities(means, covs, max_bytes=limit)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert peak < 2 * limit


def test_tiny_spread_lands_in_aimed_field() -> None:
    tiny = _cov((MIN_SD_MM, MIN_SD_MM), 0.0)
    assert segment_probability_map(np.array(target_center("T20")), tiny)["T20"] > 1 - 1e-9
    assert segment_probability_map(np.zeros(2), tiny)["DB"] > 1 - 1e-9


def test_zero_spread_is_floored_not_an_error() -> None:
    probs = segment_probability_map(np.array(target_center("T20")), np.zeros((2, 2)))
    assert probs["T20"] > 1 - 1e-9


@pytest.mark.parametrize("radius", [170.0, R_BOARD_EDGE])
def test_outside_probability(radius: float) -> None:
    case = FIELDS["cases"][3]
    mean, cov = _case_mean_cov(case)
    outside = float(outside_probability(mean, cov, radius))
    if radius == 170.0:
        assert outside == pytest.approx(segment_probability_map(mean, cov)["0"], abs=1e-12)
    else:
        assert 0 < outside < segment_probability_map(mean, cov)["0"]


def test_outside_probability_batch() -> None:
    means, covs = _grid(20, 11)
    batch = outside_probability(means, covs, R_BOARD_EDGE)
    assert batch.shape == (20,)
    for i in range(20):
        assert abs(batch[i] - outside_probability(means[i], covs[i], R_BOARD_EDGE)) <= 1e-12


@pytest.mark.parametrize(
    ("mean", "cov"),
    [
        ([0.0, 0.0], [[100.0, 10.0], [0.0, 100.0]]),
        ([0.0, 0.0], [[math.inf, 0.0], [0.0, 100.0]]),
        ([math.nan, 0.0], [[100.0, 0.0], [0.0, 100.0]]),
        ([0.0, 0.0], [[100.0, 0.0], [0.0, -100.0]]),
        ([0.0, 0.0, 0.0], [[100.0, 0.0], [0.0, 100.0]]),
    ],
    ids=["niesymetryczna", "nieskończona", "nan", "ujemna", "zły kształt"],
)
def test_invalid_input(mean: list, cov: list) -> None:
    with pytest.raises(ValueError):
        segment_probabilities(np.array(mean), np.array(cov))


def test_only_small_angle_grids_are_cached() -> None:
    fields_module._cached_angle_nodes.cache_clear()
    for panels in (1, 64, 65, 400):
        weights, ux, uy = fields_module._angle_nodes(panels)
        assert weights.size == ux.size == uy.size == panels * 16 * 20
        assert weights.sum() == pytest.approx(2 * math.pi)
    info = fields_module._cached_angle_nodes.cache_info()
    assert info.currsize == 2
    assert info.maxsize == 64
