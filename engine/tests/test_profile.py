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
    censored_ml,
    profile_at,
    profiles_at,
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


@pytest.mark.parametrize("target", ["BULL", "T20", "T19"])
@pytest.mark.parametrize("n", [3, 7, 10, 30])
def test_identical_throws_give_exactly_zero_spread(target: str, n: int) -> None:
    # (3,3; 101,7) nie ma dokładnego zapisu binarnego, więc średnia zostawia szum rzędu 1e-15.
    p = target_profile(target, [(3.3, 101.7)] * n)
    assert p.cov == (0.0, 0.0, 0.0)
    assert p.corr == 0.0


def test_identical_coordinate_gives_zero_spread_on_that_axis() -> None:
    p = target_profile("T19", [(3.3, 90.0), (3.3, 101.7), (3.3, 97.1)])
    assert p.sd[0] == 0.0 and p.sd[1] > 1.0
    assert p.corr == 0.0


def test_correlation_never_exceeds_one() -> None:
    assert Profile((0.0, 0.0), (0.1, 0.1 + 1e-16, 0.1)).corr <= 1.0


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


# --- profil w wielu punktach naraz ---------------------------------------------------------


def _assert_same_as_profile_at(
    points: np.ndarray, shared: Profile, targets: dict, **params: float
) -> None:
    shifts, covs = profiles_at(points, shared, targets, **params)
    assert shifts.shape == (len(points), 2)
    assert covs.shape == (len(points), 2, 2)
    for point, shift, cov in zip(points, shifts, covs, strict=True):
        single = profile_at((point[0], point[1]), shared, targets, **params)
        assert tuple(shift) == pytest.approx(single.shift, abs=1e-9)
        assert np.max(np.abs(cov - single.matrix())) <= 1e-9


@given(st.lists(st.tuples(coord, coord), min_size=1, max_size=5), st.floats(0.1, 500))
def test_profiles_at_equals_profile_at(points: list[tuple[float, float]], k: float) -> None:
    targets = _control_targets()
    targets["D20"] = (1, Profile((40.0, 0.0), None))
    _assert_same_as_profile_at(np.array(points), shared_profile(targets), targets, k=k, h=25.0)


def test_profiles_at_uses_the_same_defaults() -> None:
    targets = _control_targets()
    points = np.array([target_center(t) for t in ("BULL", "T20", "D16", "D20")])
    _assert_same_as_profile_at(points, shared_profile(targets), targets)


def test_profiles_at_without_targets_is_shared() -> None:
    shared = Profile.from_sd((4.0, -7.0), (19.0, 26.0), 0.3)
    _assert_same_as_profile_at(np.array([[0.0, 0.0], [10.0, 160.0]]), shared, {})


def test_profiles_at_rejects_invalid_input() -> None:
    shared = Profile.from_sd((0.0, 0.0), (20.0, 20.0), 0.0)
    point = np.zeros((1, 2))
    with pytest.raises(ProfileError):
        profiles_at(point, Profile((0.0, 0.0), None), {})
    with pytest.raises(ProfileError):
        profiles_at(point, shared, {}, k=0.0)
    with pytest.raises(ValueError):
        profiles_at(point, shared, {}, k=-1.0)
    with pytest.raises(ValueError):
        profiles_at(point, shared, {}, h=0.0)
    for bad in (np.zeros(2), np.zeros((2, 3)), np.array([[math.nan, 0.0]])):
        with pytest.raises(ValueError):
            profiles_at(bad, shared, {})


# --- ucięte pudła: największa wiarygodność -------------------------------------------------

CENSORED = CONTROL["censored"]


def test_control_censored_max_likelihood() -> None:
    expected = CENSORED["max_likelihood"]
    assert CENSORED["board_edge_mm"] == 225.5
    ml = censored_ml(
        CENSORED["target"], np.array(CENSORED["throws"]), CENSORED["misses_without_position"]
    )
    assert ml.shift == pytest.approx(tuple(expected["shift"]), abs=CENSORED["tolerance_shift_mm"])
    assert ml.sd == pytest.approx(tuple(expected["sd"]), abs=CENSORED["tolerance_sd_mm"])
    # Plik podaje korelację z dokładnością 0,001.
    assert ml.corr == pytest.approx(expected["corr"], abs=1e-3)


def test_target_profile_with_misses_applies_small_sample_correction() -> None:
    points = np.array(CENSORED["throws"])
    misses = CENSORED["misses_without_position"]
    n = len(points) + misses
    ml = censored_ml(CENSORED["target"], points, misses)
    corrected = target_profile(CENSORED["target"], points, n_censored=misses)
    assert corrected.shift == pytest.approx(ml.shift, abs=1e-12)
    assert corrected.cov == pytest.approx(tuple(v * n / (n - 1) for v in ml.cov), rel=1e-12)


@pytest.mark.parametrize("target", sorted(COORDS["throws"]))
def test_max_likelihood_without_misses_matches_formulas(target: str) -> None:
    points = np.array(COORDS["throws"][target])
    n = len(points)
    ml = censored_ml(target, points, 0)
    corrected = Profile(ml.shift, tuple(v * n / (n - 1) for v in ml.cov))
    formulas = target_profile(target, points)
    assert corrected.shift == pytest.approx(formulas.shift, abs=1e-3)
    assert corrected.sd == pytest.approx(formulas.sd, abs=1e-3)
    assert corrected.corr == pytest.approx(formulas.corr, abs=1e-4)


def test_miss_without_position_is_not_a_point_at_zero() -> None:
    points = np.array(CENSORED["throws"])
    with_miss = target_profile("T20", points, n_censored=1)
    with_zero = target_profile("T20", np.vstack([points, [0.0, 0.0]]))
    without = target_profile("T20", points)
    # Pudło poza tarczą poszerza rozrzut, punkt (0, 0) przesuwa średnią w dół.
    assert with_miss.sd[0] > without.sd[0] and with_miss.sd[1] > without.sd[1]
    assert with_zero.shift[1] < without.shift[1]
    assert with_miss.shift != pytest.approx(with_zero.shift, abs=0.1)


def test_misses_need_three_throws_with_position() -> None:
    points = np.array(CENSORED["throws"][:2])
    with pytest.raises(ProfileError, match="pud"):
        target_profile("T20", points, n_censored=1)


def test_max_likelihood_beats_dropping_misses() -> None:
    """Przy ok. 10% lotek poza tarczą ML trafia bliżej prawdziwego rozrzutu niż pominięcie pudeł."""
    from rozrzut.board import R_BOARD_EDGE

    rng = np.random.default_rng(31337)
    true_sd = 105.0
    errors_ml, errors_drop = [], []
    for _ in range(15):
        points = rng.normal(0.0, true_sd, size=(300, 2))
        on_board = np.hypot(points[:, 0], points[:, 1]) <= R_BOARD_EDGE
        kept, misses = points[on_board], int((~on_board).sum())
        assert misses > 0
        errors_ml.append(np.array(target_profile("BULL", kept, n_censored=misses).sd) - true_sd)
        errors_drop.append(np.array(target_profile("BULL", kept).sd) - true_sd)
    rmse_ml = np.sqrt((np.array(errors_ml) ** 2).mean(axis=0))
    rmse_drop = np.sqrt((np.array(errors_drop) ** 2).mean(axis=0))
    assert np.all(rmse_ml < rmse_drop), (rmse_ml, rmse_drop)


def test_miss_is_not_ignored_when_the_group_is_tight() -> None:
    # Przy rozrzucie ok. 2 mm P(r > 225,5) jest mniejsze niż najmniejsza liczba zmiennoprzecinkowa,
    # więc start z samych momentów nie widzi pudła.
    points = np.random.default_rng(2).normal(0.0, 2.0, size=(6, 2))
    assert max(target_profile("BULL", points).sd) < 3.0
    with_miss = censored_ml("BULL", points, 1)
    assert max(with_miss.sd) > 40.0


def test_flat_group_with_miss_stays_within_bounds() -> None:
    # Prawie ta sama wysokość lotek: bez ograniczeń jedno dopasowanie trwało 44 s.
    p = censored_ml("T20", [(-30.0, 103.0), (5.0, 103.1), (28.0, 103.0)], 1)
    assert p.sd[1] == pytest.approx(2.0)
    assert p.sd[0] <= 300.0
    assert abs(p.corr) <= 0.9 + 1e-9
