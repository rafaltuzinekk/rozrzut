"""Geometria tarczy: punkt w mm na pole i punkty.

Układ współrzędnych: środek tarczy w (0, 0), x w prawo, y w górę, milimetry.
"""

import math
from typing import Literal

R_DOUBLE_BULL = 6.35
R_SINGLE_BULL = 15.9
R_TREBLE_INNER = 99.0
R_TREBLE_OUTER = 107.0
R_DOUBLE_INNER = 162.0
R_DOUBLE_OUTER = 170.0
R_BOARD_EDGE = 225.5

R_TREBLE_TARGET = 103.0
R_DOUBLE_TARGET = 166.0
# Środki pojedynczych pól: część wewnętrzna (przy środku tarczy) i zewnętrzna.
R_SINGLE_TARGETS = {"inner": 57.5, "outer": 134.5}

SECTORS: tuple[int, ...] = (20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5)
SECTOR_DEG = 18.0

SEGMENTS: frozenset[str] = frozenset(
    {"DB", "SB", "0"} | {f"{ring}{n}" for ring in "SDT" for n in range(1, 21)}
)
TARGETS: frozenset[str] = frozenset(
    {"BULL"} | {f"{ring}{n}" for ring in "TD" for n in range(1, 21)}
)

# Zaokrąglenie przed porównaniem z granicą, żeby szum zmiennoprzecinkowy nie przesuwał punktów
# leżących dokładnie na granicy, np. r = 6,35 albo (20, 20).
_DIGITS = 9


def _radius(x: float, y: float) -> float:
    return round(math.hypot(x, y), _DIGITS)


def _sector(x: float, y: float) -> int:
    """Numer sektora. Granica należy do sektora, który zaczyna się na niej zgodnie z zegarem."""
    clockwise_from_top = math.degrees(math.atan2(x, y))
    shifted = round((clockwise_from_top + 360 + SECTOR_DEG / 2) % 360, _DIGITS) % 360
    return SECTORS[int(shifted // SECTOR_DEG)]


def segment_at(x: float, y: float) -> str:
    """Pole trafienia. Wszystko dalej niż 170 mm od środka to "0", także poza tarczą."""
    r = _radius(x, y)
    if r <= R_DOUBLE_BULL:
        return "DB"
    if r <= R_SINGLE_BULL:
        return "SB"
    if r > R_DOUBLE_OUTER:
        return "0"
    if R_TREBLE_INNER <= r <= R_TREBLE_OUTER:
        ring = "T"
    elif r >= R_DOUBLE_INNER:
        ring = "D"
    else:
        ring = "S"
    return f"{ring}{_sector(x, y)}"


def is_on_board(x: float, y: float) -> bool:
    """Czy lotka jest w tarczy (r ≤ 225,5 mm), niezależnie od tego, czy punktuje."""
    return _radius(x, y) <= R_BOARD_EDGE


def segment_score(segment: str) -> int:
    """Punkty za pole. "0" (pudło) i "X" (odbita) dają 0."""
    if segment in {"0", "X"}:
        return 0
    if segment == "SB":
        return 25
    if segment == "DB":
        return 50
    if segment not in SEGMENTS:
        raise ValueError(f"nieznane pole: {segment!r}")
    return {"S": 1, "D": 2, "T": 3}[segment[0]] * int(segment[1:])


def target_center(target: str) -> tuple[float, float]:
    """Środek celu: BULL w (0, 0), Tn na r = 103, Dn na r = 166, na środku kąta sektora."""
    if target not in TARGETS:
        raise ValueError(f"nieznany cel: {target!r}")
    if target == "BULL":
        return (0.0, 0.0)
    return _sector_point(int(target[1:]), R_TREBLE_TARGET if target[0] == "T" else R_DOUBLE_TARGET)


def single_center(number: int, part: Literal["inner", "outer"]) -> tuple[float, float]:
    """Środek pojedynczego pola: wewnętrzna część na r = 57,5, zewnętrzna na r = 134,5.

    To cel w grze, a nie cel serii treningowej, dlatego nie ma go w TARGETS.
    """
    if number not in SECTORS:
        raise ValueError(f"nieznany numer pola: {number!r}")
    if part not in R_SINGLE_TARGETS:
        raise ValueError(f"nieznana część pojedynczego pola: {part!r}")
    return _sector_point(number, R_SINGLE_TARGETS[part])


def _sector_point(number: int, r: float) -> tuple[float, float]:
    angle = math.radians(SECTORS.index(number) * SECTOR_DEG)
    return (r * math.sin(angle), r * math.cos(angle))
