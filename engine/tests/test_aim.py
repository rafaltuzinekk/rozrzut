"""Oczekiwane punkty i mapa celowania (SPEC, „Gdzie celować”)."""

import json
import math
from pathlib import Path

import numpy as np
import pytest

from rozrzut.aim import expected_points
from rozrzut.board import segment_at, segment_score, target_center
from rozrzut.profile import Profile, ProfileError, TargetInput, profile_at, shared_profile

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
