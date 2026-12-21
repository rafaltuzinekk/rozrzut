"""Prawdopodobieństwa pól tarczy dla dwuwymiarowego rozkładu normalnego trafień.

Jedna funkcja liczy je dla szacowania z samych pól, uciętych pudeł (r > 225,5 mm) i mapy
celowania. Całka w układzie biegunowym o środku w środku tarczy, bo tam granice pól są proste:

- wzdłuż promienia ∫ r·φ(r·u) dr ma postać zamkniętą (exp i Φ),
- po kącie złożona kwadratura Gaussa–Legendre'a, 16 węzłów na przedział, przedziały wewnątrz
  sektorów 18° nie szersze niż jedno „kątowe” odchylenie standardowe σ_min / max(ρ, σ_max),
  gdzie ρ to odległość środka rozkładu od środka tarczy. σ_max w mianowniku obsługuje środek
  rozkładu blisko środka tarczy: wtedy szerokość szczytu po kącie to ok. σ_min / σ_max.

Kąt θ liczymy zgodnie z ruchem wskazówek zegara od góry, więc kierunek to u = (sin θ, cos θ).
"""

import math
from functools import lru_cache

import numpy as np
from numpy.typing import ArrayLike, NDArray
from scipy.special import ndtr

from rozrzut.board import (
    R_DOUBLE_BULL,
    R_DOUBLE_INNER,
    R_DOUBLE_OUTER,
    R_SINGLE_BULL,
    R_TREBLE_INNER,
    R_TREBLE_OUTER,
    SECTOR_DEG,
    SECTORS,
)

SEGMENT_ORDER: tuple[str, ...] = (
    ("DB", "SB")
    + tuple(f"S{n}" for n in range(1, 21))
    + tuple(f"D{n}" for n in range(1, 21))
    + tuple(f"T{n}" for n in range(1, 21))
    + ("0",)
)
# Odchylenia poniżej rozdzielczości zapisu współrzędnych podnosimy do tej wartości.
MIN_SD_MM = 0.1
# Górna granica pamięci roboczej jednego wywołania; duże siatki liczymy porcjami.
MAX_BYTES = 200_000_000
# Porcja, która mieści się w pamięci podręcznej procesora: ok. 2 razy szybciej niż przy 200 MB.
_CACHE_BYTES = 2_000_000

_NODES = 16
_GL_X, _GL_W = np.polynomial.legendre.leggauss(_NODES)
_SECTOR_RAD = math.radians(SECTOR_DEG)
_N_SECTORS = len(SECTORS)
# Szacunek pamięci na jeden węzeł kąta jednego punktu: tablice pośrednie po 8 bajtów.
_BYTES_PER_NODE = 8 * 24
# Największa siatka kąta (przedziały na sektor), którą zapamiętujemy między wywołaniami.
_CACHED_PANELS = 64

# Przedziały promienia: DB, SB, pojedyncze wewnętrzne, potrójne, pojedyncze zewnętrzne, podwójne,
# poza polem punktowanym.
_RADII = (
    0.0,
    R_DOUBLE_BULL,
    R_SINGLE_BULL,
    R_TREBLE_INNER,
    R_TREBLE_OUTER,
    R_DOUBLE_INNER,
    R_DOUBLE_OUTER,
    math.inf,
)
_INDEX = {name: i for i, name in enumerate(SEGMENT_ORDER)}


def _validate(mean: ArrayLike, cov: ArrayLike) -> tuple[NDArray, NDArray, tuple[int, ...]]:
    mean = np.asarray(mean, dtype=float)
    cov = np.asarray(cov, dtype=float)
    if mean.ndim < 1 or mean.shape[-1] != 2:
        raise ValueError(f"mean ma mieć ostatni wymiar 2, a ma kształt {mean.shape}")
    if cov.shape[-2:] != (2, 2) or cov.shape[:-2] != mean.shape[:-1]:
        raise ValueError(f"cov ma mieć kształt {mean.shape[:-1] + (2, 2)}, a ma {cov.shape}")
    if not (np.all(np.isfinite(mean)) and np.all(np.isfinite(cov))):
        raise ValueError("mean i cov muszą być skończone")
    lead = mean.shape[:-1]
    mean = mean.reshape(-1, 2)
    cov = cov.reshape(-1, 2, 2)
    scale = np.maximum(1.0, np.abs(cov).max(axis=(1, 2)))
    if np.any(np.abs(cov[:, 0, 1] - cov[:, 1, 0]) > 1e-9 * scale):
        raise ValueError("macierz kowariancji musi być symetryczna")
    return mean, cov, lead


def _floored(cov: NDArray) -> tuple[NDArray, NDArray, NDArray]:
    """Kowariancja z wartościami własnymi co najmniej MIN_SD_MM², najmniejsze i największe σ."""
    sym = 0.5 * (cov + np.swapaxes(cov, 1, 2))
    values, vectors = np.linalg.eigh(sym)
    scale = np.maximum(1.0, np.abs(values).max(axis=1))
    if np.any(values[:, 0] < -1e-9 * scale):
        raise ValueError("macierz kowariancji nie może mieć ujemnych wartości własnych")
    values = np.maximum(values, MIN_SD_MM**2)
    floored = np.einsum("nij,nj,nkj->nik", vectors, values, vectors)
    return floored, np.sqrt(values[:, 0]), np.sqrt(values[:, 1])


def _panels(mean: NDArray, sd_min: NDArray, sd_max: NDArray, refine: int) -> NDArray:
    """Liczba przedziałów kąta na sektor: przedział nie szerszy niż σ_min / max(ρ, σ_max)."""
    rho = np.hypot(mean[:, 0], mean[:, 1])
    width = sd_min / np.maximum(rho, sd_max)
    return np.ceil(_SECTOR_RAD / width).astype(int).clip(min=1) * refine


def _angle_nodes(panels: int) -> tuple[NDArray, NDArray, NDArray]:
    """Wagi i kierunki (sin θ, cos θ) węzłów kąta dla wszystkich sektorów; sektor i to i·18° ± 9°.

    Wynik zależy tylko od liczby przedziałów, więc małe siatki są zapamiętywane. Duże liczymy
    za każdym razem: jedna może zajmować kilkadziesiąt MB, a kilkaset takich kilka GB.
    """
    if panels <= _CACHED_PANELS:
        return _cached_angle_nodes(panels)
    return _make_angle_nodes(panels)


@lru_cache(maxsize=64)
def _cached_angle_nodes(panels: int) -> tuple[NDArray, NDArray, NDArray]:
    return _make_angle_nodes(panels)


def _make_angle_nodes(panels: int) -> tuple[NDArray, NDArray, NDArray]:
    edges = np.linspace(-_SECTOR_RAD / 2, _SECTOR_RAD / 2, panels + 1)
    half = np.diff(edges) / 2
    mid = (edges[:-1] + edges[1:]) / 2
    local = (mid[:, None] + half[:, None] * _GL_X[None, :]).ravel()
    weights = (half[:, None] * _GL_W[None, :]).ravel()
    centers = np.arange(_N_SECTORS) * _SECTOR_RAD
    theta = (centers[:, None] + local[None, :]).ravel()
    out = (np.tile(weights, _N_SECTORS), np.sin(theta), np.cos(theta))
    for array in out:
        array.flags.writeable = False
    return out


def _delta_ndtr(t1: NDArray, tail1: NDArray, t2: NDArray, tail2: NDArray) -> NDArray:
    """Φ(t2) − Φ(t1) dla t1 ≤ t2 z ogonów tail = Φ(−|t|), dokładnie także w górnym ogonie.

    Ogon liczymy raz na promień, a nie cztery razy na pierścień: to najdroższa część całki.
    """
    return np.where(t1 > 0, tail1 - tail2, np.where(t2 > 0, (1 - tail2) - tail1, tail2 - tail1))


def _ray_mass(
    mean: NDArray,
    cov: NDArray,
    radii: tuple[float, ...],
    panels: int,
    max_distance: float | None = None,
) -> NDArray:
    """Masa rozkładu w pierścieniach [radii[k], radii[k+1]] każdego sektora: (n, len−1, 20).

    Wszystkie punkty dostają tę samą liczbę przedziałów kąta, więc wynik punktu nie zależy od
    tego, z jakimi innymi punktami jest liczony. Promienie w całości dalej niż max_distance
    (odległość Mahalanobisa) mają masę 0.
    """
    weights, ux, uy = _angle_nodes(panels)
    det = cov[:, 0, 0] * cov[:, 1, 1] - cov[:, 0, 1] ** 2
    p00 = cov[:, 1, 1] / det
    p11 = cov[:, 0, 0] / det
    p01 = -cov[:, 0, 1] / det
    pmx = p00 * mean[:, 0] + p01 * mean[:, 1]
    pmy = p01 * mean[:, 0] + p11 * mean[:, 1]
    c = (mean[:, 0] * pmx + mean[:, 1] * pmy)[:, None]
    a = p00[:, None] * ux**2 + 2 * p01[:, None] * ux * uy + p11[:, None] * uy**2
    b = pmx[:, None] * ux + pmy[:, None] * uy
    norm = (1 / (2 * math.pi * np.sqrt(det)))[:, None]
    m = b / a
    s = 1 / np.sqrt(a)
    kappa = np.maximum(c - b * m, 0.0)
    keep = None
    if max_distance is not None:
        # Najbliższy środkowi rozkładu punkt promienia: r = m, a gdy m < 0, środek tarczy.
        keep = np.where(m > 0, kappa, c) <= max_distance**2
        weights, norm, c = (np.broadcast_to(v, keep.shape)[keep] for v in (weights, norm, c))
        a, b, m, s, kappa = a[keep], b[keep], m[keep], s[keep], kappa[keep]
    # Część z Φ: norm · exp(−κ/2) · m · s · √(2π) · ΔΦ.
    phi_factor = norm * np.exp(-kappa / 2) * m * s * math.sqrt(2 * math.pi)
    del kappa

    # Dla r = ∞ wystarczą liczby zamiast tablic zer i nieskończoności.
    def q_exp(r: float) -> NDArray | float:
        if math.isinf(r):
            return 0.0
        return np.exp(-(a * r * r - 2 * b * r + c) / 2)

    def t(r: float) -> NDArray | float:
        if math.isinf(r):
            return math.inf
        return (r - m) / s

    out = np.empty((mean.shape[0], len(radii) - 1, _N_SECTORS))
    e_low, t_low = q_exp(radii[0]), t(radii[0])
    tail_low = ndtr(-np.abs(t_low))
    for k in range(len(radii) - 1):
        e_high, t_high = q_exp(radii[k + 1]), t(radii[k + 1])
        tail_high = ndtr(-np.abs(t_high))
        delta = _delta_ndtr(t_low, tail_low, t_high, tail_high)
        mass = norm / a * (e_low - e_high) + phi_factor * delta
        mass *= weights
        if keep is not None:
            full = np.zeros(keep.shape)
            full[keep] = mass
            mass = full
        out[:, k, :] = mass.reshape(mean.shape[0], _N_SECTORS, -1).sum(axis=2)
        e_low, t_low, tail_low = e_high, t_high, tail_high
    return out


def _sector_masses(
    mean: ArrayLike,
    cov: ArrayLike,
    radii: tuple[float, ...],
    refine: int,
    max_bytes: int,
    max_distance: float | None = None,
) -> tuple[NDArray, tuple[int, ...]]:
    mean, cov, lead = _validate(mean, cov)
    cov, sd_min, sd_max = _floored(cov)
    panels = _panels(mean, sd_min, sd_max, refine)
    out = np.empty((mean.shape[0], len(radii) - 1, _N_SECTORS))
    for count in np.unique(panels):
        idx = np.flatnonzero(panels == count)
        nodes = int(count) * _NODES * _N_SECTORS
        chunk = max(1, min(max_bytes, _CACHE_BYTES) // (nodes * _BYTES_PER_NODE))
        for start in range(0, idx.size, chunk):
            part = idx[start : start + chunk]
            out[part] = _ray_mass(mean[part], cov[part], radii, int(count), max_distance)
    return out, lead


def segment_probabilities(
    mean: ArrayLike,
    cov: ArrayLike,
    *,
    max_bytes: int = MAX_BYTES,
    refine: int = 1,
    max_distance: float | None = None,
) -> NDArray[np.float64]:
    """Prawdopodobieństwa pól w kolejności SEGMENT_ORDER; "0" to r > 170 mm.

    mean (..., 2): środek rozkładu trafień w mm (punkt celowania + przesunięcie),
    cov (..., 2, 2) w mm². Zwraca (..., 63). Liczy porcjami w granicy max_bytes pamięci.
    refine > 1 zagęszcza kwadraturę kąta, tylko do sprawdzania dokładności.
    max_distance = d pomija promienie dalsze od środka rozkładu niż d odchyleń (Mahalanobis).
    Traci najwyżej exp(−d²/2) prawdopodobieństwa i przyspiesza mapy. Nie dla wiarygodności: tam
    liczą się też logarytmy bardzo małych prawdopodobieństw.
    """
    masses, lead = _sector_masses(mean, cov, _RADII, refine, max_bytes, max_distance)
    n = masses.shape[0]
    out = np.zeros((n, len(SEGMENT_ORDER)))
    out[:, _INDEX["DB"]] = masses[:, 0].sum(axis=1)
    out[:, _INDEX["SB"]] = masses[:, 1].sum(axis=1)
    out[:, _INDEX["0"]] = masses[:, 6].sum(axis=1)
    for i, number in enumerate(SECTORS):
        out[:, _INDEX[f"S{number}"]] = masses[:, 2, i] + masses[:, 4, i]
        out[:, _INDEX[f"T{number}"]] = masses[:, 3, i]
        out[:, _INDEX[f"D{number}"]] = masses[:, 5, i]
    np.clip(out, 0.0, 1.0, out=out)
    return out.reshape(lead + (len(SEGMENT_ORDER),))


def outside_probability(
    mean: ArrayLike, cov: ArrayLike, radius: float, *, max_bytes: int = MAX_BYTES
) -> NDArray[np.float64]:
    """P(r > radius) od środka tarczy, np. pudło poza tarczą dla radius = 225,5 mm."""
    masses, lead = _sector_masses(mean, cov, (radius, math.inf), 1, max_bytes)
    return np.clip(masses[:, 0].sum(axis=1), 0.0, 1.0).reshape(lead)


def segment_probability_map(mean: ArrayLike, cov: ArrayLike) -> dict[str, float]:
    """Prawdopodobieństwa pól dla jednego rozkładu jako słownik pole → prawdopodobieństwo."""
    probs = segment_probabilities(mean, cov)
    if probs.ndim != 1:
        raise ValueError("segment_probability_map przyjmuje jeden rozkład")
    return {name: float(p) for name, p in zip(SEGMENT_ORDER, probs, strict=True)}
