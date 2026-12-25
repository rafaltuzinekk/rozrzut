"""Przedziały i profil ostrożny aplikacji: usuwanie po jednym podejściu (docs/SPEC.md)."""

import json
import math
from pathlib import Path

import pytest
from test_estimate import MISS, X, around, make_series

from rozrzut.profile import (
    PlayerProfile,
    Profile,
    ProfileCI,
    cautious_profile,
    estimate_profile,
    series_circle,
    series_circles,
)
from rozrzut.throws import Series

SHARED = Path(__file__).resolve().parents[2] / "shared"
CASES = json.loads((SHARED / "control" / "profile_ci.json").read_text(encoding="utf-8"))["cases"]
PARAMETERS = ("shift_x", "shift_y", "sd_x", "sd_y", "corr")


def jackknife(series: list[Series]) -> PlayerProfile:
    return estimate_profile(series, intervals="jackknife")


def one_visit_in_five_targets() -> list[Series]:
    targets = ("T20", "T19", "BULL", "D16", "D20")
    return [make_series(t, t, around(t, 3, seed)) for seed, t in enumerate(targets)]


def check(profile: Profile, ci: ProfileCI | None, expected: dict, tolerance: float) -> None:
    assert ci is not None
    values = (*profile.shift, *profile.sd, profile.corr)
    for name, value in zip(PARAMETERS, values, strict=True):
        interval = getattr(ci, name)
        found = {"value": value, "low": interval.low, "high": interval.high}
        assert found == pytest.approx(expected[name], abs=tolerance), name


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_control_values(case: dict) -> None:
    visits = case["visits_by_target"]
    series = [make_series(t, t, [d for visit in vs for d in visit]) for t, vs in visits.items()]
    result = jackknife(series)
    expected, tolerance = case["expected"], case["tolerance"]
    assert result.targets.keys() == expected["targets"].keys()
    for target, values in expected["targets"].items():
        found = result.targets[target]
        assert (found.n, found.n_visits) == (values["n"], values["visits"])
        assert found.profile is not None
        check(found.profile, found.ci, values, tolerance)
    check(result.shared, result.shared_ci, expected["shared"], tolerance)
    cautious = result.cautious()
    assert cautious.shift == pytest.approx(expected["cautious"]["shift"], abs=tolerance)
    assert cautious.cov == pytest.approx(expected["cautious"]["cov"], abs=tolerance)


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_circle_control_values(case: dict) -> None:
    for target, visits in case["visits_by_target"].items():
        series = make_series(target, target, [dart for visit in visits for dart in visit])
        circle = series_circle(series)
        assert circle is not None and circle.ci is not None
        found = {"value": circle.value, "low": circle.ci.low, "high": circle.ci.high}
        wanted = case["expected"]["targets"][target]["circle"]
        assert found == pytest.approx(wanted, abs=case["tolerance"]), target


def test_circle_needs_fifteen_throws_without_bounced() -> None:
    fourteen = make_series("a", "T20", [*around("T20", 14, 1), X, X])
    fifteen = make_series("b", "T20", [*around("T20", 12, 2), MISS, MISS, MISS, X])
    assert series_circle(fourteen) is not None
    assert series_circles([fourteen, fifteen]).keys() == {"b"}


def test_circle_without_interval() -> None:
    point = make_series("a", "BULL", [(3.0, 4.0)] * 15)
    line = make_series("b", "BULL", [(3.0, float(i)) for i in range(15)])
    one_visit = make_series("c", "BULL", around("BULL", 3, 1))
    circles = [series_circle(series) for series in (point, line, one_visit)]
    assert all(circle is not None and circle.ci is None for circle in circles)
    assert circles[0].value == 0.0
    # Rozrzut tylko w pionie: 15 kolejnych liczb ma wariancję 20.
    assert circles[1].value == pytest.approx(3 * math.sqrt(10))


def test_no_circle_without_spread() -> None:
    misses = make_series("a", "D3", [MISS] * 15)
    assert series_circle(misses) is None
    assert series_circles([misses]) == {}
    assert series_circle(make_series("b", "D3", [X, X])) is None
    assert series_circle(make_series("c", "D3", around("D3", 1, 1))) is None


def test_cautious_profile_keeps_size_and_moves_shape_to_circle() -> None:
    shared = Profile((10.0, -4.0), (400.0, 90.0, 1000.0))
    cautious = cautious_profile(shared, 15, 1)
    assert cautious.shift == pytest.approx((5.0, -2.0))
    assert cautious.cov is not None
    xx, xy, yy = cautious.cov
    assert xx + yy == pytest.approx(1400.0)
    assert xy == pytest.approx(90.0 * 14 / 29)
    many = cautious_profile(shared, 10**7, 5)
    assert many.cov == pytest.approx(shared.cov, rel=1e-5)


def test_one_visit_per_target_gives_no_interval_but_a_profile() -> None:
    result = jackknife(one_visit_in_five_targets())
    assert result.shared_ci is None
    assert all(tp.ci is None for tp in result.targets.values())
    assert any("żaden cel nie ma przedziału" in w for w in result.warnings)
    assert result.shared.cov is not None
    assert result.cautious().cov is not None


def test_target_with_one_visit_is_named_and_does_not_change_degrees_of_freedom() -> None:
    long = make_series("a", "T20", around("T20", 30, 1))
    result = jackknife([long, make_series("b", "D16", around("D16", 3, 2))])
    assert result.targets["D16"].ci is None
    assert result.shared_ci is not None
    assert any("D16" in w for w in result.warnings)


def test_target_that_loses_spread_does_not_count_as_a_visit() -> None:
    # W T19 każde podejście ma jedną lotkę z pozycją: bez jednego nie ma rozrzutu.
    long = make_series("a", "T20", around("T20", 9, 1))
    points = around("T19", 2, 3)
    sparse = make_series("b", "T19", [points[0], X, X, points[1], X, X])
    result = jackknife([long, sparse])
    assert result.targets["T19"].ci is None
    assert result.targets["T19"].profile is not None
    assert result.shared_ci is not None
    # 3 podejścia w T20: t(0,975; 2) = 4,303. Z podejściami T19 byłyby 3 stopnie i 3,182.
    own = result.targets["T20"].ci
    assert own is not None
    ratio = (result.shared_ci.shift_x.high - result.shared_ci.shift_x.low) / (
        own.shift_x.high - own.shift_x.low
    )
    assert ratio == pytest.approx(9 / 11)


def test_target_without_profile_after_one_visit_has_no_interval() -> None:
    points = around("D20", 4, 5)
    series = make_series("a", "D20", [*points[:2], MISS, *points[2:], MISS])
    result = jackknife([series])
    assert result.targets["D20"].profile is not None
    assert result.targets["D20"].ci is None
    assert result.shared_ci is None


def test_identical_visits_do_not_measure_uncertainty() -> None:
    visit = around("BULL", 3, 7)
    result = jackknife([make_series("a", "BULL", visit * 3)])
    assert result.targets["BULL"].ci is None
    assert result.shared_ci is None


def test_two_different_points_leave_correlation_unknown() -> None:
    # Każde podejście to dwa punkty, więc bez jednego korelacja to zawsze ±1.
    darts = [(0.0, 0.0), (4.0, 5.0), X, (1.0, 9.0), (8.0, 21.0), X]
    ci = jackknife([make_series("a", "BULL", darts)]).targets["BULL"].ci
    assert ci is not None
    assert (ci.corr.low, ci.corr.high) == (-1.0, 1.0)
    assert math.isfinite(ci.sd_x.high)


def test_unknown_interval_method_is_an_error() -> None:
    with pytest.raises(ValueError, match="bootstrap"):
        estimate_profile([make_series("a", "BULL", around("BULL", 6, 1))], intervals="inna")
