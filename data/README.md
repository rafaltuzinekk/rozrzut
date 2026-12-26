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
Wersja do repozytorium z `engine/scripts/publish_data.py`: `time_iso` skrócone do daty UTC, `session_id` zamienione na `s1`, `s2`… w kolejności rozpoczęcia, bez `session_updated_iso`. Zawiera pięć serii po 99 lotek z 22 grudnia 2026. Ten plik jest wbudowany w aplikację jako przykład, więc jego zmiana od razu zmienia przykład.

```
cd engine
uv run python scripts/publish_data.py
```

## Wyniki do notatnika
`engine/notebooks/my_profile.ipynb` pokazuje profil z tych danych. Wolne obliczenia (ok. 10 minut na 10 procesach) są zapisane w `my_profile_results.json` obok notatnika. Po zmianie `rzuty.csv` albo metody trzeba je policzyć od nowa i wykonać notatnik:

```
cd engine
uv run python scripts/build_profile_results.py
uv run --group notebook jupyter nbconvert --to notebook --execute --inplace notebooks/my_profile.ipynb
```

## Porównanie strategii 501
`engine/notebooks/strategy_results.json` porównuje na tych samych rzutach najlepszą strategię z prostą zasadą: oczekiwane podejścia od 501, 170 i 48 oraz zysk z przedziałem 95%, także osobno za wyrównanie znoszenia, grę powyżej 170 i grę od 170 w dół. Po zmianie `rzuty.csv` albo metody trzeba je policzyć od nowa:

```
cd engine
uv run python scripts/build_strategy_results.py
```

Porównanie zakłada, że profil jest poprawny, a przedział obejmuje tylko jego niepewność, nie błąd modelu. Nowe rzuty z 23 grudnia 2026, których jeszcze tu nie ma, sugerują, że model zaniża wynik w T20 (50,2 pkt z 3 lotek wobec przewidywanych 42), więc przewaga T19 nad T20 jest niepewna.

## Symulacja profilu ostrożnego
`engine/notebooks/cautious_results.json` powtarza symulację 400 graczy z `docs/SPEC.md`: ile punktów z 3 lotek traci cel wybrany po 15, 30 i 99 lotkach. Nie używa rzutów. Po zmianie metody trzeba ją policzyć od nowa (ok. minuty):

```
cd engine
uv run python scripts/build_cautious_results.py
```

## Przypadki do sprawdzenia TypeScriptu
`shared/phone_strategy.json` ma wartości z silnika, z którymi porównujemy obliczenia aplikacji: profil autora z `rzuty.csv` i trzy profile wymyślone. Po zmianie `rzuty.csv` albo metody trzeba je policzyć od nowa (ok. pół minuty):

```
cd engine
uv run python scripts/build_phone_cases.py
```

`shared/phone_profile.json` ma to samo dla profilu i mapy: profil z `rzuty.csv` z przedziałami i profilem ostrożnym, małe serie z przypadkami brzegowymi, punkty i podejścia w wybranych miejscach mapy. Korzysta z profili zapisanych w `phone_strategy.json`, więc liczymy go po nim (ok. minuty):

```
cd engine
uv run python scripts/build_phone_profile.py
```

## Pliki CSV do sprawdzenia TypeScriptu
`shared/csv_cases.json` ma poprawne i zepsute pliki z rzutami razem z odpowiedzią silnika: wczytane serie albo numery wierszy z błędami. Aplikacja ma przyjąć i odrzucić to samo. Po zmianie `throws.py` albo przypadków w skrypcie trzeba je policzyć od nowa:

```
cd engine
uv run python scripts/build_csv_cases.py
```

## Cele na ekran startowy
`shared/start.json` ma najlepszy cel i punkty z 3 lotek dla każdego ustawienia suwaka celności. Nie zależy od rzutów. Po zmianie metody trzeba je policzyć od nowa (ok. minuty):

```
cd engine
uv run python scripts/build_start_table.py
```

## Źródła zewnętrzne
- Trafienia 16 zawodowców, sezon 2019: github.com/wangchunsem/OptimalDarts, opis w arXiv 2302.10750. Bez licencji, więc nie trafia do repozytorium.
- Metoda szacowania rozrzutu z samych pól: Tibshirani, Price, Taylor, „A Statistician Plays Darts”.
