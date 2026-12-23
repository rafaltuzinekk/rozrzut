"""Plik z rzutami: wczytywanie, sprawdzanie, łączenie eksportów CSV i wersja publiczna.

Format kolumn opisuje data/README.md, reguły sprawdzania sekcja „Plik z rzutami” w docs/SPEC.md.
Komunikaty są po polsku, bo trafiają do użytkownika.
"""

import csv
import io
import math
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

from rozrzut.board import (
    R_DOUBLE_OUTER,
    SEGMENTS,
    TARGETS,
    segment_at,
    target_center,
)

BASE_COLUMNS = (
    "session_id",
    "target",
    "target_x_mm",
    "target_y_mm",
    "throw_no",
    "visit",
    "dart",
    "x_mm",
    "y_mm",
    "segment",
    "time_iso",
)
UPDATED_COLUMN = "session_updated_iso"
MERGE_SOURCE = "łączenie plików"

TARGET_TOLERANCE_MM = 0.01
# Krawędź tarczy 225,5 mm plus 0,1 mm na zaokrąglenie współrzędnych.
MISS_MAX_R_MM = 225.6

# Tylko cyfry 0–9: bez re.ASCII \d pasuje też do cyfr innych pism, a aplikacja ich nie czyta.
_NUMBER = re.compile(r"[+-]?\d+(\.\d+)?", re.ASCII)
_POSITIVE_INT = re.compile(r"[1-9]\d{0,8}", re.ASCII)
# Godzina 00–23: fromisoformat przyjąłby też 24:00 jako północ następnego dnia.
_TIMESTAMP = re.compile(
    r"\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?Z", re.ASCII
)
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}", re.ASCII)


@dataclass(frozen=True)
class Throw:
    session_id: str
    target: str
    # Środek celu wynika z celu, więc inne zaokrąglenie to nie inna treść serii.
    target_x_mm: float = field(compare=False)
    target_y_mm: float = field(compare=False)
    throw_no: int
    visit: int
    dart: int
    x_mm: float | None
    y_mm: float | None
    segment: str
    time: datetime | date
    line: int = field(compare=False)


@dataclass(frozen=True)
class Series:
    session_id: str
    target: str
    updated: datetime | None
    throws: tuple[Throw, ...]
    source: str = field(compare=False)


@dataclass(frozen=True)
class Issue:
    source: str
    line: int | None
    message: str

    def __str__(self) -> str:
        where = self.source if self.line is None else f"{self.source}, wiersz {self.line}"
        return f"{where}: {self.message}"


class _IssuesError(ValueError):
    def __init__(self, issues: Iterable[Issue]) -> None:
        self.issues = tuple(issues)
        super().__init__("\n".join(str(issue) for issue in self.issues))


class ThrowsFileError(_IssuesError):
    """Plik z rzutami ma błędy. Pole issues zawiera wszystkie, posortowane po wierszu."""


class MergeError(_IssuesError):
    """Pliki z rzutami nie dają się połączyć."""


@dataclass
class _Row:
    line: int
    values: dict[str, object]  # tylko pola, które dały się odczytać
    raw: dict[str, str]


class _Collector:
    def __init__(self, source: str) -> None:
        self.source = source
        self.issues: list[Issue] = []

    def add(self, line: int | None, message: str) -> None:
        self.issues.append(Issue(self.source, line, message))


# --- odczyt pojedynczych pól ----------------------------------------------------------------


def _parse_number(text: str) -> float | None:
    if not _NUMBER.fullmatch(text):
        return None
    value = float(text)
    return value if math.isfinite(value) else None


def _parse_timestamp(text: str) -> datetime | None:
    if not _TIMESTAMP.fullmatch(text):
        return None
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def _parse_date(text: str) -> date | None:
    if not _DATE.fullmatch(text):
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _fmt(value: float) -> str:
    return f"{value:g}".replace(".", ",")


# --- nagłówek -------------------------------------------------------------------------------


def _check_header(header: list[str], line: int, out: _Collector) -> bool:
    """Sprawdza nagłówek. Zwraca True, gdy plik jest w wersji surowej (ma session_updated_iso)."""
    if len(header) == 1 and ";" in header[0]:
        out.add(line, "separatorem kolumn ma być przecinek, a nagłówek zawiera średniki")
        return False
    seen: set[str] = set()
    for name in header:
        if name in seen:
            out.add(line, f"kolumna {name} występuje więcej niż raz")
        seen.add(name)
    unknown = [name for name in header if name not in BASE_COLUMNS and name != UPDATED_COLUMN]
    if unknown:
        out.add(line, "nieznane kolumny: " + ", ".join(unknown))
    missing = [name for name in BASE_COLUMNS if name not in seen]
    if missing:
        out.add(line, "brak kolumn: " + ", ".join(missing))
    return UPDATED_COLUMN in seen


# --- pojedynczy wiersz ----------------------------------------------------------------------


def _check_row(line: int, raw: dict[str, str], is_raw: bool, out: _Collector) -> _Row:
    values: dict[str, object] = {}

    if raw["session_id"]:
        values["session_id"] = raw["session_id"]
    else:
        out.add(line, "pusty session_id")

    for name in ("throw_no", "visit", "dart"):
        if _POSITIVE_INT.fullmatch(raw[name]):
            values[name] = int(raw[name])
        else:
            out.add(line, f"{name} ma być dodatnią liczbą całkowitą, a jest {raw[name]!r}")

    for name in ("target_x_mm", "target_y_mm"):
        number = _parse_number(raw[name])
        if number is None:
            out.add(line, f"{name}: oczekiwano liczby, a jest {raw[name]!r}")
        else:
            values[name] = number

    target = raw["target"]
    if target in TARGETS:
        values["target"] = target
        if "target_x_mm" in values and "target_y_mm" in values:
            cx, cy = target_center(target)
            tx, ty = values["target_x_mm"], values["target_y_mm"]
            assert isinstance(tx, float) and isinstance(ty, float)
            if math.hypot(tx - cx, ty - cy) > TARGET_TOLERANCE_MM + 1e-9:
                out.add(
                    line,
                    f"środek celu {target} ({_fmt(tx)}; {_fmt(ty)}) różni się od reguły "
                    f"({cx:.2f}; {cy:.2f}) o więcej niż 0,01 mm".replace(".", ","),
                )
    else:
        out.add(line, f"nieznany cel {target!r}")

    if "throw_no" in values and "visit" in values and "dart" in values:
        no = values["throw_no"]
        assert isinstance(no, int)
        visit, dart = (no - 1) // 3 + 1, (no - 1) % 3 + 1
        if values["visit"] != visit:
            out.add(
                line, f"visit {values['visit']} nie pasuje do throw_no {no} (powinno być {visit})"
            )
        if values["dart"] != dart:
            out.add(line, f"dart {values['dart']} nie pasuje do throw_no {no} (powinno być {dart})")

    _check_position(line, raw, values, out)

    if is_raw:
        stamp = _parse_timestamp(raw["time_iso"])
        if stamp is None:
            out.add(
                line, f"time_iso: oczekiwano RRRR-MM-DDTGG:MM:SS.sssZ, a jest {raw['time_iso']!r}"
            )
        else:
            values["time"] = stamp
        updated = _parse_timestamp(raw[UPDATED_COLUMN])
        if updated is None:
            out.add(
                line,
                f"session_updated_iso: oczekiwano RRRR-MM-DDTGG:MM:SS.sssZ, "
                f"a jest {raw[UPDATED_COLUMN]!r}",
            )
        else:
            values["updated"] = updated
    else:
        day = _parse_date(raw["time_iso"])
        if day is None:
            out.add(
                line,
                f"time_iso: plik bez session_updated_iso to wersja publiczna, oczekiwano samej "
                f"daty RRRR-MM-DD, a jest {raw['time_iso']!r}",
            )
        else:
            values["time"] = day

    return _Row(line, values, raw)


def _check_position(
    line: int, raw: dict[str, str], values: dict[str, object], out: _Collector
) -> None:
    segment = raw["segment"]
    known_segment = segment in SEGMENTS or segment == "X"
    if known_segment:
        values["segment"] = segment
    else:
        out.add(line, f"nieznane pole {segment!r}")

    x_text, y_text = raw["x_mm"], raw["y_mm"]
    if (x_text == "") != (y_text == ""):
        out.add(line, "podana tylko jedna współrzędna; puste mają być obie albo żadna")
        return
    if x_text == "":
        values["x_mm"] = values["y_mm"] = None
        if known_segment and segment not in {"0", "X"}:
            out.add(line, f"pole {segment} bez pozycji; bez pozycji wolno zapisać tylko 0 i X")
        return

    x, y = _parse_number(x_text), _parse_number(y_text)
    for name, text, number in (("x_mm", x_text, x), ("y_mm", y_text, y)):
        if number is None:
            out.add(line, f"{name}: oczekiwano liczby, a jest {text!r}")
    if x is None or y is None:
        return
    values["x_mm"], values["y_mm"] = x, y
    if not known_segment:
        return

    r = round(math.hypot(x, y), 9)
    if segment == "X":
        out.add(line, "lotka odbita (X) nie może mieć pozycji")
    elif segment == "0":
        if r <= R_DOUBLE_OUTER:
            out.add(line, f"pudło 0 z pozycją w polu punktowanym (r = {_fmt(r)} mm ≤ 170 mm)")
        elif r > MISS_MAX_R_MM:
            out.add(line, f"pudło 0 z pozycją poza tarczą (r = {_fmt(r)} mm > 225,6 mm)")
    else:
        expected = segment_at(x, y)
        if expected != segment:
            out.add(line, f"pole {segment} różni się od wyznaczonego ze współrzędnych ({expected})")


# --- serie ----------------------------------------------------------------------------------


def _check_series(rows: list[_Row], out: _Collector, check_gaps: bool) -> None:
    session_id = rows[0].raw["session_id"]
    # Wiersz ze złym celem albo złą datą ma już własny błąd. Do porównania bierzemy tylko wiersze
    # z poprawną wartością, a wzorem jest pierwszy z nich, żeby nie obwiniać poprawnych wierszy.
    with_target = [row for row in rows if "target" in row.values]
    for row in with_target[1:]:
        reference = with_target[0]
        if row.values["target"] != reference.values["target"]:
            out.add(
                row.line,
                f"cel {row.values['target']}, a seria {session_id} ma cel "
                f"{reference.values['target']} (wiersz {reference.line})",
            )
    with_update = [row for row in rows if "updated" in row.values]
    for row in with_update[1:]:
        reference = with_update[0]
        if row.values["updated"] != reference.values["updated"]:
            out.add(
                row.line,
                f"session_updated_iso {row.raw[UPDATED_COLUMN]}, a seria {session_id} ma "
                f"{reference.raw[UPDATED_COLUMN]} (wiersz {reference.line})",
            )

    if any("throw_no" not in row.values for row in rows):
        return
    by_number: dict[object, _Row] = {}
    for row in sorted(rows, key=lambda r: r.line):
        no = row.values["throw_no"]
        if no in by_number:
            out.add(
                row.line, f"throw_no {no} powtórzony (pierwszy raz w wierszu {by_number[no].line})"
            )
        else:
            by_number[no] = row
    if not check_gaps:
        return
    for expected, no in enumerate(sorted(by_number), start=1):
        if no != expected:
            after = f"po {expected - 1} jest {no}" if expected > 1 else f"pierwszy jest {no}"
            out.add(
                by_number[no].line,
                f"throw_no w serii {session_id} ma być kolejny od 1, a {after}",
            )
            break


def _build_series(rows: list[_Row], source: str) -> Series:
    throws = []
    for row in sorted(rows, key=lambda r: r.values["throw_no"]):
        v = row.values
        throws.append(
            Throw(
                session_id=v["session_id"],
                target=v["target"],
                target_x_mm=v["target_x_mm"],
                target_y_mm=v["target_y_mm"],
                throw_no=v["throw_no"],
                visit=v["visit"],
                dart=v["dart"],
                x_mm=v["x_mm"],
                y_mm=v["y_mm"],
                segment=v["segment"],
                time=v["time"],
                line=row.line,
            )
        )
    first = throws[0]
    updated = rows[0].values.get("updated")
    return Series(first.session_id, first.target, updated, tuple(throws), source)


def _order_key(series: Series) -> tuple[str, str]:
    return (series.throws[0].time.isoformat(), series.session_id)


# --- API ------------------------------------------------------------------------------------


def parse_throws(text: str, source: str = "<tekst>") -> list[Series]:
    """Wczytuje i sprawdza cały plik. Przy błędach rzuca ThrowsFileError ze wszystkimi naraz."""
    out = _Collector(source)
    text = text.removeprefix("\ufeff")
    reader = csv.reader(io.StringIO(text, newline=""))
    header: list[str] | None = None
    rows: list[_Row] = []
    # Czy każdy wiersz dał się przypisać do serii. Jeśli nie, luka w throw_no może wynikać
    # z tego wiersza, więc wtedy luk nie zgłaszamy. Pozostałe kontrole serii działają zawsze.
    complete = True
    line = 1
    try:
        while True:
            # Rekord może zajmować kilka linii (pole w cudzysłowie ze znakiem nowej linii),
            # więc numerem wiersza jest linia, w której się zaczyna, a nie line_num po odczycie.
            line = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                break
            if not cells or cells == [""]:
                continue
            if header is None:
                header = cells
                is_raw = _check_header(header, line, out)
                if out.issues:
                    raise ThrowsFileError(out.issues)
                continue
            if len(cells) != len(header):
                out.add(line, f"wiersz ma {len(cells)} pól, a nagłówek {len(header)}")
                complete = False
                continue
            row = _check_row(line, dict(zip(header, cells, strict=True)), is_raw, out)
            complete = complete and "session_id" in row.values
            rows.append(row)
    except csv.Error as error:
        out.add(line, f"niepoprawny CSV: {error}")
        raise ThrowsFileError(out.issues) from error
    if header is None:
        out.add(None, "plik jest pusty: brak nagłówka")
        raise ThrowsFileError(out.issues)

    groups: dict[str, list[_Row]] = {}
    for row in rows:
        if "session_id" in row.values:
            groups.setdefault(row.raw["session_id"], []).append(row)
    for group in groups.values():
        _check_series(group, out, check_gaps=complete)

    if out.issues:
        ordered = sorted(enumerate(out.issues), key=lambda p: (p[1].line or 0, p[0]))
        raise ThrowsFileError(issue for _, issue in ordered)
    return sorted((_build_series(g, source) for g in groups.values()), key=_order_key)


def read_throws(path: str | Path) -> list[Series]:
    """Wczytuje plik z dysku. Akceptuje BOM i końce linii CRLF, CR i LF."""
    path = Path(path)
    data = path.read_bytes()
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        issue = Issue(path.name, None, "plik nie jest w UTF-8")
        raise ThrowsFileError([issue]) from error
    return parse_throws(text, source=path.name)


def merge_series(files: Iterable[Sequence[Series]]) -> list[Series]:
    """Łączy serie z kilku plików. Wynik nie zależy od kolejności plików.

    Dla każdej serii wygrywa wersja z najpóźniejszym session_updated_iso. Ta sama chwila przy
    różnej treści to błąd. Wersji publicznej (bez session_updated_iso) nie łączy się z niczym:
    jej serie mają inne session_id niż w eksportach, więc te same rzuty liczyłyby się dwa razy.
    """
    files = [list(file) for file in files]
    raw_sources = sorted({s.source for f in files for s in f if s.updated is not None})
    public_sources = sorted({s.source for f in files for s in f if s.updated is None})
    if public_sources and raw_sources:
        raise MergeError(
            [
                Issue(
                    MERGE_SOURCE,
                    None,
                    "nie można łączyć wersji surowej ("
                    + ", ".join(raw_sources)
                    + ") z publiczną ("
                    + ", ".join(public_sources)
                    + "): te same rzuty mają w nich inne session_id",
                )
            ]
        )
    if len(public_sources) > 1:
        raise MergeError(
            [
                Issue(
                    MERGE_SOURCE,
                    None,
                    "wersja publiczna to jeden plik, a podano kilka: " + ", ".join(public_sources),
                )
            ]
        )

    versions: dict[str, list[Series]] = {}
    for file in files:
        for series in file:
            versions.setdefault(series.session_id, []).append(series)

    merged: list[Series] = []
    issues: list[Issue] = []
    for session_id, candidates in sorted(versions.items()):
        if public_sources and len(candidates) > 1:
            issues.append(Issue(MERGE_SOURCE, None, f"seria {session_id} powtarza się"))
            continue
        latest = (
            max(c.updated for c in candidates if c.updated is not None) if raw_sources else None
        )
        newest = sorted((c for c in candidates if c.updated == latest), key=lambda c: c.source)
        if any(c != newest[0] for c in newest[1:]):
            sources = ", ".join(sorted({c.source for c in newest}))
            issues.append(
                Issue(
                    MERGE_SOURCE,
                    None,
                    f"seria {session_id} ma tę samą chwilę session_updated_iso "
                    f"{latest.isoformat() if latest else ''} i różną treść w plikach: {sources}",
                )
            )
            continue
        merged.append(newest[0])
    if issues:
        raise MergeError(issues)
    return sorted(merged, key=_order_key)


def load_throws(paths: Iterable[str | Path]) -> list[Series]:
    """Wczytuje kilka plików i łączy je. Najpierw zgłasza błędy ze wszystkich plików naraz."""
    files: list[list[Series]] = []
    issues: list[Issue] = []
    for path in paths:
        try:
            files.append(read_throws(path))
        except ThrowsFileError as error:
            issues.extend(error.issues)
    if issues:
        raise ThrowsFileError(issues)
    return merge_series(files)


def _position_text(value: float | None) -> str:
    """Współrzędna bez zaokrąglania; None to puste pole, nigdy zero."""
    if value is None:
        return ""
    text = format(Decimal(repr(value)), "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def format_public(series: Iterable[Series]) -> str:
    """Tekst wersji publicznej z eksportów, już połączonych przez load_throws.

    Serie dostają numery s1, s2… w kolejności rozpoczęcia, z time_iso zostaje data UTC,
    a session_updated_iso znika. Reszta kolumn się nie zmienia.
    """
    ordered = sorted(series, key=_order_key)
    seen: set[str] = set()
    for s in ordered:
        if s.updated is None:
            raise ValueError(f"seria {s.session_id} jest już w wersji publicznej")
        if s.session_id in seen:
            raise ValueError(f"seria {s.session_id} powtarza się; najpierw połącz pliki")
        seen.add(s.session_id)

    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(BASE_COLUMNS)
    for number, s in enumerate(ordered, start=1):
        for t in s.throws:
            row = {
                "session_id": f"s{number}",
                "target": t.target,
                "target_x_mm": f"{t.target_x_mm:.2f}",
                "target_y_mm": f"{t.target_y_mm:.2f}",
                "throw_no": t.throw_no,
                "visit": t.visit,
                "dart": t.dart,
                "x_mm": _position_text(t.x_mm),
                "y_mm": _position_text(t.y_mm),
                "segment": t.segment,
                # Eksport ma czas tylko w UTC, więc początek zapisu to data UTC.
                "time_iso": t.time.isoformat()[:10],
            }
            writer.writerow([row[name] for name in BASE_COLUMNS])
    return out.getvalue()
