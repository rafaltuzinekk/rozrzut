"""Diagnostyka: rozkład t, wspólne ν, strata na decyzji, zgodność i zależność lotek."""

import math
from dataclasses import replace
from datetime import date

import numpy as np
import pytest
from scipy import stats

from rozrzut.aim import expected_points
from rozrzut.board import R_BOARD_EDGE, segment_at, segment_score, target_center
from rozrzut.diagnostics import (
    VisitBootstrap,
    aim_advantage,
    decision_loss,
    expected_points_t,
    fit_common_nu,
    fit_t,
    mahalanobis_sq,
    model_agreement,
    observations,
    qq_band,
    simulate_null_lr,
    t_outside_probability,
    t_segment_probabilities,
    thrown_average,
    visit_correlation,
    with_enough_throws,
    without_throws,
    without_unplaced_misses,
)
from rozrzut.fields import SEGMENT_ORDER, outside_probability, segment_probabilities
from rozrzut.profile import Profile, ProfileError, censored_ml, estimate_profile, shared_profile
from rozrzut.throws import Series, Throw

SHAPE = Profile.from_sd((-9.0, 4.0), (26.0, 35.0), 0.1)
SCORES = np.array([segment_score(name) for name in SEGMENT_ORDER], dtype=float)


def t_sample(rng: np.random.Generator, n: int, nu: float, profile: Profile = SHAPE) -> np.ndarray:
    """Próbka z t-Studenta 2D wprost z definicji: Z / √(χ²/ν), bez kodu z diagnostics."""
    z = rng.multivariate_normal((0.0, 0.0), profile.matrix(), n)
    scale = 1.0 if math.isinf(nu) else np.sqrt(rng.chisquare(nu, n) / nu)[:, None]
    return np.array(profile.shift) + z / scale


def to_series(target: str, points: np.ndarray, sid: str = "s1") -> Series:
    """Seria z punktów w mm od środka tarczy; dalej niż krawędź to pudło bez pozycji."""
    cx, cy = target_center(target)
    throws = []
    for n, (x, y) in enumerate(points, start=1):
        on_board = math.hypot(x, y) <= R_BOARD_EDGE
        throws.append(
            Throw(
                sid,
                target,
                cx,
                cy,
                n,
                (n - 1) // 3 + 1,
                (n - 1) % 3 + 1,
                float(x) if on_board else None,
                float(y) if on_board else None,
                segment_at(x, y) if on_board else "0",
                date(2026, 12, 20),
                line=n + 1,
            )
        )
    return Series(sid, target, None, tuple(throws), "test")


def sample_series(
    rng: np.random.Generator,
    n: int,
    nu: float,
    targets: tuple[str, ...],
    profile: Profile = SHAPE,
) -> list[Series]:
    return [
        to_series(t, t_sample(rng, n, nu, profile) + np.array(target_center(t)), f"s{i}")
        for i, t in enumerate(targets, start=1)
    ]


# --- wybór lotek ----------------------------------------------------------------------------


def test_without_unplaced_misses_keeps_positioned_zero_and_bounces() -> None:
    points = np.array([(0.0, 103.0), (0.0, 180.0), (0.0, 240.0)])
    series = to_series("T20", points)
    (kept,) = without_unplaced_misses([series])
    assert [(t.throw_no, t.segment) for t in kept.throws] == [(1, "T20"), (2, "0")]


def test_without_throws_removes_only_named() -> None:
    series = to_series("T20", np.array([(0.0, 103.0)] * 4))
    (kept,) = without_throws([series], {("s1", 3), ("s2", 1)})
    assert [t.throw_no for t in kept.throws] == [1, 2, 4]


def test_without_throws_leaves_other_series_of_the_same_target() -> None:
    points = np.array([(0.0, 103.0)] * 4)
    first, second = without_throws(
        [to_series("T20", points, "s1"), to_series("T20", points, "s6")], {("s1", 3)}
    )
    assert [t.throw_no for t in first.throws] == [1, 2, 4]
    assert [t.throw_no for t in second.throws] == [1, 2, 3, 4]


def test_with_enough_throws_drops_only_targets_without_a_fit() -> None:
    good = to_series("T20", np.array([(0.0, 103.0), (5.0, 90.0), (-9.0, 110.0)]), "s1")
    misses = to_series("D20", np.array([(0.0, 240.0)] * 3), "s2")
    single = to_series("T19", np.array([(0.0, -103.0)]), "s3")
    # Dwie serie w jeden cel liczą się razem: 1 + 2 lotki z pozycją wystarczą.
    halves = [
        to_series("BULL", np.array([(0.0, 1.0)]), "s4"),
        to_series("BULL", np.array([(3.0, 1.0), (0.0, 9.0)]), "s5"),
    ]
    kept = with_enough_throws([good, misses, single, *halves])
    assert [s.session_id for s in kept] == ["s1", "s4", "s5"]


def test_observations_count_misses() -> None:
    obs = observations([to_series("D20", np.array([(0.0, 166.0), (0.0, 240.0), (0.0, 230.0)]))])
    points, n_censored = obs["D20"]
    assert points.tolist() == [[0.0, 166.0]]
    assert n_censored == 2


# --- rozkład t ------------------------------------------------------------------------------


def test_fit_t_with_infinite_nu_is_normal_maximum_likelihood() -> None:
    points = t_sample(np.random.default_rng(1), 80, math.inf) + np.array(target_center("D20"))
    for n_censored in (0, 5):
        normal = censored_ml("D20", points, n_censored)
        fit = fit_t("D20", points, n_censored, math.inf)
        assert fit.profile.shift == pytest.approx(normal.shift, abs=1e-3)
        assert fit.profile.sd == pytest.approx(normal.sd, abs=1e-3)


def test_fit_t_log_likelihood_matches_scipy() -> None:
    points = t_sample(np.random.default_rng(2), 60, 4.0) + np.array(target_center("T20"))
    fit = fit_t("T20", points, 0, 4.0)
    loc = np.array(target_center("T20")) + fit.profile.shift
    expected = stats.multivariate_t(loc, fit.profile.matrix(), df=4.0).logpdf(points).sum()
    assert fit.log_lik == pytest.approx(expected, abs=1e-6)
    # Maksimum: każde małe odejście od wyniku obniża wiarygodność.
    for dx, dy, scale in [(1, 0, 1), (-1, 0, 1), (0, 1, 1), (0, -1, 1), (0, 0, 1.1), (0, 0, 0.9)]:
        other = stats.multivariate_t(loc + (dx, dy), fit.profile.matrix() * scale, df=4.0)
        assert other.logpdf(points).sum() < expected


def test_fit_t_with_misses_is_a_maximum() -> None:
    rng = np.random.default_rng(3)
    points = t_sample(rng, 100, 6.0) + np.array(target_center("D20"))
    inside = np.hypot(*points.T) <= R_BOARD_EDGE
    n_censored = int((~inside).sum())
    assert n_censored > 0
    points = points[inside]
    fit = fit_t("D20", points, n_censored, 6.0)
    center = np.array(target_center("D20"))

    def log_lik(profile: Profile) -> float:
        loc = center + profile.shift
        dist = stats.multivariate_t(loc, profile.matrix(), df=6.0)
        out = t_outside_probability(loc, profile.matrix(), 6.0, R_BOARD_EDGE)
        return dist.logpdf(points).sum() + n_censored * math.log(out)

    best = log_lik(fit.profile)
    assert fit.log_lik == pytest.approx(best, abs=1e-6)
    (sx, sy), corr, (mx, my) = fit.profile.sd, fit.profile.corr, fit.profile.shift
    neighbours = [
        Profile.from_sd((mx + 1, my), (sx, sy), corr),
        Profile.from_sd((mx, my - 1), (sx, sy), corr),
        Profile.from_sd((mx, my + 1), (sx, sy), corr),
        Profile.from_sd((mx, my), (sx * 1.05, sy), corr),
        Profile.from_sd((mx, my), (sx, sy * 1.05), corr),
        Profile.from_sd((mx, my), (sx, sy * 0.95), corr),
        Profile.from_sd((mx, my), (sx, sy), corr + 0.05),
    ]
    assert all(log_lik(p) < best for p in neighbours)


@pytest.mark.parametrize("nu", [3.0, 5.0, 14.0, 100.0])
def test_t_probabilities_sum_to_one(nu: float) -> None:
    probs = t_segment_probabilities(np.array(target_center("T20")), SHAPE.matrix(), nu)
    assert probs.sum() == pytest.approx(1.0, abs=1e-9)


def test_t_probabilities_with_huge_nu_match_normal() -> None:
    mean, cov = np.array(target_center("T19")), SHAPE.matrix()
    normal = segment_probabilities(mean, cov)
    assert t_segment_probabilities(mean, cov, 1e7) == pytest.approx(normal, abs=1e-6)
    assert t_segment_probabilities(mean, cov, math.inf) == pytest.approx(normal, abs=1e-12)
    assert t_outside_probability(mean, cov, math.inf, 200.0) == pytest.approx(
        float(outside_probability(mean, cov, 200.0)), abs=1e-12
    )


@pytest.mark.parametrize("nu", [4.0, 12.0])
def test_t_probabilities_match_simulation(nu: float) -> None:
    n = 400_000
    center = np.array(target_center("D20"))
    points = t_sample(np.random.default_rng(5), n, nu) + center
    mean = center + SHAPE.shift
    out = float(np.mean(np.hypot(*points.T) > R_BOARD_EDGE))
    exact = float(t_outside_probability(mean, SHAPE.matrix(), nu, R_BOARD_EDGE))
    assert abs(out - exact) < 4 * math.sqrt(exact * (1 - exact) / n)
    probs = t_segment_probabilities(mean, SHAPE.matrix(), nu)
    sample = points[:60_000]
    scores = np.array([segment_score(segment_at(x, y)) for x, y in sample])
    se = scores.std() / math.sqrt(len(scores))
    assert abs(scores.mean() - probs @ SCORES) < 4 * se


def mixture_outside(mean: np.ndarray, scale: np.ndarray, nu: float, radius: float) -> float:
    """To samo jako mieszanka rozkładów normalnych: kwantyle gamma na gęstej siatce."""
    x, w = np.polynomial.legendre.leggauss(80)
    v = (x + 1) / 2
    u, du = v**3 * (10 - 15 * v + 6 * v * v), 30 * v**2 * (1 - v) ** 2
    g = stats.gamma.ppf(u, nu / 2, scale=2 / nu)
    means = np.broadcast_to(mean, (g.size, 2))
    return float((w / 2 * du) @ outside_probability(means, scale / g[:, None, None], radius))


@pytest.mark.parametrize("nu", [2.0, 5.0, 14.0, 200.0])
@pytest.mark.parametrize(
    ("mean", "sd", "corr"),
    [
        ((-13.0, 164.0), (27.0, 33.0), 0.0),
        ((51.0, -130.0), (15.0, 60.0), -0.8),
        ((0.0, 0.0), (24.0, 34.0), 0.3),
        ((0.0, 215.0), (5.0, 3.0), 0.5),
        ((300.0, 0.0), (20.0, 20.0), 0.0),
    ],
)
def test_t_outside_probability_matches_mixture(
    nu: float, mean: tuple[float, float], sd: tuple[float, float], corr: float
) -> None:
    scale = Profile.from_sd((0.0, 0.0), sd, corr).matrix()
    exact = mixture_outside(np.array(mean), scale, nu, R_BOARD_EDGE)
    value = float(t_outside_probability(mean, scale, nu, R_BOARD_EDGE))
    assert value == pytest.approx(exact, abs=1e-9)


def test_t_outside_probability_of_narrow_normal_and_batch() -> None:
    means = np.array([(0.0, 224.0), (159.0, 159.0), (0.0, 0.0)])
    scale = np.broadcast_to(Profile.from_sd((0.0, 0.0), (2.0, 2.0), 0.9).matrix(), (3, 2, 2))
    together = t_outside_probability(means, scale, math.inf, R_BOARD_EDGE)
    assert together == pytest.approx(outside_probability(means, scale, R_BOARD_EDGE), abs=1e-9)
    alone = [float(t_outside_probability(m, scale[0], 6.0, R_BOARD_EDGE)) for m in means]
    assert t_outside_probability(means, scale, 6.0, R_BOARD_EDGE) == pytest.approx(alone, abs=1e-9)


# --- wspólne ν ------------------------------------------------------------------------------


def test_common_nu_recovers_heavy_tails() -> None:
    series = sample_series(np.random.default_rng(6), 300, 5.0, ("T20", "BULL"))
    result = fit_common_nu(observations(series))
    assert 3.5 < result.nu < 8.0
    assert result.lr > 20


@pytest.mark.slow
def test_common_nu_recovers_heavy_tails_with_misses() -> None:
    obs = observations(sample_series(np.random.default_rng(16), 400, 5.0, ("D20", "D16")))
    assert min(c for _, c in obs.values()) > 10
    result = fit_common_nu(obs)
    assert 3.5 < result.nu < 8.0
    assert result.lr > 20


def test_common_nu_for_normal_throws_shows_no_tails() -> None:
    series = sample_series(np.random.default_rng(7), 300, math.inf, ("T20", "BULL", "D20"))
    result = fit_common_nu(observations(series))
    assert result.lr < 4
    assert result.nu > 20


def test_common_nu_is_not_beaten_by_any_fixed_nu() -> None:
    obs = observations(sample_series(np.random.default_rng(8), 99, 8.0, ("T20", "D20")))
    result = fit_common_nu(obs)
    normal = sum(fit_t(t, p, c, math.inf).log_lik for t, (p, c) in obs.items())
    for nu in (4.0, 8.0, 20.0):
        fixed = sum(fit_t(t, p, c, nu).log_lik for t, (p, c) in obs.items())
        assert 2 * (fixed - normal) <= result.lr + 0.02


def test_null_simulation_is_repeatable_and_mostly_small() -> None:
    obs = observations(sample_series(np.random.default_rng(9), 60, math.inf, ("T20", "BULL")))
    normal = fit_common_nu(obs).normal
    values = [simulate_null_lr(obs, normal, seed=1, index=i) for i in range(20)]
    assert values[3] == simulate_null_lr(obs, normal, seed=1, index=3)
    assert len(set(values)) > 1
    assert min(values) >= 0
    # Na granicy ν = ∞ co najmniej ok. połowa losowań daje 0.
    assert np.mean(np.array(values) < 0.1) > 0.3


@pytest.mark.slow
def test_null_p_values_are_not_too_small() -> None:
    """Dane z rozkładu normalnego: p < 0,1 ma wyjść w ok. 10% przypadków, nie częściej."""
    small = 0
    runs, n_null = 60, 40
    # Tak mały rozrzut, żeby nie było pudeł: z nimi jedno losowanie trwa ponad sekundę.
    tight = Profile.from_sd((-3.0, 2.0), (13.0, 17.0), 0.1)
    for run in range(runs):
        rng = np.random.default_rng([10, run])
        obs = observations(sample_series(rng, 60, math.inf, ("T20", "BULL"), tight))
        fit = fit_common_nu(obs)
        null = [simulate_null_lr(obs, fit.normal, seed=run, index=i) for i in range(n_null)]
        p = (1 + sum(v >= fit.lr for v in null)) / (1 + n_null)
        small += p < 0.1
    # Dwumian(60; 0,1): więcej niż 13 zdarza się rzadziej niż raz na 1000.
    assert small <= 13


# --- mapa w modelu t ------------------------------------------------------------------------


def shared_inputs(profile: Profile = SHAPE) -> tuple[Profile, dict]:
    targets = {"T20": (99, profile), "D20": (99, profile)}
    return shared_profile(targets), targets


def test_expected_points_t_with_infinite_nu_match_normal() -> None:
    shared, targets = shared_inputs()
    points = [target_center("T20"), target_center("T19"), (0.0, 0.0)]
    normal = expected_points(points, shared, targets)
    assert expected_points_t(points, shared, targets, math.inf) == pytest.approx(normal, abs=1e-9)


def test_null_simulation_turns_far_throws_into_misses() -> None:
    # Szeroki rozrzut w D20: symulacja musi mieć pudła, a wynik ma być skończony.
    obs = observations(sample_series(np.random.default_rng(17), 60, math.inf, ("D20",)))
    assert obs["D20"][1] > 0
    normal = {"D20": fit_t("D20", *obs["D20"], math.inf)}
    value = simulate_null_lr(obs, normal, seed=2, index=0)
    assert math.isfinite(value) and value >= 0


def test_decision_loss_is_zero_for_the_same_model() -> None:
    shared, targets = shared_inputs()
    loss = decision_loss(shared, targets, shared, targets, math.inf)
    assert loss.points == pytest.approx(0.0, abs=1e-9)
    assert loss.best.point == loss.normal_point


def test_decision_loss_counts_three_darts_and_is_not_negative() -> None:
    shared, targets = shared_inputs()
    narrow = Profile.from_sd((0.0, 0.0), (10.0, 10.0), 0.0)
    narrow_shared, narrow_targets = shared_inputs(narrow)
    loss = decision_loss(shared, targets, narrow_shared, narrow_targets, math.inf)
    at_normal = expected_points([loss.normal_point], narrow_shared, narrow_targets)[0]
    # Model „prawdziwy” to ciasna grupa, więc wybór szerokiego modelu kosztuje dużo.
    assert loss.best.segment == "T20"
    assert loss.points == pytest.approx(3 * (loss.best.expected - at_normal))
    assert loss.points > 1


# --- porównanie dwóch celów -----------------------------------------------------------------


def test_thrown_average_and_error_by_visits() -> None:
    # Podejścia: 60 + 60 + 60 z 3 lotek i 60 + 0 z 2 lotek (trzecia odbita).
    series = to_series("T20", np.array([(0.0, 103.0)] * 4 + [(0.0, 240.0)]), sid="s1")
    bounced = Throw("s1", "T20", 0.0, 103.0, 6, 2, 3, None, None, "X", date(2026, 12, 20), line=7)
    other = to_series("T19", np.array([(0.0, 0.0)] * 6), "s2")
    result = thrown_average([replace(series, throws=(*series.throws, bounced)), other], "T20")
    # Średnia 3 · 240/5; błąd 3/2,5 · √((36² + 36²) / (2 · 1)).
    assert result == pytest.approx((144.0, 43.2))


def test_aim_advantage_is_model_difference_with_interval() -> None:
    series = sample_series(np.random.default_rng(19), 99, math.inf, ("T20", "T19"))
    player = estimate_profile(series, n_boot=0)
    a, b = target_center("T19"), target_center("T20")
    expected = 3 * expected_points([a, b], player.shared, player.inputs())
    result = aim_advantage(series, a, b, n_boot=100)
    assert result.points == pytest.approx(expected[0] - expected[1], abs=1e-9)
    assert result.low < result.points < result.high
    reverse = aim_advantage(series, b, a, n_boot=100)
    assert (reverse.low, reverse.high) == pytest.approx((-result.high, -result.low), abs=1e-9)


def test_draw_keeps_every_target_of_the_full_data() -> None:
    # D20: trzy podejścia, w tym jedno z samymi pudłami. Losowanie z mniej niż 3 lotkami z pozycją
    # nie daje profilu, więc bez powtórzeń cel znika mniej więcej w co czwartym losowaniu.
    miss = (0.0, 240.0)
    first, second = [(5.0, 170.0), (-8.0, 150.0), miss], [(12.0, 181.0), (-3.0, 162.0), miss]
    d20 = to_series("D20", np.array([*first, *second, miss, miss, miss]))
    t20 = sample_series(np.random.default_rng(21), 30, math.inf, ("T20",))[0]
    bootstrap = VisitBootstrap([d20, replace(t20, session_id="s2")])
    assert set(bootstrap.full) == {"D20", "T20"}
    rng = np.random.default_rng(22)
    for _ in range(30):
        drawn = bootstrap.draw(rng)
        assert set(drawn) == set(bootstrap.full)


def test_draw_without_possible_profile_is_an_error(monkeypatch: pytest.MonkeyPatch) -> None:
    bootstrap = VisitBootstrap(sample_series(np.random.default_rng(23), 30, math.inf, ("T20",)))
    monkeypatch.setattr("rozrzut.profile._estimate_target", lambda *args, **kwargs: (None, []))
    with pytest.raises(ProfileError, match="losowania bez profilu"):
        bootstrap.draw(np.random.default_rng(24))


@pytest.mark.slow
def test_aim_advantage_interval_has_the_right_width() -> None:
    """Średnia szerokość przedziału zgadza się z rozrzutem wyników w nowych rzutach."""
    a, b = target_center("T19"), target_center("T20")
    tight = Profile.from_sd((-3.0, 2.0), (22.0, 26.0), 0.1)
    results = []
    for run in range(100):
        rng = np.random.default_rng([20, run])
        series = sample_series(rng, 99, math.inf, ("T20", "T19"), tight)
        results.append(aim_advantage(series, a, b, n_boot=60))
    spread = np.std([r.points for r in results], ddof=1)
    half = np.mean([(r.high - r.low) / 2 for r in results])
    # t(0,975; 64) ≈ 2,0; błąd odchylenia ze 100 powtórzeń to ok. 7%.
    assert 0.8 < half / (2.0 * spread) < 1.25


# --- zgodność z rzutami ---------------------------------------------------------------------


def test_agreement_of_model_with_its_own_throws() -> None:
    series = sample_series(np.random.default_rng(11), 99, math.inf, ("T20", "D20"))
    rows = model_agreement(series, estimate_profile(series, n_boot=0).inputs())
    for target, row in rows.items():
        segments = [t.segment for s in series if s.target == target for t in s.throws]
        assert row.n == 99
        assert row.trebles.observed == sum(s[0] == "T" for s in segments)
        assert row.doubles.observed == sum(s[0] == "D" and s != "DB" for s in segments)
        assert row.average.observed == pytest.approx(
            3 * np.mean([segment_score(s) for s in segments])
        )
        for part in (row.trebles, row.doubles, row.average):
            assert part.low <= part.expected <= part.high
            assert part.p > 0.001


def test_agreement_detects_wrong_model() -> None:
    # Wszystkie lotki w T20, a model ma szeroki rozrzut.
    series = [to_series("T20", np.array([(0.0, 103.0)] * 30))]
    row = model_agreement(series, {"T20": (30, SHAPE)})["T20"]
    assert row.average.observed == 180
    assert row.average.expected < 60
    assert row.average.p < 0.001 and row.trebles.p < 0.001


def test_agreement_skips_bounces() -> None:
    series = to_series("T20", np.array([(0.0, 103.0)] * 3))
    bounced = Throw("s1", "T20", 0.0, 103.0, 4, 2, 1, None, None, "X", date(2026, 12, 20), line=5)
    with_x = Series("s1", "T20", None, (*series.throws, bounced), "test")
    row = model_agreement([with_x], {"T20": (3, SHAPE)})["T20"]
    assert row.n == 3 and row.average.observed == 180


# --- zależność w podejściu ------------------------------------------------------------------


def visit_series(rng: np.random.Generator, corr: float, visits: int, target: str = "T20") -> Series:
    """W pionie lotki jednego podejścia mają korelację corr, w poziomie są niezależne."""
    common = np.repeat(rng.normal(size=visits), 3)
    y = 20 * (math.sqrt(corr) * common + math.sqrt(1 - corr) * rng.normal(size=3 * visits))
    x = rng.normal(0, 15, 3 * visits)
    return to_series(target, np.stack([x, y], axis=1), sid=f"v{target}")


def test_visit_correlation_recovers_known_value() -> None:
    rng = np.random.default_rng(12)
    series = [visit_series(rng, 0.4, 200, t) for t in ("T20", "T19")]
    vertical = visit_correlation(series, "y")
    for row in vertical.values():
        assert row.corr == pytest.approx(0.4, abs=0.12)
        assert row.low < 0.4 < row.high
        assert row.p < 0.01
    horizontal = visit_correlation(series, "x")
    assert abs(horizontal[None].corr) < 0.1
    assert horizontal[None].p > 0.01


def test_visit_correlation_ignores_dart_order() -> None:
    rng = np.random.default_rng(13)
    series = visit_series(rng, 0.3, 30)
    points = np.array([(t.x_mm, t.y_mm) for t in series.throws]).reshape(-1, 3, 2)
    swapped = to_series("T20", points[:, ::-1].reshape(-1, 2), sid=series.session_id)
    a, b = (visit_correlation([s], "y")["T20"].corr for s in (series, swapped))
    assert a == pytest.approx(b, abs=1e-12)


def test_visit_correlation_skips_targets_without_pairs() -> None:
    series = visit_series(np.random.default_rng(18), 0.3, 30)
    misses = to_series("D20", np.array([(0.0, 240.0)] * 3), "s2")
    single = to_series("T19", np.array([(0.0, -103.0)]), "s3")
    one_visit = to_series("BULL", np.array([(0.0, 1.0), (3.0, 2.0), (1.0, 8.0)]), "s4")
    rows = visit_correlation([series, misses, single, one_visit], "y", n_perm=50)
    assert rows == visit_correlation([series], "y", n_perm=50)


def test_visit_correlation_without_any_pairs_is_an_error() -> None:
    single = to_series("T19", np.array([(0.0, -103.0)]))
    with pytest.raises(ProfileError, match="podejścia"):
        visit_correlation([single], "y", n_perm=50)


@pytest.mark.slow
@pytest.mark.parametrize("corr", [0.0, 0.2])
def test_visit_correlation_interval_coverage(corr: float) -> None:
    """Przedział 95% przy 33 podejściach. Przedział z losowania podejść miał tu tylko 90%."""
    rng = np.random.default_rng(14)
    runs = 2000
    hits = 0
    for _ in range(runs):
        row = visit_correlation([visit_series(rng, corr, 33)], "y", n_perm=1)["T20"]
        hits += row.low <= corr <= row.high
    assert 0.915 <= hits / runs <= 0.97


# --- Q-Q ------------------------------------------------------------------------------------


def test_mahalanobis_of_symmetric_points() -> None:
    points = np.array([(1.0, 0.0), (-1.0, 0.0), (0.0, 2.0), (0.0, -2.0)])
    # Kowariancja z dzielnikiem n − 1: diag(2/3, 8/3), więc każdy punkt ma d² = 1,5.
    assert mahalanobis_sq(points) == pytest.approx([1.5] * 4)


def test_qq_band_contains_normal_sample() -> None:
    low, high = qq_band(99, n_sim=400, seed=1)
    assert low.shape == high.shape == (99,)
    assert np.all(low < high)
    z = np.random.default_rng(15).normal(size=(99, 2)) * (20, 30)
    d2 = np.sort(mahalanobis_sq(z))
    assert np.mean((low <= d2) & (d2 <= high)) > 0.85
