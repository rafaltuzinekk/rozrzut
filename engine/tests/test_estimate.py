"""Profil gracza z serii rzutów: bootstrap po podejściach, odsetek X i przypadki brzegowe."""

import json
import math
from datetime import date
from pathlib import Path

import numpy as np
import pytest

from rozrzut import profile as profile_module
from rozrzut.board import R_DOUBLE_OUTER, segment_at, target_center
from rozrzut.profile import (
    PlayerProfile,
    ProfileError,
    estimate_profile,
    profile_at,
    shared_profile,
    target_profile,
)
from rozrzut.throws import Series, Throw

SHARED = Path(__file__).resolve().parents[2] / "shared"
CONTROL = json.loads((SHARED / "control" / "profile.json").read_text(encoding="utf-8"))
COORDS = CONTROL["coordinates"]
CENSORED = CONTROL["censored"]
TOL = COORDS["tolerance"]
N_BOOT = 200

X = "X"  # lotka odbita
MISS = "0"  # pudło poza tarczą, bez pozycji


def make_series(session_id: str, target: str, darts: list) -> Series:
    """Seria z listy lotek: (x, y), "X" albo "0"; kolejne trójki to podejścia."""
    tx, ty = target_center(target)
    throws = []
    for i, dart in enumerate(darts):
        if dart in (X, MISS):
            x = y = None
            segment = dart
        else:
            x, y = float(dart[0]), float(dart[1])
            segment = segment_at(x, y)
        throws.append(
            Throw(
                session_id=session_id,
                target=target,
                target_x_mm=round(tx, 2),
                target_y_mm=round(ty, 2),
                throw_no=i + 1,
                visit=i // 3 + 1,
                dart=i % 3 + 1,
                x_mm=x,
                y_mm=y,
                segment=segment,
                time=date(2026, 12, 21),
                line=i + 2,
            )
        )
    return Series(session_id, target, None, tuple(throws), "test")


def control_series() -> list[Series]:
    return [make_series(f"s-{t}", t, pts) for t, pts in COORDS["throws"].items()]


def censored_series() -> Series:
    darts = [tuple(p) for p in CENSORED["throws"]] + [MISS] * CENSORED["misses_without_position"]
    return make_series("s-cens", CENSORED["target"], darts)


def around(target: str, n: int, seed: int, sd: float = 15.0) -> list[tuple[float, float]]:
    rng = np.random.default_rng(seed)
    cx, cy = target_center(target)
    return [(cx + dx, cy + dy) for dx, dy in rng.normal(0, sd, size=(n, 2))]


# --- zgodność z profilami ze współrzędnych ---------------------------------------------------


def test_estimate_matches_control_profiles() -> None:
    result = estimate_profile(control_series(), n_boot=0)
    assert isinstance(result, PlayerProfile)
    for target, expected in COORDS["targets"].items():
        tp = result.targets[target]
        assert tp.n == tp.n_positioned == expected["n"]
        assert tp.method == "moments"
        assert tp.profile.shift == pytest.approx(tuple(expected["shift"]), abs=TOL)
        assert tp.profile.cov == pytest.approx(tuple(expected["cov"]), abs=TOL)
    assert result.shared.shift == pytest.approx(tuple(COORDS["shared"]["shift"]), abs=TOL)
    assert result.shared.cov == pytest.approx(tuple(COORDS["shared"]["cov"]), abs=TOL)
    for case in COORDS["at_point"]:
        at = result.at(tuple(case["point"]))
        assert at.shift == pytest.approx(tuple(case["shift"]), abs=TOL)
        assert at.cov == pytest.approx(tuple(case["cov"]), abs=TOL)


def test_series_of_one_target_are_pooled() -> None:
    pts = COORDS["throws"]["D16"]
    split = [make_series("a", "D16", pts[:6]), make_series("b", "D16", pts[6:])]
    result = estimate_profile(split, n_boot=0)
    expected = COORDS["targets"]["D16"]
    assert result.targets["D16"].n == 15
    assert result.targets["D16"].n_visits == 5
    assert result.targets["D16"].profile.cov == pytest.approx(tuple(expected["cov"]), abs=TOL)


# --- n_j z pudłami bez pozycji ---------------------------------------------------------------


def test_n_includes_misses_in_shared_and_at_point() -> None:
    bull = make_series("s-bull", "BULL", COORDS["throws"]["BULL"])
    result = estimate_profile([censored_series(), bull], n_boot=0)
    t20 = result.targets["T20"]
    assert t20.method == "censored_ml"
    assert (t20.n_positioned, t20.n_censored, t20.n) == (57, 3, 60)
    points = np.array(CENSORED["throws"])
    corrected = target_profile("T20", points, n_censored=3)
    assert t20.profile.cov == pytest.approx(corrected.cov, rel=1e-9)
    inputs = {"T20": (60, t20.profile), "BULL": (12, result.targets["BULL"].profile)}
    shared = shared_profile(inputs)
    assert result.shared.cov == pytest.approx(shared.cov, rel=1e-12)
    expected_x = (60 * t20.profile.shift[0] + 12 * inputs["BULL"][1].shift[0]) / 72
    assert result.shared.shift[0] == pytest.approx(expected_x, abs=1e-12)
    point = (0.0, 103.0)
    assert result.at(point).cov == pytest.approx(profile_at(point, shared, inputs).cov, rel=1e-12)


def test_miss_with_position_is_a_normal_throw() -> None:
    darts = around("BULL", 12, 1) + [(0.0, 200.0)]
    result = estimate_profile([make_series("s", "BULL", darts)], n_boot=0)
    tp = result.targets["BULL"]
    assert segment_at(0.0, 200.0) == "0" and R_DOUBLE_OUTER < 200.0
    assert (tp.n_positioned, tp.n_censored, tp.method) == (13, 0, "moments")


# --- odsetek X -------------------------------------------------------------------------------


def _has_bounced_warning(warnings: tuple[str, ...]) -> bool:
    return any("odbit" in w for w in warnings)


def test_bounced_share_counts_all_thrown_darts_including_misses() -> None:
    # 1 X, 2 pudła bez pozycji, 17 z pozycją: 1/20 = 5%, bez ostrzeżenia.
    # Gdyby pudła pominąć w mianowniku, byłoby 1/18 > 5%.
    darts = around("BULL", 17, 2) + [X, MISS, MISS]
    result = estimate_profile([make_series("s", "BULL", darts)], n_boot=0)
    tp = result.targets["BULL"]
    assert tp.bounced_share == pytest.approx(0.05)
    assert result.bounced_share == pytest.approx(0.05)
    assert not _has_bounced_warning(tp.warnings)
    assert not _has_bounced_warning(result.warnings)


def test_bounced_warning_per_target_and_overall() -> None:
    a = make_series("a", "BULL", around("BULL", 20, 3) + [X])  # 1/21, bez ostrzeżenia
    b = make_series("b", "T20", around("T20", 18, 4) + [X, X])  # 2/20 = 10%
    result = estimate_profile([a, b], n_boot=0)
    assert not _has_bounced_warning(result.targets["BULL"].warnings)
    assert _has_bounced_warning(result.targets["T20"].warnings)
    assert result.bounced_share == pytest.approx(3 / 41)
    assert _has_bounced_warning(result.warnings)


def test_bounced_warning_for_target_but_not_overall() -> None:
    a = make_series("a", "BULL", around("BULL", 40, 5))
    b = make_series("b", "T20", around("T20", 18, 6) + [X, X])  # 10% w celu, 2/60 w całości
    result = estimate_profile([a, b], n_boot=0)
    assert _has_bounced_warning(result.targets["T20"].warnings)
    assert result.bounced_share == pytest.approx(2 / 60)
    assert not _has_bounced_warning(result.warnings)


# --- przypadki brzegowe ----------------------------------------------------------------------


def test_target_with_one_throw_moves_shift_and_uses_shared_covariance() -> None:
    cx, cy = target_center("D20")
    result = estimate_profile(
        control_series() + [make_series("d", "D20", [(cx + 5.0, cy)])], n_boot=N_BOOT
    )
    tp = result.targets["D20"]
    assert tp.profile.cov is None
    assert tp.ci is None
    assert any("1 lotk" in w for w in tp.warnings)
    assert result.shared.cov == pytest.approx(tuple(COORDS["shared"]["cov"]), abs=TOL)
    inputs = {t: (r.n, r.profile) for t, r in result.targets.items()}
    expected = profile_at(target_center("D20"), result.shared, inputs)
    assert result.at(target_center("D20")) == expected


def test_target_with_two_throws_has_covariance_and_warning() -> None:
    result = estimate_profile(
        control_series() + [make_series("d", "D20", around("D20", 2, 7))], n_boot=0
    )
    tp = result.targets["D20"]
    assert tp.profile.cov is not None
    assert any("2 lotk" in w for w in tp.warnings)


def test_misses_with_too_few_positioned_throws_give_no_profile() -> None:
    result = estimate_profile(
        control_series() + [make_series("d", "D20", around("D20", 2, 8) + [MISS, MISS])],
        n_boot=0,
    )
    tp = result.targets["D20"]
    assert tp.profile is None
    assert tp.n_censored == 2
    assert any("2 pud" in w for w in tp.warnings)
    assert result.shared.cov == pytest.approx(tuple(COORDS["shared"]["cov"]), abs=TOL)


def test_single_target_shared_equals_target() -> None:
    result = estimate_profile([make_series("s", "T20", COORDS["throws"]["T20"])], n_boot=0)
    tp = result.targets["T20"].profile
    assert result.shared.shift == pytest.approx(tp.shift, abs=1e-12)
    assert result.shared.cov == pytest.approx(tp.cov, abs=1e-12)
    assert result.at((100.0, -50.0)).cov == pytest.approx(tp.cov, abs=1e-9)


def test_all_throws_in_one_point() -> None:
    result = estimate_profile([make_series("s", "T20", [(0.0, 103.0)] * 6)], n_boot=N_BOOT)
    tp = result.targets["T20"]
    assert tp.profile.cov == (0.0, 0.0, 0.0)
    assert tp.profile.corr == 0.0
    assert any("zerowy rozrzut" in w for w in tp.warnings)


def test_target_with_only_bounced_darts() -> None:
    result = estimate_profile(control_series() + [make_series("x", "D20", [X] * 6)], n_boot=0)
    tp = result.targets["D20"]
    assert tp.profile is None
    assert tp.n_bounced == 6
    assert tp.bounced_share == 1.0
    assert _has_bounced_warning(tp.warnings)


def test_target_with_only_misses() -> None:
    result = estimate_profile(control_series() + [make_series("m", "D20", [MISS] * 6)], n_boot=0)
    tp = result.targets["D20"]
    assert tp.profile is None
    assert tp.n_censored == 6
    assert any("same pudła" in w for w in tp.warnings)


@pytest.mark.parametrize(
    "series",
    [[], [make_series("x", "T20", [X] * 3)], [make_series("m", "T20", [MISS] * 3)]],
    ids=["pusto", "same X", "same pudła"],
)
def test_no_data(series: list[Series]) -> None:
    with pytest.raises(ProfileError, match="brak"):
        estimate_profile(series, n_boot=0)


def test_several_targets_with_one_throw_each() -> None:
    series = [make_series(t, t, around(t, 1, i)) for i, t in enumerate(("T20", "D16", "BULL"))]
    with pytest.raises(ProfileError, match="co najmniej 2 lotki z pozycją w jednym celu"):
        estimate_profile(series, n_boot=0)


# --- bootstrap -------------------------------------------------------------------------------


def test_resample_takes_whole_visits_within_each_target() -> None:
    visits = {"T20": ["t1", "t2", "t3"], "BULL": ["b1", "b2"]}
    rng = np.random.default_rng(0)
    for _ in range(50):
        sample = profile_module._resample(rng, visits)
        assert set(sample) == set(visits)
        for target, chosen in sample.items():
            assert len(chosen) == len(visits[target])
            assert set(chosen) <= set(visits[target])


def test_bootstrap_is_reproducible_and_depends_on_seed() -> None:
    a = estimate_profile(control_series(), n_boot=N_BOOT, seed=1)
    b = estimate_profile(control_series(), n_boot=N_BOOT, seed=1)
    c = estimate_profile(control_series(), n_boot=N_BOOT, seed=2)
    assert a.shared_ci == b.shared_ci
    assert a.targets["T20"].ci == b.targets["T20"].ci
    assert a.shared_ci != c.shared_ci


def test_intervals_contain_estimates() -> None:
    result = estimate_profile(control_series(), n_boot=N_BOOT)
    cases = [(result.shared, result.shared_ci)] + [
        (tp.profile, tp.ci) for tp in result.targets.values()
    ]
    for profile, ci in cases:
        assert ci is not None
        values = (*profile.shift, *profile.sd, profile.corr)
        intervals = (ci.shift_x, ci.shift_y, ci.sd_x, ci.sd_y, ci.corr)
        for value, interval in zip(values, intervals, strict=True):
            assert interval.low <= value <= interval.high


def test_default_bootstrap_settings() -> None:
    assert profile_module.N_BOOT == 2000
    assert profile_module.BOUNCED_WARNING_SHARE == 0.05


def test_target_with_one_visit_has_no_interval() -> None:
    result = estimate_profile(
        control_series() + [make_series("d", "D20", around("D20", 3, 9))], n_boot=N_BOOT
    )
    assert result.targets["D20"].ci is None
    assert result.targets["T20"].ci is not None


def test_bootstrap_redraws_samples_without_covariance() -> None:
    p1, p2 = around("D20", 2, 10)
    # Trzy podejścia, lotki z pozycją tylko w dwóch: ok. 1/4 losowań daje < 2 lotek z pozycją.
    d20 = make_series("d", "D20", [p1, X, X, X, X, X, p2, X, X])
    series = control_series() + [d20]
    a = estimate_profile(series, n_boot=N_BOOT, seed=5)
    b = estimate_profile(series, n_boot=N_BOOT, seed=5)
    redraw = [w for w in a.warnings if "powtórzono" in w]
    assert len(redraw) == 1
    count = int(redraw[0].split("powtórzono ")[1].split()[0])
    assert 0 < count < N_BOOT
    assert a.targets["D20"].ci is not None
    assert a.targets["D20"].ci == b.targets["D20"].ci
    assert a.warnings == b.warnings


def test_bootstrap_gives_up_when_samples_keep_failing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(profile_module, "_replicate", lambda *args, **kwargs: None)
    with pytest.raises(ProfileError, match="bootstrap"):
        estimate_profile(control_series(), n_boot=20)


def test_bootstrap_with_misses_uses_max_likelihood() -> None:
    bull = make_series("s-bull", "BULL", COORDS["throws"]["BULL"])
    result = estimate_profile([censored_series(), bull], n_boot=20)
    ci = result.targets["T20"].ci
    assert ci is not None
    assert ci.sd_x.low < result.targets["T20"].profile.sd[0] < ci.sd_x.high
    assert all(math.isfinite(v) for v in (ci.sd_y.low, ci.sd_y.high))
