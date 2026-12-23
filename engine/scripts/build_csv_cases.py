"""Pliki CSV, które aplikacja ma przyjąć albo odrzucić tak jak silnik → shared/csv_cases.json.

Uruchomienie z engine/: uv run python scripts/build_csv_cases.py
Potrzebne po zmianie throws.py albo przypadków poniżej. Odpowiedzi daje silnik, a ich poprawność
sprawdzają test_throws.py i test_merge.py.

Przy błędach zapisujemy tylko numery wierszy: treść komunikatów w aplikacji może być inna.
"""

import base64
import json
import re
import sys
from datetime import date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from rozrzut.throws import MergeError, Series, ThrowsFileError, merge_series, read_throws

ROOT = Path(__file__).resolve().parents[2]
CASES_FILE = ROOT / "shared" / "csv_cases.json"
COMMAND = "uv run python scripts/build_csv_cases.py"
NOTE = "Odpowiedzi silnika w Pythonie do sprawdzenia TypeScriptu."

HEADER = (
    "session_id,target,target_x_mm,target_y_mm,throw_no,visit,dart,x_mm,y_mm,segment,"
    "time_iso,session_updated_iso"
)
COLUMNS = HEADER.split(",")
RAW = (
    HEADER,
    "a1,T20,0.00,103.00,1,1,1,0,103,T20,2026-12-20T10:00:01.000Z,2026-12-20T10:05:00.000Z",
    "a1,T20,0.00,103.00,2,1,2,5.2,95.1,S20,2026-12-20T10:00:02.000Z,2026-12-20T10:05:00.000Z",
    "a1,T20,0.00,103.00,3,1,3,2,180,0,2026-12-20T10:00:03.000Z,2026-12-20T10:05:00.000Z",
    "a1,T20,0.00,103.00,4,2,1,,,0,2026-12-20T10:01:01.000Z,2026-12-20T10:05:00.000Z",
    "a1,T20,0.00,103.00,5,2,2,,,X,2026-12-20T10:01:02.000Z,2026-12-20T10:05:00.000Z",
    "b2,BULL,0.00,0.00,1,1,1,3,-2,DB,2026-12-20T11:00:01.000Z,2026-12-20T11:00:09.500Z",
    "b2,BULL,0.00,0.00,2,1,2,-30,-5,S8,2026-12-20T11:00:02.000Z,2026-12-20T11:00:09.500Z",
)
ANY, X, MISS, NO_POSITION, BOUNCE = 3, 3, 4, 5, 6  # numery wierszy w RAW, nagłówek = 1


def text(lines: list[str] | tuple[str, ...], end: str = "\n") -> str:
    return "".join(line + end for line in lines)


def edited(row: int, lines: tuple[str, ...] = RAW, **changes: object) -> tuple[str, ...]:
    """Plik z podanymi polami zmienionymi w jednym wierszu."""
    cells = lines[row - 1].split(",")
    for column, value in changes.items():
        cells[COLUMNS.index(column)] = str(value)
    return (*lines[: row - 1], ",".join(cells), *lines[row:])


def renumbered(row: int, number: int, lines: tuple[str, ...] = RAW) -> tuple[str, ...]:
    visit, dart = (number - 1) // 3 + 1, (number - 1) % 3 + 1
    return edited(row, lines, throw_no=number, visit=visit, dart=dart)


def public() -> tuple[str, ...]:
    rows = [line.rsplit(",", 1)[0] for line in RAW]
    return tuple(re.sub(r"T\d\d:[\d:.]+Z$", "", row) for row in rows)


def with_target(target: str, x: str, y: str, hit: str) -> tuple[str, ...]:
    """Seria z jedną lotką w podany cel. hit to „x,y,pole”."""
    stamp = "2026-12-20T10:00:01.000Z"
    return (HEADER, f"t,{target},{x},{y},1,1,1,{hit},{stamp},{stamp}")


ROW_EDITS: dict[str, tuple[int, dict[str, object]]] = {
    # liczby
    "tekst zamiast liczby": (X, {"x_mm": "abc"}),
    "nan": (X, {"y_mm": "nan"}),
    "inf": (X, {"x_mm": "inf"}),
    "przecinek dziesiętny": (X, {"x_mm": '"5,2"'}),
    "spacja przed liczbą": (X, {"x_mm": " 5.2"}),
    "spacja po liczbie": (X, {"x_mm": "5.2 "}),
    "wykładnik": (X, {"x_mm": "1e-7"}),
    "kropka bez cyfr po niej": (X, {"x_mm": "5."}),
    "kropka bez cyfr przed nią": (X, {"x_mm": ".5"}),
    "podkreślenie w liczbie": (X, {"x_mm": "5_2"}),
    "szesnastkowo": (X, {"x_mm": "0x5"}),
    "cyfry spoza ASCII": (X, {"x_mm": "٥.٢"}),
    "liczba za duża na float": (MISS, {"x_mm": "9" * 400}),
    "plus i zera na początku": (X, {"x_mm": "+005.20"}),
    "minus zero": (2, {"x_mm": "-0"}),
    "bardzo mała liczba": (2, {"x_mm": "0.0000001"}),
    "dużo cyfr po kropce": (X, {"x_mm": "5.20000000000000017"}),
    "środek celu tekstem": (X, {"target_x_mm": "zero"}),
    "pusty środek celu": (X, {"target_y_mm": ""}),
    # numery
    "throw_no z kropką": (X, {"throw_no": "2.0"}),
    "throw_no z zerem na początku": (X, {"throw_no": "02"}),
    "throw_no dłuższe niż 9 cyfr": (X, {"throw_no": "1" * 10}),
    "throw_no puste": (X, {"throw_no": ""}),
    "visit zero": (X, {"visit": 0}),
    "visit niezgodne": (X, {"visit": 2}),
    "dart niezgodne": (X, {"dart": 3}),
    "visit i dart niezgodne": (X, {"visit": 2, "dart": 3}),
    "pusty session_id": (X, {"session_id": ""}),
    # cele i pola
    "nieznany cel": (X, {"target": "T21"}),
    "cel z zerem na początku": (X, {"target": "T05"}),
    "cel małą literą": (X, {"target": "t20"}),
    "cel w pojedyncze pole": (X, {"target": "S20"}),
    "cel ze spacją": (X, {"target": "T20 "}),
    "inny cel w serii": (X, {"target": "D20", "target_y_mm": "166.00"}),
    "zły cel w pierwszym wierszu": (2, {"target": "T21"}),
    "środek innego celu": (7, {"target_y_mm": "103.00"}),
    "środek celu dokładnie w tolerancji": (X, {"target_x_mm": "-0.01"}),
    "środek celu tuż za tolerancją": (X, {"target_x_mm": "0.012"}),
    "środek celu, tolerancja to odległość": (X, {"target_x_mm": "0.008", "target_y_mm": "103.008"}),
    "nieznane pole": (X, {"segment": "T21"}),
    "pole z zerem na początku": (X, {"segment": "S05"}),
    "odbita małą literą": (X, {"segment": "x"}),
    "pole puste": (X, {"segment": ""}),
    "pole różne od współrzędnych": (X, {"segment": "T20"}),
    # pozycje
    "tylko y": (X, {"x_mm": ""}),
    "tylko x": (X, {"y_mm": ""}),
    "pudło z jedną współrzędną": (NO_POSITION, {"x_mm": 1}),
    "pole bez pozycji": (NO_POSITION, {"segment": "S20"}),
    "nieznane pole bez pozycji": (NO_POSITION, {"segment": "Z"}),
    "odbita z pozycją": (BOUNCE, {"x_mm": 0, "y_mm": 103}),
    "pudło za podwójną": (MISS, {"x_mm": 0, "y_mm": "170.1"}),
    "pudło na 225,6 mm": (MISS, {"x_mm": 0, "y_mm": "225.6"}),
    "pudło na 225,7 mm": (MISS, {"x_mm": 0, "y_mm": "225.7"}),
    "pudło na granicy podwójnej": (MISS, {"x_mm": 0, "y_mm": 170}),
    "pudło w środku tarczy": (MISS, {"x_mm": 0, "y_mm": 0}),
    # czas
    "czas ze spacją zamiast T": (X, {"time_iso": "2026-12-20 10:00:02"}),
    "czas z przesunięciem strefy": (X, {"time_iso": "2026-12-20T10:00:02+01:00"}),
    "czas bez Z": (X, {"time_iso": "2026-12-20T10:00:02"}),
    "sama data w eksporcie": (X, {"time_iso": "2026-12-20"}),
    "pusty czas": (X, {"time_iso": ""}),
    "30 lutego": (X, {"time_iso": "2026-02-30T10:00:02.000Z"}),
    "29 lutego w roku przestępnym": (X, {"time_iso": "2028-02-29T10:00:02.000Z"}),
    "29 lutego 2100": (X, {"time_iso": "2100-02-29T10:00:02.000Z"}),
    "miesiąc 13": (X, {"time_iso": "2026-13-01T10:00:02.000Z"}),
    "dzień 00": (X, {"time_iso": "2026-12-00T10:00:02.000Z"}),
    "rok 0000": (X, {"time_iso": "0000-12-20T10:00:02Z"}),
    "rok 0001": (X, {"time_iso": "0001-01-01T00:00:00Z"}),
    "godzina 24": (X, {"time_iso": "2026-12-20T24:00:00.000Z"}),
    "minuta 60": (X, {"time_iso": "2026-12-20T10:60:00.000Z"}),
    "sekunda 60": (X, {"time_iso": "2026-12-20T10:00:60Z"}),
    "czas bez ułamka": (X, {"time_iso": "2026-12-20T10:00:02Z"}),
    "ułamek z 1 cyfrą": (X, {"time_iso": "2026-12-20T10:00:02.5Z"}),
    "ułamek z 6 cyframi": (X, {"time_iso": "2026-12-20T10:00:02.123456Z"}),
    "ułamek z 7 cyframi": (X, {"time_iso": "2026-12-20T10:00:02.1234567Z"}),
    "cyfra spoza ASCII w czasie": (X, {"time_iso": "202٦-12-20T10:00:02.000Z"}),
    "zła chwila zmiany": (X, {"session_updated_iso": "wczoraj"}),
    "zła chwila zmiany w pierwszym wierszu": (2, {"session_updated_iso": "wczoraj"}),
    "różne chwile zmiany": (4, {"session_updated_iso": "2026-12-20T10:06:00.000Z"}),
    "ta sama chwila zmiany inaczej zapisana": (4, {"session_updated_iso": "2026-12-20T10:05:00Z"}),
    # cudzysłowy
    "pole w cudzysłowie": (X, {"x_mm": '"5.2"'}),
    "tekst po zamkniętym cudzysłowie": (X, {"x_mm": '"5".2'}),
    "cudzysłów w środku pola": (X, {"x_mm": '5.2"'}),
}


def file_cases() -> dict[str, str | bytes]:
    raw = text(RAW)
    rows = [line.split(",") for line in RAW]
    broken_row = (*RAW[:2], RAW[2] + ",1", *RAW[3:])
    header, first, *rest = RAW
    cases: dict[str, str | bytes] = {
        "poprawny eksport": raw,
        "poprawna wersja publiczna": text(public()),
        "sam nagłówek": text(RAW[:1]),
        "sam nagłówek wersji publicznej": text(public()[:1]),
        "bez nowej linii na końcu": raw.rstrip("\n"),
        "BOM": b"\xef\xbb\xbf" + raw.encode(),
        "dwa BOM-y": b"\xef\xbb\xbf\xef\xbb\xbf" + raw.encode(),
        "CRLF": text(RAW, "\r\n"),
        "CR": text(RAW, "\r"),
        "pomieszane końce linii": text(RAW[:3], "\r\n") + text(RAW[3:5], "\r") + text(RAW[5:]),
        "puste linie": "\n\n" + header + "\n\r\n" + text((first, *rest), "\n\n"),
        "pusta linia przed błędem": header + "\n\n" + text(edited(X, y_mm="abc")[1:]),
        "linia z pustym cudzysłowem": text((header, first, '""', *rest)),
        "linia ze spacją": text((header, first, " ", *rest)),
        "separator linii U+2028 w polu": raw.replace("b2,", "b\u20282,"),
        "pusty plik": "",
        "same nowe linie": "\n\r\n\r",
        "nie UTF-8": raw.encode()[:-1] + b"\xff\n",
        "UTF-16": raw.encode("utf-16"),
        "urwany znak UTF-8": raw.encode() + b"\xc5",
        "średniki": raw.replace(",", ";"),
        "tabulatory": raw.replace(",", "\t"),
        "inny tekst": "\n\nabc\n",
        "HTML zamiast CSV": "<!doctype html>\n<p>brak</p>\n",
        "brak kolumny": text([",".join(r[:9] + r[10:]) for r in rows]),
        "nieznana kolumna": text([line + ",extra" for line in RAW]),
        "powtórzona kolumna": text([",".join([*r, r[9]]) for r in rows]),
        "kolumna wielką literą": raw.replace("segment", "Segment"),
        "kolumny w innej kolejności": text([",".join(r[::-1]) for r in rows]),
        "wiersze w innej kolejności": text((header, *RAW[:0:-1])),
        "za dużo pól": text(broken_row),
        "za mało pól": text((*RAW[:2], RAW[2].rsplit(",", 1)[0], *RAW[3:])),
        # Wiersz bez serii wyłącza tylko sprawdzanie luk.
        "za dużo pól i inne błędy": text(
            renumbered(8, 1, edited(8, broken_row, target="D20", target_y_mm="166.00"))
        ),
        "nowa linia w cudzysłowie": text(
            edited(NO_POSITION, edited(X, x_mm='"5\n.2"'), segment="S20")
        ),
        "CRLF w cudzysłowie": text(edited(NO_POSITION, edited(X, x_mm='"5\r\n.2"'), segment="S20")),
        "nowa linia w nazwie serii": raw.replace("b2,", '"b\n2",'),
        "przecinek i cudzysłów w nazwie serii": raw.replace("b2,", '"b, ""2""",'),
        "niezamknięty cudzysłów": text((*RAW[:2], '"' + RAW[2], *RAW[3:])),
        "sam cudzysłów na końcu": raw + '"',
        "seria od 2": text((*RAW[:6], renumbered(7, 2)[6], renumbered(8, 3)[7])),
        "luka w numerach": text(renumbered(BOUNCE, 8)),
        "powtórzony numer": text(renumbered(BOUNCE, 4)),
        "powtórzony numer i luka": text(renumbered(BOUNCE, 8, renumbered(NO_POSITION, 3))),
        "nazwa serii ze słowa JavaScriptu": raw.replace("a1,", "__proto__,").replace(
            "b2,", "constructor,"
        ),
        "nazwy serii różne tylko spacją": raw.replace("b2,", "a1 ,"),
        "pełny czas w wersji publicznej": text(
            (*public()[:3], public()[3] + "T10:00:03.000Z", *public()[4:])
        ),
        "zła data w wersji publicznej": text([*public()[:2], public()[2][:-2] + "32"]),
        "wszystkie błędy naraz": text(
            edited(BOUNCE, edited(X, edited(2, segment="S20"), x_mm="abc"), x_mm=0, y_mm=103)
        ),
        "T6 ze środkiem zaokrąglonym do zera": text(
            with_target("T6", "103.00", "0.00", "100,0,T6")
        ),
        "D16 z zaokrąglonym środkiem": text(
            with_target("D16", "-134.30", "-97.57", "-134.3,-97.6,D16")
        ),
        "granica sektorów": text(with_target("T4", "83.33", "60.54", "20,20,S4")),
        "granica pierścienia": text(with_target("BULL", "0", "0", "0,6.35,DB")),
    }
    for name, (row, changes) in ROW_EDITS.items():
        cases[name] = text(edited(row, **changes))
    return cases


def series_file(*series: tuple[str, str, int]) -> str:
    """Eksport z seriami w T20: nazwa, sekunda i ułamek zmiany, liczba lotek."""
    lines = [HEADER]
    for name, updated, darts in series:
        for n in range(1, darts + 1):
            row = f"{name},T20,0.00,103.00,{n},{(n - 1) // 3 + 1},{(n - 1) % 3 + 1},0,103,T20"
            lines.append(f"{row},2026-12-20T10:00:0{n}Z,2026-12-20T10:01:{updated}Z")
    return text(lines)


def merge_cases() -> dict[str, list[str]]:
    old, new = series_file(("x", "05", 3)), series_file(("x", "09", 6))
    same_moment = series_file(("x", "05", 4))
    raw = text(RAW)
    return {
        "bez plików": [],
        "jeden plik": [old],
        "nowsza wersja wygrywa": [old, new],
        "nowsza wersja wygrywa, odwrotna kolejność": [new, old],
        "nowsza wersja może mieć mniej lotek": [new, series_file(("x", "10", 1))],
        "ta sama chwila i ta sama treść": [old, old],
        "ta sama chwila, inaczej zapisana": [old, series_file(("x", "05.000", 3))],
        "ta sama chwila i różna treść": [old, same_moment],
        "starszy konflikt nie przeszkadza": [old, same_moment, new],
        "szósta cyfra ułamka rozstrzyga": [
            series_file(("x", "05.123", 2)),
            series_file(("x", "05.123001", 1)),
        ],
        "różne serie się dodają": [series_file(("y", "05", 2)), old],
        "jeden konflikt psuje całe łączenie": [
            series_file(("x", "05", 3), ("y", "05", 1)),
            series_file(("x", "05", 4), ("y", "09", 2)),
        ],
        "inny czas lotki to inna treść": [old, old.replace("10:00:02Z", "10:00:02.5Z")],
        "inny środek celu to ta sama treść": [raw, text(edited(X, target_x_mm="0.005"))],
        "minus zero to ta sama treść": [raw, text(edited(2, x_mm="-0"))],
        "eksport i wersja publiczna": [raw, text(public())],
        "dwie wersje publiczne": [text(public()), text(public())],
        "pusty plik z nagłówkiem": [text(RAW[:1]), old],
        "remis czasu rozstrzyga nazwa": [series_file(("b", "05", 1), ("a", "05", 1))],
    }


def _series(series: Series) -> dict:
    def stamp(value: datetime | date) -> str:
        if not isinstance(value, datetime):
            return value.isoformat()
        return value.isoformat(timespec="microseconds")[:26] + "Z"

    return {
        "id": series.session_id,
        "target": series.target,
        "updated": None if series.updated is None else stamp(series.updated),
        "throws": [[t.x_mm, t.y_mm, t.segment, stamp(t.time)] for t in series.throws],
    }


def _read(content: str | bytes, folder: Path, name: str = "plik.csv") -> list[Series]:
    path = folder / name
    path.write_bytes(content.encode() if isinstance(content, str) else content)
    return read_throws(path)


def _file_case(name: str, content: str | bytes, folder: Path) -> dict:
    source = (
        {"text": content}
        if isinstance(content, str)
        else {"base64": base64.b64encode(content).decode()}
    )
    try:
        answer = {"series": [_series(s) for s in _read(content, folder)]}
    except ThrowsFileError as error:
        answer = {"error_lines": [issue.line for issue in error.issues]}
    return {"name": name, **source, **answer}


def _merge_case(name: str, contents: list[str], folder: Path) -> dict:
    files = [_read(content, folder, f"{i}.csv") for i, content in enumerate(contents)]
    try:
        answer = {"series": [_series(s) for s in merge_series(files)]}
    except MergeError as error:
        answer = {"errors": len(error.issues)}
    return {"name": name, "files": contents, **answer}


def build(folder: Path) -> dict:
    return {
        "note": NOTE,
        "command": COMMAND,
        "files": [_file_case(name, content, folder) for name, content in file_cases().items()],
        "merges": [_merge_case(name, files, folder) for name, files in merge_cases().items()],
    }


def main() -> int:
    with TemporaryDirectory() as folder:
        cases = build(Path(folder))
    CASES_FILE.write_text(
        json.dumps(cases, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n"
    )
    print(f"zapisano {CASES_FILE.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
