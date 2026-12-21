# Dane

## `raw/rzuty-RRRR-MM-DD.csv`
Eksport z aplikacji, jedna lotka w wierszu. Plików w `raw/` nie edytujemy.

| Kolumna | Znaczenie |
|---|---|
| `session_id` | seria rzutów na jeden cel |
| `target`, `target_x_mm`, `target_y_mm` | cel i jego środek |
| `throw_no`, `visit`, `dart` | numer lotki, podejście, miejsce w podejściu (kolejność zaznaczania) |
| `x_mm`, `y_mm` | punkt trafienia od środka tarczy, y w górę, puste gdy nieznany |
| `segment` | `T20`, `S5`, `D16`, `SB`, `DB`, `0` pudło, `X` odbita |
| `time_iso` | chwila zapisu (UTC) |

## Źródła zewnętrzne
- Trafienia 16 zawodowców, sezon 2019: github.com/wangchunsem/OptimalDarts, opis w arXiv 2302.10750. Bez licencji, więc nie trafia do repozytorium.
- Metoda szacowania rozrzutu z samych pól: Tibshirani, Price, Taylor, „A Statistician Plays Darts”.
