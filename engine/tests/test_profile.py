import json
import math
from pathlib import Path

import numpy as np
import pytest
from hypothesis import given
from hypothesis import strategies as st

from rozrzut.board import target_center
from rozrzut.profile import (
    H_DEFAULT_MM,
    K_DEFAULT,
    Profile,
    ProfileError,
    profile_at,
    shared_profile,
    target_profile,
)

SHARED = Path(__file__).resolve().parents[2] / "shared"
CONTROL = json.loads((SHARED / "control" / "profile.json").read_text(encoding="utf-8"))
COORDS = CONTROL["coordinates"]
TOL = COORDS["tolerance"]


def _assert_profile(actual: Profile, shift: list[float], cov: list[float], tol: float) -> None:
    assert actual.shift == pytest.approx(tuple(shift), abs=tol)
    assert actual.cov is not None
    assert actual.cov == pytest.approx(tuple(cov), abs=tol)


def _control_targets() -> dict[str, tuple[int, Profile]]:
    out = {}
    for target, points in COORDS["throws"].items():
        out[target] = (len(points), target_profile(target, np.array(points)))
    return out


# --- Profile -------------------------------------------------------------------------------


def test_profile_from_sd_roundtrip() -> None:
    p = Profile.from_sd((1.0, -2.0), (19.0, 26.0), 0.2)
    assert p.cov == pytest.approx((361.0, 0.2 * 19 * 26, 676.0))
    assert p.sd == pytest.approx((19.0, 26.0))
    assert p.corr == pytest.approx(0.2)
    assert p.matrix() == pytest.approx(np.array([[361.0, 98.8], [98.8, 676.0]]))


def test_zero_spread_has_zero_correlation() -> None:
    p = Profile((0.0, 0.0), (0.0, 0.0, 0.0))
    assert p.sd == (0.0, 0.0)
    assert p.corr == 0.0


def test_profile_without_covariance_has_no_spread() -> None:
    p = Profile((1.0, 2.0), None)
    with pytest.raises(ProfileError):
        _ = p.sd


# --- profil celu ze współrzędnych ----------------------------------------------------------


@pytest.mark.parametrize("target", sorted(COORDS["targets"]))
def test_control_target_profiles(target: str) -> None:
    expected = COORDS["targets"][target]
    points = np.array(COORDS["throws"][target])
    assert len(points) == expected["n"]
    _assert_profile(target_profile(target, points), expected["shift"], expected["cov"], TOL)


def test_target_profile_shift_is_relative_to_target_center() -> None:
    cx, cy = target_center("D16")
    p = target_profile("D16", np.array([[cx + 1, cy - 2], [cx + 3, cy + 4]]))
    assert p.shift == pytest.approx((2.0, 1.0))


def test_single_throw_has_shift_but_no_covariance() -> None:
    cx, cy = target_center("T20")
    p = target_profile("T20", np.array([[cx + 1.5, cy - 0.5]]))
    assert p.shift == pytest.approx((1.5, -0.5))
    assert p.cov is None


def test_all_throws_in_one_point_give_zero_spread() -> None:
    p = target_profile("T20", np.array([[0.0, 103.0]] * 5))
    assert p.cov == (0.0, 0.0, 0.0)
    assert p.corr == 0.0


@pytest.mark.parametrize(
    "points", [np.empty((0, 2)), np.array([[0.0, math.nan]]), np.array([1.0, 2.0])]
)
def test_target_profile_rejects_bad_points(points: np.ndarray) -> None:
    with pytest.raises(ValueError):
        target_profile("T20", points)


def test_target_profile_rejects_unknown_target() -> None:
    with pytest.raises(ValueError):
        target_profile("S20", np.array([[0.0, 0.0], [1.0, 1.0]]))


# --- profil wspólny ------------------------------------------------------------------------


def test_control_shared_profile() -> None:
    expected = COORDS["shared"]
    _assert_profile(shared_profile(_control_targets()), expected["shift"], expected["cov"], TOL)


def test_shared_profile_of_one_target_is_that_target() -> None:
    targets = _control_targets()
    only = {"T20": targets["T20"]}
    assert shared_profile(only).shift == pytest.approx(targets["T20"][1].shift, abs=1e-12)
    assert shared_profile(only).cov == pytest.approx(targets["T20"][1].cov, abs=1e-9)


def test_single_throw_target_moves_shared_shift_only() -> None:
    targets = _control_targets()
    with_single = dict(targets)
    with_single["D20"] = (1, Profile((50.0, -50.0), None))
    base = shared_profile(targets)
    extended = shared_profile(with_single)
    assert extended.cov == pytest.approx(base.cov, abs=1e-12)
    total = sum(n for n, _ in targets.values())
    assert extended.shift[0] == pytest.approx((base.shift[0] * total + 50.0) / (total + 1))


def test_shared_profile_needs_two_throws_in_one_target() -> None:
    singles = {t: (1, Profile((1.0, 2.0), None)) for t in ("T20", "D16", "BULL")}
    with pytest.raises(ProfileError, match="co najmniej 2 lotki z pozycją w jednym celu"):
        shared_profile(singles)


def test_shared_profile_without_targets() -> None:
    with pytest.raises(ProfileError):
        shared_profile({})


# --- profil w punkcie celowania ------------------------------------------------------------


def _values(p: Profile) -> np.ndarray:
    assert p.cov is not None
    return np.array([*p.shift, *p.cov])


@pytest.mark.parametrize("case", COORDS["at_point"], ids=lambda c: str(c["point"]))
def test_control_profile_at_point(case: dict) -> None:
    targets = _control_targets()
    shared = shared_profile(targets)
    actual = profile_at(tuple(case["point"]), shared, targets, k=COORDS["k"], h=COORDS["h_mm"])
    _assert_profile(actual, case["shift"], case["cov"], TOL)


def test_defaults_match_spec() -> None:
    assert K_DEFAULT == COORDS["k"] == 100
    assert H_DEFAULT_MM == COORDS["h_mm"] == 30


def test_profile_far_from_targets_is_shared() -> None:
    targets = _control_targets()
    shared = shared_profile(targets)
    far = profile_at((1000.0, 1000.0), shared, targets)
    assert _values(far) == pytest.approx(_values(shared), abs=1e-12)


def test_huge_k_gives_shared_profile() -> None:
    targets = _control_targets()
    shared = shared_profile(targets)
    at = profile_at((0.0, 103.0), shared, targets, k=1e15)
    assert _values(at) == pytest.approx(_values(shared), abs=1e-9)


def test_single_throw_target_uses_shared_covariance() -> None:
    targets = _control_targets()
    shared = shared_profile(targets)
    point = target_center("D20")
    with_single = dict(targets)
    with_single["D20"] = (1, Profile((40.0, 0.0), None))
    at = profile_at(point, shared, with_single)
    base = profile_at(point, shared, targets)
    # Waga dotychczasowych składników w tym punkcie: k + Σ n_j · K_j.
    weight = K_DEFAULT + sum(
        n * math.exp(-(math.dist(point, target_center(t)) ** 2) / (2 * H_DEFAULT_MM**2))
        for t, (n, _) in targets.items()
    )
    # Nowy cel: n = 1, K = 1 w jego środku; kowariancję zastępuje wspólna.
    expected_shift = (np.array(base.shift) * weight + np.array([40.0, 0.0])) / (weight + 1)
    expected_cov = (np.array(base.cov) * weight + np.array(shared.cov)) / (weight + 1)
    assert at.shift == pytest.approx(tuple(expected_shift), abs=1e-9)
    assert at.cov == pytest.approx(tuple(expected_cov), abs=1e-9)


def _lipschitz(targets: dict[str, tuple[int, Profile]], shared: Profile) -> float:
    """Ograniczenie |dprofil/dp| ≤ Σ n_j · D / (k · h · √e) dla każdej składowej."""
    values = [_values(shared)] + [_values(p) for _, p in targets.values()]
    spread = max(float(np.max(np.abs(a - b))) for a in values for b in values)
    total = sum(n for n, _ in targets.values())
    return total * spread / (K_DEFAULT * H_DEFAULT_MM * math.sqrt(math.e))


coord = st.floats(-200, 200, allow_nan=False)
step = st.floats(-1, 1, allow_nan=False)


@given(coord, coord, step, step)
def test_small_change_of_aim_gives_small_change_of_profile(
    x: float, y: float, dx: float, dy: float
) -> None:
    targets = _control_targets()
    shared = shared_profile(targets)
    bound = _lipschitz(targets, shared) * math.hypot(dx, dy)
    a = _values(profile_at((x, y), shared, targets))
    b = _values(profile_at((x + dx, y + dy), shared, targets))
    assert np.all(np.abs(a - b) <= bound + 1e-9)


def test_no_jump_at_field_boundaries() -> None:
    targets = _control_targets()
    shared = shared_profile(targets)
    eps = 1e-6
    for r in (15.9, 99.0, 107.0, 162.0, 170.0):
        angle = math.radians(9.0)  # granica sektorów 20 i 1
        for dr, da in ((eps, 0.0), (0.0, eps)):
            inside = (r * math.sin(angle), r * math.cos(angle))
            outside = ((r + dr) * math.sin(angle + da), (r + dr) * math.cos(angle + da))
            a = _values(profile_at(inside, shared, targets))
            b = _values(profile_at(outside, shared, targets))
            assert (
                np.max(np.abs(a - b))
                <= _lipschitz(targets, shared) * math.dist(inside, outside) + 1e-12
            )
