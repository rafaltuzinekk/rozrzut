"""Diagnostyka profilu: ogony rozkładu, zgodność modelu z rzutami, zależność lotek.

To sprawdzenie modelu, a nie jego część: wynik nie zmienia ani profilu, ani mapy (docs/SPEC.md,
„Do rozstrzygnięcia po pierwszych danych”).

Rozkład t-Studenta 2D to mieszanka rozkładów normalnych o kowariancji S/g, gdzie g ma rozkład
gamma o średniej 1 i kształcie ν/2. Dzięki temu prawdopodobieństwa pól liczą te same funkcje co
dla rozkładu normalnego. Tylko pudła poza tarczą mają osobny wzór (t_outside_probability).
S to macierz skali, nie kowariancja: kowariancja t to S · ν/(ν − 2). ν = ∞ oznacza rozkład
normalny.
"""

import math
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from functools import lru_cache

import numpy as np
from numpy.typing import ArrayLike, NDArray
from scipy.optimize import minimize, minimize_scalar
from scipy.special import gammaincinv, gammaln, ndtr, stdtr, stdtrit

from rozrzut.aim import AimPoint, aim_map, expected_points
from rozrzut.board import R_BOARD_EDGE, segment_at, segment_score, target_center
from rozrzut.fields import SEGMENT_ORDER, segment_probabilities
from rozrzut.profile import (
    _BOUNDS,
    MIN_POSITIONED_WITH_MISSES,
    N_BOOT,
    SEED,
    Profile,
    ProfileError,
    TargetInput,
    _as_cov,
    _estimate_target,
    _from_params,
    _pool,
    _resample,
    _to_params,
    _visits_by_target,
    censored_ml,
    shared_profile,
)
from rozrzut.throws import Series

# Lotki z pozycją (mm od środka tarczy) i liczba pudeł bez pozycji w każdym celu.
Observations = Mapping[str, tuple[NDArray[np.float64], int]]

_SCORES = np.array([segment_score(name) for name in SEGMENT_ORDER], dtype=float)
_IS_TREBLE = np.array([name[0] == "T" for name in SEGMENT_ORDER])
_IS_DOUBLE = np.array([name[0] == "D" and name != "DB" for name in SEGMENT_ORDER])

_MIX_NODES = 16
# Zakres 1/ν przy szukaniu wspólnego ν: od prawie normalnego do ν = 2.
_MAX_INV_NU = 0.5
_FD_STEP = 1e-4


# --- wybór lotek ----------------------------------------------------------------------------


def without_unplaced_misses(series: Sequence[Series]) -> list[Series]:
    """Serie bez pudeł bez pozycji. Tylko do porównania: to zaniża rozrzut."""
    return [
        replace(
            s,
            throws=tuple(t for t in s.throws if not (t.segment == "0" and t.x_mm is None)),
        )
        for s in series
    ]


def without_throws(series: Sequence[Series], skip: Collection[tuple[str, int]]) -> list[Series]:
    """Serie bez lotek podanych jako (session_id, throw_no)."""
    return [
        replace(s, throws=tuple(t for t in s.throws if (s.session_id, t.throw_no) not in skip))
        for s in series
    ]


def with_enough_throws(series: Sequence[Series]) -> list[Series]:
    """Serie celów z co najmniej 3 lotkami z pozycją; do pozostałych nie da się dopasować t."""
    enough = {
        target
        for target, visits in _visits_by_target(series).items()
        if sum(v.points.shape[0] for v in visits) >= MIN_POSITIONED_WITH_MISSES
    }
    return [s for s in series if s.target in enough]


def observations(series: Sequence[Series]) -> dict[str, tuple[NDArray[np.float64], int]]:
    """Dane do dopasowania rozkładu; lotki odbite (X) pomijamy tak jak w profilu."""
    out = {}
    for target, visits in _visits_by_target(series).items():
        points = np.concatenate([v.points for v in visits])
        out[target] = (points, sum(v.n_censored for v in visits))
    return out


# --- rozkład t ------------------------------------------------------------------------------


@lru_cache(maxsize=512)
def _mixture(nu: float) -> tuple[NDArray, NDArray]:
    """Węzły g i wagi mieszanki. Gęstsze na obu końcach: małe g to ogon, duże g to środek."""
    if math.isinf(nu):
        return np.ones(1), np.ones(1)
    if not nu > 0:
        raise ValueError("ν musi być dodatnie")
    x, w = np.polynomial.legendre.leggauss(_MIX_NODES)
    v = (x + 1) / 2
    # u = v³(10 − 15v + 6v²) rośnie od 0 do 1, a pochodna znika na obu końcach.
    u = v**3 * (10 - 15 * v + 6 * v * v)
    weights = w / 2 * 30 * v**2 * (1 - v) ** 2
    return gammaincinv(nu / 2, u) * 2 / nu, weights / weights.sum()


def _mixed(mean: ArrayLike, scale: ArrayLike, nu: float) -> tuple[NDArray, NDArray, NDArray]:
    mean, scale = np.asarray(mean, dtype=float), np.asarray(scale, dtype=float)
    g, weights = _mixture(nu)
    means = np.broadcast_to(mean, (g.size, *mean.shape))
    return means, scale / g.reshape(-1, *(1,) * scale.ndim), weights


def t_segment_probabilities(mean: ArrayLike, scale: ArrayLike, nu: float) -> NDArray[np.float64]:
    """Prawdopodobieństwa pól w kolejności SEGMENT_ORDER; mean (..., 2), scale (..., 2, 2)."""
    means, covs, weights = _mixed(mean, scale, nu)
    return np.tensordot(weights, segment_probabilities(means, covs), axes=1)


def t_outside_probability(
    mean: ArrayLike, scale: ArrayLike, nu: float, radius: float
) -> NDArray[np.float64]:
    """P(r > radius) od środka tarczy w modelu t; mean (..., 2), scale (..., 2, 2).

    Wzór zamiast mieszanki, bo bootstrap woła to setki tysięcy razy. Wzdłuż promienia kąta θ
    kwadrat odległości Mahalanobisa to a(r − m)² + κ, więc ∫ r·f(r) dr ma postać zamkniętą:
    potęga (dla ν = ∞ exp) i dystrybuanta t o ν + 1 stopniach swobody (dla ν = ∞ Φ). Po kącie
    funkcja jest gładka i okresowa, więc suma trapezów zbiega wykładniczo.
    """
    mean, scale = np.asarray(mean, dtype=float), np.asarray(scale, dtype=float)
    angle = np.arange(_angle_count(mean, scale)) * 2 * math.pi
    angle /= angle.size
    ux, uy = np.sin(angle), np.cos(angle)
    mx, my = mean[..., 0, None], mean[..., 1, None]
    xx, xy, yy = (scale[..., i, j, None] for i, j in ((0, 0), (0, 1), (1, 1)))
    det = xx * yy - xy * xy
    a = (yy * ux**2 - 2 * xy * ux * uy + xx * uy**2) / det
    m = ((yy * mx - xy * my) * ux + (xx * my - xy * mx) * uy) / det / a
    center = (yy * mx**2 - 2 * xy * mx * my + xx * my**2) / det
    kappa = np.maximum(center - a * m * m, 0.0)
    q = a * (radius - m) ** 2 + kappa
    if math.isinf(nu):
        first = np.exp(-q / 2) / a
        second = np.exp(-kappa / 2) * np.sqrt(2 * math.pi / a) * ndtr((m - radius) * np.sqrt(a))
    else:
        base = 1 + kappa / nu
        width = np.sqrt(nu * base / (a * (nu + 1)))
        # Odwrotność stałej normującej gęstości t o ν + 1 stopniach swobody.
        norm = math.exp(gammaln((nu + 1) / 2) - gammaln(nu / 2 + 1)) * math.sqrt((nu + 1) * math.pi)
        first = (1 + q / nu) ** (-nu / 2) / a
        second = base ** (-nu / 2 - 1) * width * norm * stdtr(nu + 1, (m - radius) / width)
    return ((first + m * second) / np.sqrt(det)).mean(axis=-1)


def _angle_count(mean: NDArray, scale: NDArray) -> int:
    """Liczba kątów: krok najwyżej 1/3 „kątowego” odchylenia σ_min / max(ρ, σ_max)."""
    values = np.linalg.eigvalsh(scale)
    reach = np.maximum(np.hypot(mean[..., 0], mean[..., 1]), np.sqrt(values[..., 1]))
    width = float(np.min(np.sqrt(values[..., 0]) / reach))
    return max(256, 2 ** math.ceil(math.log2(6 * math.pi / width)))


@dataclass(frozen=True)
class TFit:
    profile: Profile  # przesunięcie i macierz skali S, bez poprawki n/(n − 1)
    nu: float
    log_lik: float


def _log_density(offsets: NDArray, profile: Profile, nu: float) -> float:
    xx, xy, yy = profile._require_cov()
    det = xx * yy - xy * xy
    d = offsets - np.array(profile.shift)
    q = (yy * d[:, 0] ** 2 - 2 * xy * d[:, 0] * d[:, 1] + xx * d[:, 1] ** 2) / det
    const = -math.log(2 * math.pi) - 0.5 * math.log(det)
    if math.isinf(nu):
        return float((const - q / 2).sum())
    return float((const - (nu + 2) / 2 * np.log1p(q / nu)).sum())


def _log_lik(target: str, points: NDArray, n_censored: int, profile: Profile, nu: float) -> float:
    center = np.array(target_center(target))
    value = _log_density(points - center, profile, nu)
    if n_censored:
        out = t_outside_probability(center + profile.shift, profile.matrix(), nu, R_BOARD_EDGE)
        value += n_censored * math.log(max(float(out), 1e-300))
    return value


def _fit_t_em(offsets: NDArray, nu: float) -> Profile:
    """Maksimum wiarygodności t bez pudeł: algorytm EM z wagami (ν + 2)/(ν + q)."""
    mean = offsets.mean(axis=0)
    cov = np.cov(offsets.T, bias=True)
    if np.linalg.det(cov) <= 0:
        raise ProfileError("rozkład t wymaga lotek, które nie leżą na jednej prostej")
    for _ in range(1000 if not math.isinf(nu) else 0):
        d = offsets - mean
        q = np.einsum("ni,ij,nj->n", d, np.linalg.inv(cov), d)
        weights = (nu + 2) / (nu + q)
        new_mean = weights @ offsets / weights.sum()
        d = offsets - new_mean
        new_cov = (weights[:, None] * d).T @ d / weights.sum()
        change = max(np.abs(new_mean - mean).max(), np.abs(new_cov - cov).max() / cov[0, 0])
        mean, cov = new_mean, new_cov
        if change < 1e-9:
            break
    return Profile((float(mean[0]), float(mean[1])), _as_cov(cov))


def _fit_t_censored(
    target: str, points: NDArray, n_censored: int, nu: float, start: Profile
) -> Profile:
    """L-BFGS-B w parametrach i ograniczeniach censored_ml.

    Gradient z różnic centralnych liczymy jednym wywołaniem całki dla wszystkich przesuniętych
    parametrów naraz, bo osobne wywołania są kilka razy wolniejsze.
    """
    center = np.array(target_center(target))
    offsets = points - center
    low, high = np.array(_BOUNDS).T
    steps = np.vstack([np.zeros(5), _FD_STEP * np.eye(5), -_FD_STEP * np.eye(5)])

    def value_and_gradient(params: NDArray) -> tuple[float, NDArray]:
        profiles = [_from_params(p) for p in params + steps]
        means = np.array([center + p.shift for p in profiles])
        scales = np.array([p.matrix() for p in profiles])
        out = np.maximum(t_outside_probability(means, scales, nu, R_BOARD_EDGE), 1e-300)
        nll = -n_censored * np.log(out)
        nll -= [_log_density(offsets, p, nu) for p in profiles]
        return float(nll[0]), (nll[1:6] - nll[6:11]) / (2 * _FD_STEP)

    result = minimize(
        value_and_gradient,
        np.clip(_to_params(start), low, high),
        jac=True,
        method="L-BFGS-B",
        bounds=_BOUNDS,
        options={"ftol": 1e-10, "gtol": 1e-5, "maxiter": 500},
    )
    if not np.isfinite(result.fun) or not (result.success or "ABNORMAL" in str(result.message)):
        raise ProfileError("dopasowanie rozkładu t nie zbiegło się")
    return _from_params(result.x)


def fit_t(
    target: str, points: ArrayLike, n_censored: int, nu: float, start: Profile | None = None
) -> TFit:
    """Największa wiarygodność rozkładu t przy ustalonym ν, z pudłami bez pozycji.

    start to profil, od którego zaczynamy przy pudłach; bez niego dopasowanie normalne.
    """
    points = np.asarray(points, dtype=float)
    if points.shape[0] < MIN_POSITIONED_WITH_MISSES:
        raise ProfileError(f"potrzeba co najmniej {MIN_POSITIONED_WITH_MISSES} lotek z pozycją")
    if n_censored == 0:
        profile = _fit_t_em(points - np.array(target_center(target)), nu)
    elif math.isinf(nu) and start is None:
        profile = censored_ml(target, points, n_censored)
    else:
        start = start or censored_ml(target, points, n_censored)
        profile = _fit_t_censored(target, points, n_censored, nu, start)
    return TFit(profile, nu, _log_lik(target, points, n_censored, profile, nu))


# --- wspólne ν ------------------------------------------------------------------------------


@dataclass(frozen=True)
class CommonNu:
    nu: float  # ∞, gdy rozkład normalny jest najlepszy
    lr: float  # 2 · (log L modelu t − log L modelu normalnego), co najmniej 0
    normal: Mapping[str, TFit]
    t: Mapping[str, TFit]


def fit_common_nu(obs: Observations, start: Mapping[str, TFit] | None = None) -> CommonNu:
    """Jedno ν dla wszystkich celów, osobne przesunięcie i skala w każdym celu.

    start to dopasowania normalne, od których zaczyna symulacja z modelu normalnego.
    """

    def fit_all(nu: float, starts: Mapping[str, TFit] | None) -> dict[str, TFit]:
        return {
            t: fit_t(t, points, c, nu, starts[t].profile if starts else None)
            for t, (points, c) in obs.items()
        }

    normal = fit_all(math.inf, start)
    base = sum(f.log_lik for f in normal.values())
    fits: dict[float, dict[str, TFit]] = {}

    def loss(inv_nu: float) -> float:
        # Start z najbliższego już policzonego ν: kilka iteracji zamiast kilkunastu.
        near = fits[min(fits, key=lambda v: abs(v - inv_nu))] if fits else normal
        fits[inv_nu] = fit_all(1 / inv_nu, near)
        return base - sum(f.log_lik for f in fits[inv_nu].values())

    # Dla danych z rozkładu normalnego wiarygodność zwykle maleje już od 1/ν = 0.
    if min(loss(0.005), loss(0.05)) < 0:
        minimize_scalar(loss, bounds=(1e-4, _MAX_INV_NU), method="bounded", options={"xatol": 1e-3})
    best = max(fits, key=lambda v: sum(f.log_lik for f in fits[v].values()))
    lr = 2 * (sum(f.log_lik for f in fits[best].values()) - base)
    if lr <= 0:
        return CommonNu(math.inf, 0.0, normal, normal)
    return CommonNu(1 / best, lr, normal, fits[best])


def simulate_null_lr(obs: Observations, normal: Mapping[str, TFit], seed: int, index: int) -> float:
    """2Δlog L jednego losowania z modelu normalnego, przy tych samych liczbach lotek w celach.

    Lotka dalej niż krawędź tarczy staje się pudłem bez pozycji, tak jak w zapisie rzutów.
    Ziarno zależy tylko od (seed, index), więc wynik nie zależy od podziału na procesy.
    """
    rng = np.random.default_rng([seed, index])
    simulated = {}
    for target, (points, n_censored) in obs.items():
        profile = normal[target].profile
        mean = np.array(target_center(target)) + profile.shift
        sample = rng.multivariate_normal(mean, profile.matrix(), points.shape[0] + n_censored)
        on_board = np.hypot(sample[:, 0], sample[:, 1]) <= R_BOARD_EDGE
        simulated[target] = (sample[on_board], int((~on_board).sum()))
    return fit_common_nu(simulated, start=normal).lr


# --- strata na decyzji ----------------------------------------------------------------------


def t_inputs(fits: Mapping[str, TFit], obs: Observations) -> dict[str, tuple[int, Profile]]:
    """Cele modelu t dla mapy: (n_j, profil ze skalą · n/(n − 1)), jak w profilu normalnym."""
    out = {}
    for target, fit in fits.items():
        points, n_censored = obs[target]
        n = points.shape[0] + n_censored
        out[target] = (n, _scaled(fit.profile, n / (n - 1)))
    return out


def _scaled(profile: Profile, factor: float) -> Profile:
    xx, xy, yy = profile._require_cov()
    return Profile(profile.shift, (xx * factor, xy * factor, yy * factor))


def _scaled_inputs(shared: Profile, targets: TargetInput, g: float) -> tuple[Profile, dict]:
    return _scaled(shared, 1 / g), {t: (n, _scaled(p, 1 / g)) for t, (n, p) in targets.items()}


def expected_points_t(
    points: ArrayLike, shared: Profile, targets: TargetInput, nu: float
) -> NDArray[np.float64]:
    """Oczekiwane punkty jednej lotki w modelu t; profile zawierają macierze skali.

    Profil w punkcie celowania jest liniowy w macierzach, więc podział przez g można zrobić
    przed uśrednieniem profili.
    """
    g, weights = _mixture(nu)
    parts = [expected_points(points, *_scaled_inputs(shared, targets, v)) for v in g]
    return np.tensordot(weights, np.array(parts), axes=1)


@dataclass(frozen=True)
class DecisionLoss:
    """Ile kosztuje celowanie w punkt wybrany przez model normalny, gdy prawdziwy jest model t."""

    normal_point: tuple[float, float]
    best: AimPoint  # najlepszy punkt w modelu t, punkty jednej lotki
    at_normal: float  # model t w punkcie modelu normalnego, punkty jednej lotki
    points: float  # strata w punktach z 3 lotek


def decision_loss(
    shared: Profile, targets: TargetInput, t_shared: Profile, t_targets: TargetInput, nu: float
) -> DecisionLoss:
    normal_point = aim_map(shared, targets).best.point
    g, weights = _mixture(nu)
    maps = [aim_map(*_scaled_inputs(t_shared, t_targets, v)) for v in g]
    total = np.tensordot(weights, np.array([m.expected for m in maps]), axes=1)
    axis = maps[0].axis
    # Najlepsze punkty mapy liczymy dokładnie, razem z punktem modelu normalnego.
    top = np.argsort(np.where(np.isnan(total), -np.inf, total), axis=None)[::-1][:200]
    ix, iy = np.unravel_index(top, total.shape)
    points = np.vstack([normal_point, np.stack([axis[ix], axis[iy]], axis=1)])
    values = expected_points_t(points, t_shared, t_targets, nu)
    best = int(values.argmax())
    x, y = float(points[best, 0]), float(points[best, 1])
    return DecisionLoss(
        normal_point=normal_point,
        best=AimPoint((x, y), segment_at(x, y), float(values[best])),
        at_normal=float(values[0]),
        points=3 * float(values[best] - values[0]),
    )


# --- porównanie dwóch celów -----------------------------------------------------------------


def thrown_average(series: Sequence[Series], target: str) -> tuple[float, float]:
    """Średnia z 3 lotek w rzutach w cel i jej błąd standardowy, bez lotek odbitych.

    Jednostką jest podejście: błąd liczymy jak dla średniej z legów w docs/SPEC.md.
    """
    visits: dict[tuple[str, int], list[int]] = {}
    for s in series:
        for t in s.throws:
            if s.target == target and t.segment != "X":
                visits.setdefault((s.session_id, t.visit), []).append(segment_score(t.segment))
    n = len(visits)
    if n < 2:
        raise ValueError(f"{target}: błąd średniej wymaga co najmniej 2 podejść")
    points = np.array([sum(v) for v in visits.values()], dtype=float)
    darts = np.array([len(v) for v in visits.values()], dtype=float)
    mean = points.sum() / darts.sum()
    error = math.sqrt(((points - mean * darts) ** 2).sum() / (n * (n - 1))) / darts.mean()
    return 3 * float(mean), 3 * float(error)


@dataclass(frozen=True)
class Advantage:
    points: float  # punkty z 3 lotek
    low: float  # przedział 95%, bootstrap po podejściach
    high: float


class VisitBootstrap:
    """Profile z losowań całych podejść i przedział dla dowolnej liczby policzonej z profilu.

    Cele bez profilu w pełnych danych pomijamy. Przedział powstaje jak w profilu: t po podejściach.
    Zakłada, że model jest poprawny, więc obejmuje tylko niepewność profilu.
    """

    def __init__(self, series: Sequence[Series]) -> None:
        visits = _visits_by_target(series)
        self._starts: dict[str, Profile] = {}
        self.full: TargetInput = self._inputs(visits)
        self._starts = {target: profile for target, (_, profile) in self.full.items()}
        self._visits = {t: v for t, v in visits.items() if t in self.full}
        self._n_visits = sum(v.informative for units in self._visits.values() for v in units)
        self._dof = self._n_visits - len(self._visits)
        if self._dof < 1:
            raise ProfileError("za mało podejść, żeby podać przedział")

    def _inputs(self, visits: Mapping[str, Sequence]) -> dict[str, tuple[int, Profile]]:
        out = {}
        for target, units in visits.items():
            points, n_censored, _ = _pool(units)
            start = self._starts.get(target)
            profile, _ = _estimate_target(target, points, n_censored, start=start)
            if profile is not None:
                out[target] = (points.shape[0] + n_censored, profile)
        return out

    def draw(self, rng: np.random.Generator) -> dict[str, tuple[int, Profile]]:
        """Profile celów z jednego losowania."""
        return self._inputs(_resample(rng, self._visits))

    def interval(self, value: float, samples: ArrayLike) -> tuple[float, float]:
        """Przedział 95% wokół value z pełnych danych; samples to ta sama liczba w losowaniach."""
        spread = math.sqrt(self._n_visits / self._dof) * float(np.std(samples, ddof=1))
        half = float(stdtrit(self._dof, 0.975)) * spread
        return value - half, value + half


def aim_advantage(
    series: Sequence[Series],
    point: tuple[float, float],
    other: tuple[float, float],
    *,
    n_boot: int = N_BOOT,
    seed: int = SEED,
) -> Advantage:
    """O ile więcej punktów z 3 lotek model normalny daje w point niż w other.

    Przedział liczy VisitBootstrap. Z pudłami bez pozycji każde losowanie to dopasowanie
    największej wiarygodności, dlatego szybki wariant to serie z without_unplaced_misses.
    """

    def difference(targets: TargetInput) -> float:
        a, b = expected_points([point, other], shared_profile(targets), targets)
        return 3 * float(a - b)

    bootstrap = VisitBootstrap(series)
    rng = np.random.default_rng(seed)
    value = difference(bootstrap.full)
    samples = [difference(bootstrap.draw(rng)) for _ in range(n_boot)]
    return Advantage(value, *bootstrap.interval(value, samples))


# --- zgodność modelu z rzutami --------------------------------------------------------------


@dataclass(frozen=True)
class Comparison:
    observed: float
    expected: float
    low: float  # zakres 95% z symulacji modelu
    high: float
    p: float  # dwustronne, z symulacji modelu


@dataclass(frozen=True)
class Agreement:
    n: int  # lotki bez X
    trebles: Comparison
    doubles: Comparison  # pierścień podwójnych, bez DB
    average: Comparison  # średnia z 3 lotek


def _compare(observed: float, expected: float, simulated: NDArray) -> Comparison:
    low, high = np.percentile(simulated, [2.5, 97.5])
    far = np.abs(simulated - expected) >= abs(observed - expected) - 1e-9
    p = (1 + int(far.sum())) / (1 + simulated.size)
    return Comparison(float(observed), float(expected), float(low), float(high), p)


def model_agreement(
    series: Sequence[Series], targets: TargetInput, *, n_sim: int = 20_000, seed: int = 1
) -> dict[str, Agreement]:
    """Potrójne, podwójne i średnia z 3 lotek: w rzutach i w modelu każdego celu.

    Lotki odbite pomijamy po obu stronach. Symulacja zakłada niezależne lotki i profil bez
    błędu, a profil pochodzi z tych samych rzutów, więc p jest przybliżone.
    """
    out = {}
    rng = np.random.default_rng(seed)
    for target, (_, profile) in targets.items():
        counts = np.zeros(len(SEGMENT_ORDER))
        for s in series:
            for t in s.throws:
                if s.target == target and t.segment != "X":
                    counts[SEGMENT_ORDER.index(t.segment)] += 1
        n = int(counts.sum())
        probs = segment_probabilities(
            np.array(target_center(target)) + profile.shift, profile.matrix()
        )
        probs = probs / probs.sum()
        simulated = rng.multinomial(n, probs, size=n_sim)
        parts = [
            _compare(counts @ weights, n * probs @ weights, simulated @ weights)
            for weights in (_IS_TREBLE * 1.0, _IS_DOUBLE * 1.0, 3 * _SCORES / n)
        ]
        out[target] = Agreement(n, *parts)
    return out


# --- zależność lotek w podejściu ------------------------------------------------------------


@dataclass(frozen=True)
class VisitCorrelation:
    corr: float  # średnia korelacja dwóch lotek z tego samego podejścia
    low: float  # przedział 95%, jackknife po podejściach
    high: float
    p: float  # dwustronne, z permutacji lotek między podejściami
    null_sd: float  # odchylenie standardowe korelacji, gdy lotki są niezależne
    n_visits: int


def _pair_correlation(values: NDArray, present: NDArray) -> NDArray:
    """Korelacja par w podejściach: (..., podejścia, 3) → (...). Brak lotki ma present = 0.

    Suma iloczynów po parach to ((Σz)² − Σz²) / 2, więc kolejność lotek nic nie zmienia.
    """
    count = present.sum(axis=(-2, -1), keepdims=True)
    mean = (values * present).sum(axis=(-2, -1), keepdims=True) / count
    z = (values - mean) * present
    square = (z * z).sum(axis=-1)
    products = ((z.sum(axis=-1) ** 2 - square) / 2).sum(axis=-1)
    sizes = present.sum(axis=-1)
    pairs = (sizes * (sizes - 1) / 2).sum(axis=-1)
    return products / pairs / (square.sum(axis=-1) / count[..., 0, 0])


def visit_correlation(
    series: Sequence[Series], axis: str, *, n_perm: int = 5000, seed: int = 1
) -> dict[str | None, VisitCorrelation]:
    """Korelacja dwóch lotek z jednego podejścia w osi "x" albo "y", dla celów i łącznie (None).

    Łączna korelacja to średnia z celów. Przedział: t po podejściach z błędem jackknife, czyli
    z korelacji liczonych bez kolejnych podejść. Losowanie podejść dawało przedział za wąski.
    Kolejności lotek nie używamy, bo w danych bywa przypadkowa. Cel, w którym mniej niż 2 podejścia
    mają po 2 lotki z pozycją, pomijamy, bo korelacji z błędem nie da się policzyć.
    """
    column = {"x": 0, "y": 1}[axis]
    rng = np.random.default_rng(seed)
    rows: dict[str | None, VisitCorrelation] = {}
    all_perm, variances, estimates, visits_total = [], [], [], 0
    for target, visits in _visits_by_target(series).items():
        used = [v.points[:, column] for v in visits if v.points.shape[0] > 0]
        if sum(v.size >= 2 for v in used) < 2:
            continue
        n_visits = len(used)
        width = max(v.size for v in used)
        values, present = np.zeros((n_visits, width)), np.zeros((n_visits, width))
        for i, v in enumerate(used):
            values[i, : v.size], present[i, : v.size] = v, 1.0
        estimate = float(_pair_correlation(values, present))

        filled = present == 1.0
        permuted = np.zeros((n_perm, n_visits, width))
        permuted[:, filled] = rng.permuted(np.tile(values[filled], (n_perm, 1)), axis=1)
        perm = _pair_correlation(permuted, np.broadcast_to(present, permuted.shape))
        others = np.nonzero(~np.eye(n_visits, dtype=bool))[1].reshape(n_visits, -1)
        left_out = _pair_correlation(values[others], present[others])
        variance = (n_visits - 1) * float(left_out.var())

        rows[target] = _visit_row(estimate, perm, variance, n_visits, 1)
        all_perm.append(perm)
        variances.append(variance)
        estimates.append(estimate)
        visits_total += n_visits
    if not rows:
        raise ProfileError("korelacja wymaga celu, w którym 2 podejścia mają po 2 lotki z pozycją")
    rows[None] = _visit_row(
        float(np.mean(estimates)),
        np.mean(all_perm, axis=0),
        sum(variances) / len(variances) ** 2,
        visits_total,
        len(estimates),
    )
    return rows


def _visit_row(
    estimate: float, perm: NDArray, variance: float, n_visits: int, n_targets: int
) -> VisitCorrelation:
    dof = n_visits - n_targets
    half = float(stdtrit(dof, 0.975)) * math.sqrt(variance)
    center = perm.mean()
    p = (1 + int((np.abs(perm - center) >= abs(estimate - center) - 1e-12).sum())) / (1 + perm.size)
    null_sd = float(perm.std(ddof=1)) if perm.size > 1 else math.nan
    return VisitCorrelation(estimate, estimate - half, estimate + half, p, null_sd, n_visits)


# --- wykres Q-Q -----------------------------------------------------------------------------


def mahalanobis_sq(points: ArrayLike) -> NDArray[np.float64]:
    """Kwadraty odległości Mahalanobisa od średniej, z kowariancją z tych samych lotek (n − 1)."""
    points = np.asarray(points, dtype=float)
    d = points - points.mean(axis=0)
    return np.einsum("ni,ij,nj->n", d, np.linalg.inv(np.cov(d.T)), d)


def qq_band(
    n: int, *, n_sim: int = 2000, seed: int = 1
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Pasmo 95% dla posortowanych odległości n lotek z rozkładu normalnego, punkt po punkcie."""
    rng = np.random.default_rng(seed)
    samples = np.array([np.sort(mahalanobis_sq(rng.normal(size=(n, 2)))) for _ in range(n_sim)])
    low, high = np.percentile(samples, [2.5, 97.5], axis=0)
    return low, high
