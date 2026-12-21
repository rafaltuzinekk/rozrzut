"""Gdzie celować: oczekiwane punkty jednej lotki dla punktu celowania.

Zasady są w docs/SPEC.md, punkt „Gdzie celować”. Profil zmienia się z punktem celowania
(profiles_at), a prawdopodobieństwa pól liczy segment_probabilities. Wynik z 3 lotek to
3 × wynik jednej.
"""

import numpy as np
from numpy.typing import ArrayLike, NDArray

from rozrzut.board import segment_score
from rozrzut.fields import SEGMENT_ORDER, segment_probabilities
from rozrzut.profile import H_DEFAULT_MM, K_DEFAULT, Profile, TargetInput, profiles_at

# Tyle punktów liczymy naraz: tablica prawdopodobieństw 2048 × 63 to ok. 1 MB.
CHUNK_POINTS = 2048

_SCORES = np.array([segment_score(name) for name in SEGMENT_ORDER], dtype=float)


def expected_points(
    points: ArrayLike,
    shared: Profile,
    targets: TargetInput,
    *,
    k: float = K_DEFAULT,
    h: float = H_DEFAULT_MM,
    chunk: int = CHUNK_POINTS,
) -> NDArray[np.float64]:
    """Oczekiwane punkty jednej lotki dla punktów celowania (n, 2) w mm.

    Liczy porcjami po chunk punktów; wynik nie zależy od wielkości porcji.
    """
    if chunk < 1:
        raise ValueError("porcja musi mieć co najmniej 1 punkt")
    points = np.asarray(points, dtype=float)
    if points.ndim != 2 or points.shape[1] != 2:
        raise ValueError(f"punkty mają mieć kształt (n, 2), a mają {points.shape}")
    out = np.empty(points.shape[0])
    for start in range(0, points.shape[0], chunk):
        part = points[start : start + chunk]
        shifts, covs = profiles_at(part, shared, targets, k=k, h=h)
        out[start : start + chunk] = segment_probabilities(part + shifts, covs) @ _SCORES
    return out
