"""Symulacja profilu ostrożnego: mapa z FFT, ustawienia i zapisany wynik."""

import build_cautious_results as script
import numpy as np
import pytest

from rozrzut.aim import expected_points
from rozrzut.board import segment_at, segment_score
from rozrzut.profile import Profile


@pytest.fixture(scope="module")
def saved() -> dict:
    return script.load_results()


@pytest.mark.parametrize(
    ("shift", "sd", "corr"),
    [((0, 0), (8, 8), 0.0), ((-3, 5), (5, 11), 0.6), ((20, -12), (60, 45), -0.4)],
)
def test_map_agrees_with_engine(shift: tuple, sd: tuple, corr: float) -> None:
    profile = Profile.from_sd(shift, sd, corr)
    found = script.points_map(profile)
    rows = np.arange(0, len(script.GRID), 997)
    exact = expected_points(script.GRID[rows], profile, {})
    assert np.abs(found[rows] - exact).max() < 0.01


def test_board_scores_agree_with_engine() -> None:
    points = np.random.default_rng(5).uniform(-172, 172, size=(5000, 2))
    exact = [segment_score(segment_at(float(x), float(y))) for x, y in points]
    assert script._scores(points[:, 0], points[:, 1]).tolist() == exact


def test_players_follow_the_settings() -> None:
    players = script.players(4000)
    sd = np.array([p.truth.sd for p in players])
    size = np.sqrt(sd[:, 0] * sd[:, 1])
    assert size.min() >= 8 and size.max() <= 50
    assert np.log(size).mean() == pytest.approx(np.log(20), abs=0.05)
    shape = np.log(sd[:, 1] / sd[:, 0])
    assert (shape.mean(), shape.std()) == pytest.approx((0.05, 0.22), abs=0.02)
    corr = np.array([p.truth.corr for p in players])
    assert np.abs(corr).max() <= 0.6
    assert corr.std() == pytest.approx(0.15, abs=0.01)
    drift = np.array([p.truth.shift for p in players]) / size[:, None]
    assert drift.std(axis=0) == pytest.approx([0.2, 0.2], abs=0.02)
    assert players[0].offsets.shape == (99, 2)


def test_three_ways_of_estimating() -> None:
    offsets = np.random.default_rng(3).normal((4, -6), (10, 20), size=(15, 2))
    found = script.estimates(offsets)
    mean, cov = offsets.mean(axis=0), np.cov(offsets.T)
    assert found["measured"].shift == pytest.approx(mean)
    assert found["measured"].matrix() == pytest.approx(cov)
    circle = np.eye(2) * np.trace(cov) / 2
    assert found["cautious"].shift == pytest.approx(mean / 2)
    assert found["cautious"].matrix() == pytest.approx((14 * cov + 15 * circle) / 29)
    assert found["typical"].shift == pytest.approx(mean / 2)
    assert found["typical"].matrix() == pytest.approx((14 * cov + 15 * 31**2 * np.eye(2)) / 29)


def test_saved_result_has_current_settings_and_agrees_with_spec(saved: dict) -> None:
    assert saved["settings"] == script.settings()
    for throws, row in script.SPEC_TABLE.items():
        for name, (value, error) in row.items():
            found = saved["loss"][str(throws)][name]
            assert abs(found["mean"] - value) <= script.MAX_ERRORS * error, (throws, name)


@pytest.mark.slow
def test_saved_result_matches_code(saved: dict) -> None:
    # Prawie równe cele mogą zamienić się miejscami przez zaokrąglenia, stąd tolerancja.
    now = script.build(workers=4)["loss"]
    for throws, row in now.items():
        for name, found in row.items():
            assert saved["loss"][throws][name] == pytest.approx(found, abs=0.01)
