"""Oczekiwane punkty i mapa celowania (SPEC, „Gdzie celować”)."""

import json
import math
import tracemalloc
from pathlib import Path

import numpy as np
import pytest

from rozrzut import aim as aim_module
from rozrzut.aim import AimMap, aim_map, expected_points
from rozrzut.board import segment_at, segment_score, target_center
from rozrzut.profile import (
    FIELDS_MAX_ABS_CORR,
    FIELDS_MIN_SD_MM,
    Profile,
    ProfileError,
    TargetInput,
    profile_at,
    shared_profile,
    target_profile,
)

SHARED = Path(__file__).resolve().parents[2] / "shared"
SCORING = json.loads((SHARED / "control" / "scoring.json").read_text(encoding="utf-8"))
T20 = target_center("T20")
D20 = target_center("D20")


def isotropic(sd: float) -> Profile:
    return Profile.from_sd((0.0, 0.0), (sd, sd), 0.0)


def worse_on_d20() -> tuple[Profile, TargetInput]:
    """Gracz celny w BULL i T20, a na D20 dużo gorszy i z przesunięciem."""
    good = Profile.from_sd((1.0, -2.0), (9.0, 11.0), 0.2)
    bad = Profile.from_sd((10.0, -15.0), (45.0, 40.0), -0.3)
    targets = {"BULL": (99, good), "T20": (99, good), "D20": (99, bad)}
    return shared_profile(targets), targets


# --- oczekiwane punkty w dowolnym punkcie --------------------------------------------------


@pytest.mark.parametrize("case", SCORING["cases"], ids=lambda c: f"{c['sigma_mm']} mm")
def test_control_center_of_t20(case: dict) -> None:
    value = expected_points(np.array([T20]), isotropic(case["sigma_mm"]), {})[0]
    assert 3 * value == pytest.approx(case["t20"], abs=SCORING["tolerance"])


@pytest.mark.parametrize("point", [T20, D20, (12.0, 150.0), (-60.0, -70.0)], ids=str)
def test_agrees_with_simulation(point: tuple[float, float]) -> None:
    shared, targets = worse_on_d20()
    profile = profile_at(point, shared, targets)
    rng = np.random.default_rng(20201)
    n = 200_000
    hits = rng.multivariate_normal(np.add(point, profile.shift), profile.matrix(), size=n)
    scores = np.array([segment_score(segment_at(x, y)) for x, y in hits.tolist()])
    error = scores.std(ddof=1) / math.sqrt(n)
    value = expected_points(np.array([point]), shared, targets)[0]
    assert abs(value - scores.mean()) < 4 * error, (
        f"obliczone {value:.4f}, symulacja {scores.mean():.4f} ± {error:.4f}"
    )


def test_worse_profile_on_d20_makes_no_jump_at_field_boundary() -> None:
    shared, targets = worse_on_d20()
    eps = 1e-6
    side = math.radians(9.0)
    inside, outside = [], []
    for angle in np.linspace(-0.9 * side, 0.9 * side, 7):
        direction = np.array([math.sin(angle), math.cos(angle)])
        inside += [direction * (162.0 + eps), direction * (170.0 - eps)]
        outside += [direction * (162.0 - eps), direction * (170.0 + eps)]
    for sign in (-1, 1):
        for r in (163.0, 166.0, 169.0):
            for points, delta in ((inside, -1e-8), (outside, 1e-8)):
                angle = sign * (side + delta)
                points.append(np.array([r * math.sin(angle), r * math.cos(angle)]))
    assert {segment_at(*p) for p in inside} == {"D20"}
    assert "D20" not in {segment_at(*p) for p in outside}
    difference = expected_points(np.array(inside), shared, targets) - expected_points(
        np.array(outside), shared, targets
    )
    assert np.max(np.abs(difference)) < 1e-4


def test_expected_points_do_not_depend_on_chunk_size() -> None:
    shared, targets = worse_on_d20()
    points = np.random.default_rng(4).uniform(-170, 170, size=(150, 2))
    reference = expected_points(points, shared, targets)
    for chunk in (1, 7, 149, 150, 10_000):
        out = expected_points(points, shared, targets, chunk=chunk)
        assert np.max(np.abs(out - reference)) <= 1e-12, chunk


def test_expected_points_with_zero_spread_is_the_field_score() -> None:
    points = np.array([T20, D20, (0.0, 0.0), (0.0, 200.0)])
    out = expected_points(points, isotropic(0.0), {})
    assert out == pytest.approx([60, 40, 50, 0], abs=1e-6)


def test_expected_points_rejects_invalid_input() -> None:
    with pytest.raises(ValueError):
        expected_points(np.zeros(2), isotropic(20), {})
    with pytest.raises(ValueError):
        expected_points(np.zeros((1, 2)), isotropic(20), {}, chunk=0)
    with pytest.raises(ProfileError):
        expected_points(np.zeros((1, 2)), Profile((0.0, 0.0), None), {})


# --- mapa i najlepszy cel ------------------------------------------------------------------

MAX_ERROR = 0.05  # SPEC: błąd obliczenia mapy najwyżej 0,05 pkt


def two_darts_on_t20() -> tuple[Profile, TargetInput]:
    """BULL z 99 lotkami i T20 z 2 lotkami, których kowariancja jest osobliwa."""
    points = np.random.default_rng(20202).multivariate_normal((2, -3), np.diag([289, 361]), 99)
    pair = np.array([(-10.0, 95.0), (14.0, 121.0)])
    targets = {
        "BULL": (99, target_profile("BULL", points)),
        "T20": (2, target_profile("T20", pair)),
    }
    return shared_profile(targets), targets


def map_errors(
    result: AimMap, shared: Profile, targets: TargetInput, n: int, seed: int = 5
) -> np.ndarray:
    """Różnice mapy i obliczenia wprost: n losowych punktów i n punktów przy brzegu r = 170."""
    x, y = np.meshgrid(result.axis, result.axis, indexing="ij")
    r = np.hypot(x, y)
    rng = np.random.default_rng(seed)
    rows = [rng.choice(np.argwhere(mask), n) for mask in (r <= 170, (r <= 170) & (r > 168))]
    ix, iy = np.concatenate(rows).T
    exact = expected_points(np.stack([x[ix, iy], y[ix, iy]], axis=1), shared, targets)
    return np.abs(result.expected[ix, iy] - exact)


def assert_consistent(result: AimMap, shared: Profile, targets: TargetInput) -> None:
    """Siatka, najlepszy cel i obszary zgadzają się ze sobą i z obliczeniem wprost."""
    assert result.axis.tolist() == list(range(-170, 171))
    x, y = np.meshgrid(result.axis, result.axis, indexing="ij")
    assert np.array_equal(np.isnan(result.expected), np.hypot(x, y) > 170)

    top = float(np.nanmax(result.expected))
    assert result.best == result.regions[0].best
    assert result.best.expected == pytest.approx(top, abs=1e-6)
    near = np.nan_to_num(result.expected, nan=-1.0) >= top - result.tolerance
    assert sum(region.area_mm2 for region in result.regions) == near.sum()
    values = [region.best.expected for region in result.regions]
    assert values == pytest.approx(sorted(values, reverse=True), abs=1e-6)
    for region in result.regions:
        best = region.best
        exact = expected_points(np.array([best.point]), shared, targets)[0]
        assert best.expected == pytest.approx(exact, abs=1e-12)
        assert best.segment == segment_at(*best.point)
        assert best.expected >= top - result.tolerance


@pytest.mark.parametrize("case", SCORING["cases"], ids=lambda c: f"{c['sigma_mm']} mm")
def test_control_best_target(case: dict) -> None:
    shared = isotropic(case["sigma_mm"])
    result = aim_map(shared, {})
    assert 3 * result.best.expected == pytest.approx(case["best"], abs=SCORING["tolerance"])
    assert_consistent(result, shared, {})
    assert map_errors(result, shared, {}, 150).max() <= MAX_ERROR


def test_map_has_no_jump_with_worse_profile_on_d20() -> None:
    shared, targets = worse_on_d20()
    result = aim_map(shared, targets)
    assert_consistent(result, shared, targets)
    assert map_errors(result, shared, targets, 150).max() <= MAX_ERROR
    steps = [np.abs(np.diff(result.expected, axis=axis)) for axis in (0, 1)]
    # Dla stałego profilu nachylenie nie przekracza 60 / (σ√(2π)); zapas na zmianę profilu.
    limit = 1.5 * 60 / (9 * math.sqrt(2 * math.pi))
    assert max(float(np.nanmax(step)) for step in steps) < limit


def test_target_with_two_darts_does_not_block_the_map() -> None:
    shared, targets = two_darts_on_t20()
    assert np.linalg.eigvalsh(targets["T20"][1].matrix())[0] == pytest.approx(0, abs=1e-9)
    result = aim_map(shared, targets)
    assert_consistent(result, shared, targets)
    assert map_errors(result, shared, targets, 150).max() <= MAX_ERROR


@pytest.mark.parametrize("h", [pytest.param(3.0, marks=pytest.mark.slow), 8.0])
def test_map_error_stays_small_when_profile_changes_quickly(h: float) -> None:
    # Małe h: profil zmienia się wokół celu szybciej, niż wynikałoby z samego rozrzutu.
    # Próg ostrzejszy niż w SPEC, żeby szybki przypadek h = 8 też wykrywał za rzadkie węzły.
    targets = {
        "BULL": (99, Profile.from_sd((5.0, 5.0), (15.0, 15.0), 0.0)),
        "T20": (99, Profile.from_sd((-20.0, -50.0), (15.0, 15.0), 0.0)),
        "T19": (99, Profile.from_sd((8.0, 0.0), (20.0, 20.0), 0.0)),
    }
    shared = shared_profile(targets)
    result = aim_map(shared, targets, h=h)
    x, y = np.meshgrid(result.axis, result.axis, indexing="ij")
    around = np.hypot(x - T20[0], y - T20[1]) < 25
    exact = expected_points(np.stack([x[around], y[around]], axis=1), shared, targets, h=h)
    assert np.max(np.abs(result.expected[around] - exact)) <= 0.01


def test_map_does_not_depend_on_chunk_size() -> None:
    shared, targets = two_darts_on_t20()
    a = aim_map(shared, targets)
    b = aim_map(shared, targets, chunk=333)
    assert np.nanmax(np.abs(a.expected - b.expected)) <= 1e-12
    assert [region.best.point for region in a.regions] == [r.best.point for r in b.regions]


def test_equal_targets_give_separate_regions_in_a_fixed_order(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def three_hills(points: np.ndarray, *args: object, **kwargs: object) -> np.ndarray:
        centers = ((60, 0), (-60, 0), (0, 100))
        return sum(
            20 * np.exp(-((points - np.array(c)) ** 2).sum(axis=1) / (2 * 15**2)) for c in centers
        )

    monkeypatch.setattr(aim_module, "expected_points", three_hills)
    result = aim_map(isotropic(15), {})
    # Remis: najpierw punkty bliżej środka tarczy, potem mniejsze x.
    assert [r.best.point for r in result.regions] == [(-60.0, 0.0), (60.0, 0.0), (0.0, 100.0)]
    assert result.best.point == (-60.0, 0.0)


def test_map_memory_stays_small() -> None:
    tracemalloc.start()
    try:
        aim_map(isotropic(30), {})
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert peak < 50_000_000


@pytest.mark.parametrize("sd", [0.0, 0.6])
def test_map_rejects_spread_below_the_limit(sd: float) -> None:
    with pytest.raises(ProfileError, match="0,63 mm"):
        aim_map(isotropic(sd), {})


@pytest.mark.parametrize("corr", [-FIELDS_MAX_ABS_CORR, FIELDS_MAX_ABS_CORR])
@pytest.mark.parametrize("sd", [FIELDS_MIN_SD_MM, 5.0])
def test_map_accepts_every_spread_allowed_by_the_estimator(
    sd: float, corr: float, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Sprawdzamy samą granicę, a pełna mapa trwa tu długo; liczy ją test slow.
    monkeypatch.setattr(aim_module, "expected_points", lambda points, *a, **k: -(points[:, 0] ** 2))
    assert aim_map(Profile.from_sd((0.0, 0.0), (sd, sd), corr), {}).best.point[0] == 0.0


def test_map_rejects_invalid_input() -> None:
    with pytest.raises(ProfileError):
        aim_map(Profile((0.0, 0.0), None), {})
    with pytest.raises(ValueError):
        aim_map(isotropic(20), {}, tolerance=-0.1)
    with pytest.raises(ValueError):
        aim_map(isotropic(20), {}, chunk=0)


SLOW_PROFILES = {
    "korelacja 0,9": Profile.from_sd((4.0, -7.0), (12.0, 8.0), 0.9),
    "5 mm i korelacja 0,9": Profile.from_sd((0.0, 0.0), (5.0, 5.0), 0.9),
    "zawodowiec": Profile.from_sd((0.0, 0.0), (8.8, 6.2), 0.0),
    "przesunięcie": Profile.from_sd((25.0, -20.0), (14.0, 30.0), -0.5),
}


@pytest.mark.slow
@pytest.mark.parametrize("name", SLOW_PROFILES)
def test_map_error_full(name: str) -> None:
    shared = SLOW_PROFILES[name]
    result = aim_map(shared, {})
    assert_consistent(result, shared, {})
    assert map_errors(result, shared, {}, 2000).max() <= MAX_ERROR
