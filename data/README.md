# Dane

## `raw/rzuty-RRRR-MM-DD.csv` (tylko lokalnie)
Eksport z aplikacji, jedna lotka w wierszu. Plików w `raw/` nie edytujemy i nie dodajemy do repozytorium. Każdy eksport zawiera wszystkie serie z telefonu, więc pliki się pokrywają. Zasady łączenia są w `docs/SPEC.md`.

| Kolumna | Znaczenie |
|---|---|
| `session_id` | seria rzutów na jeden cel |
| `target`, `target_x_mm`, `target_y_mm` | cel i jego środek |
| `throw_no`, `visit`, `dart` | numer lotki, podejście, miejsce w podejściu (kolejność zaznaczania) |
| `x_mm`, `y_mm` | punkt trafienia od środka tarczy, y w górę, puste gdy nieznany |
| `segment` | `T20`, `S5`, `D16`, `SB`, `DB`, `0` pudło, `X` odbita |
| `time_iso` | chwila zapisu lotki (UTC), w wersji publicznej sama data |
| `session_updated_iso` | ostatnia zmiana serii (UTC), służy do łączenia plików; w wersji publicznej jej nie ma |

## `public/rzuty.csv`
Wersja do repozytorium z `engine/scripts/publish_data.py`: `time_iso` skrócone do daty UTC, `session_id` zamienione na `s1`, `s2`… w kolejności rozpoczęcia, bez `session_updated_iso`.

## Źródła zewnętrzne
- Trafienia 16 zawodowców, sezon 2019: github.com/wangchunsem/OptimalDarts, opis w arXiv 2302.10750. Bez licencji, więc nie trafia do repozytorium.
- Metoda szacowania rozrzutu z samych pól: Tibshirani, Price, Taylor, „A Statistician Plays Darts”.
