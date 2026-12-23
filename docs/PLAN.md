# Plan

Każdy etap: osobna gałąź, zielone `node scripts/check.mjs`, przegląd, scalenie do `main`. Następnego nie zaczynamy, dopóki warunek „Gotowe” nie jest spełniony. Rodzaje testów opisuje `TESTY.md`.

**Bieżący etap: 3**

## 0. Pomiar (poza kodem)
**Robimy:** 99 lotek w środek i 99 w T20 w prototypie, eksport CSV do `data/raw/` (tylko lokalnie).
**Powstaje:** pierwszy plik danych i lista rzeczy, które przeszkadzały w zapisie.
**Gotowe:** plik ma obie serie. Nie blokuje etapu 1, ale jest potrzebny do zakończenia etapu 2.

## 1. Fundament
**Robimy:**
- `engine/` jako pakiet Pythona: uv, pytest, hypothesis, ruff.
- GitHub Actions uruchamiające te same kontrole co `scripts/check.mjs`.
- `board.py`: punkt w mm na pole i punkty. Jest potrzebny już tu, do sprawdzania CSV.
- Wczytywanie, sprawdzanie i łączenie plików CSV według sekcji „Plik z rzutami” w SPEC.

**Powstaje:** `engine/pyproject.toml`, `engine/src/rozrzut/board.py`, `engine/src/rozrzut/throws.py`, `.github/workflows/check.yml`, małe pliki syntetyczne w `engine/tests/data/`.
**Testy:** wszystkie przypadki z `shared/control/segments.json`. Poprawny plik się wczytuje, a każdy błąd ze SPEC daje czytelny komunikat z numerem wiersza. Pusta pozycja nie zamienia się w zero. Przy łączeniu wygrywa wersja serii z najpóźniejszym `session_updated_iso`, ta sama chwila przy różnej treści daje błąd, a wynik nie zależy od kolejności plików.
**Gotowe:** celowo zepsuty test zatrzymuje kontrole lokalne i CI.

## 2. Silnik
**Robimy:**
- `profile.py`: profil celu ze współrzędnych (bootstrap po podejściach, ucięte pudła, odsetek `X`) i z samych pól, profil wspólny z kowariancji wewnątrz celów oraz profil w punkcie celowania według wzoru ze SPEC.
- `aim.py`: oczekiwane punkty na siatce 1 mm dla funkcji punkt celowania → profil.
- `rules.py` i `leg.py`: zasady 501 i symulacja lega. Strategia to funkcja (wynik na początku podejścia, obecny wynik, lotki w ręce) → punkt celowania. Do testów prosta zasada liczona w kodzie: T20 powyżej 60, niżej cel zostawiający parzysty wynik do 40 albo od razu podwójna.
- `engine/scripts/publish_data.py`: z `data/raw/` wersja do repozytorium z samą datą, numerami serii zamiast `session_id` i bez `session_updated_iso`.
- Notatnik z Twoim profilem na danych publicznych: niepewność, profile celów, diagnostyka rozkładu bez automatycznej decyzji.

**Testy:** `scoring.json` i `visits.json`, odzyskiwanie znanego rozrzutu (wersja krótka zawsze, 200 powtórzeń jako `slow`), powtarzalność przy tym samym ziarnie. Mała zmiana punktu celowania daje małą zmianę profilu. Średnia z 3 lotek liczy lotki faktycznie rzucone, a podejście z „bust” daje 0 punktów. Wersja publiczna nie zawiera godzin, pierwotnych `session_id` ani `session_updated_iso`.
**Gotowe:** wartości kontrolne się zgadzają, a Twój profil ma podaną niepewność.

## 3. Strategia 501
**Robimy:**
- Programowanie dynamiczne na stanie (wynik na początku podejścia, obecny wynik, lotki w ręce): dla każdego stanu najlepszy cel, z zasadą „bust” i dozwolonym celowym „bust”.
- Osobiste zakończenia do 170 liczy telefon w Web Workerze, bez tabel i bez serwera. Na iPhonie trwało to najwyżej 0,8 s przy limicie 3 s, a po podniesieniu granicy celów do 3000 pomiar trzeba powtórzyć. Pomiar jest w SPEC, punkt „Strategia 501”.
- Powyżej 170 wystarczy maksymalizacja oczekiwanych punktów, więc tabel nie robimy. Pomiar jest w SPEC, punkt „Strategia 501”.
- Pojedyncze pola jako cele, z podziałem na część wewnętrzną i zewnętrzną.
- Porównanie z prostą zasadą „T20, potem tabela checkoutów wygenerowana algorytmem”.

**Powstaje:** `strategy.py`, `engine/scripts/build_strategy_results.py` z porównaniem na danych publicznych, `shared/phone_strategy.json` z przypadkami do sprawdzenia TypeScriptu, obliczenia w `app/src/engine/` i strona pomiarowa.
**Testy:** przy prawie zerowym rozrzucie 501 kończy się w 3 podejściach, a 170 w jednym. Kontrola rozsądku na 81 środkach pól: dla wybranych rozrzutów większy nie skraca lega. To nie jest ogólna zasada, bo gwarancja wymaga dowolnego wyboru punktu celowania. Wynik obliczeń zgadza się z symulacją w granicach błędu. Gracz z rozrzutem 9 × 7 mm, zostało 17, jedna lotka: przy starcie podejścia od 99 cel S9, przy starcie od 40 celowy „bust”. S9 dotyczy 81 środków pól; na gęstej siatce S9 i S13 są prawie równe, więc sprawdzamy tam tylko, że cel to pojedyncza zostawiająca parzysty wynik. Gorszy profil na D20 nie daje rady „celuj tuż obok D20”.
**Gotowe:** strategia nie przegrywa z prostą zasadą, a różnica ma podany błąd. Decyzja o liczeniu na telefonie ma zapisany pomiar.

## 4. Aplikacja
**Robimy, po jednym ekranie:**
1. Szkielet: Vite, React, TypeScript, vite-plugin-pwa, wdrożenie na GitHub Pages od pierwszego dnia. Aplikacja wymaga HTTPS, bo przez `http://` Safari liczy strategię kilkadziesiąt razy wolniej. Podgląd na telefonie: `npm run preview:phone` w `app/`.
2. Start: przykład, suwak, zmierz siebie.
3. Zapis rzutów według `prototype/`, w IndexedDB.
4. Profil z niepewnością.
5. Gdzie celować: mapa i cel dla dowolnego wyniku. Użytkownik podaje wynik z początku podejścia i zaznacza kolejne lotki.

**Testy:** obliczenia TypeScript zgodne z Pythonem na `shared/`, także osobiste zakończenia do 170. Testy komponentów, a w przeglądarce pełna ścieżka przy 360 i 390 px: trzy trafienia, cofnięcie, odświeżenie, eksport i import, tryb offline.
**Gotowe:** aplikacja działa w trybie samolotowym na Twoim telefonie.

## 5. Zawodowcy i mecz
**Robimy:**
- Profile 16 graczy z trafień z 2019 roku i profile obecnych graczy z publicznych statystyk.
- Sprawdzenie, jak źródła statystyk zawodowców liczą średnią z 3 lotek, i porównanie z definicją w SPEC.
- „Ty kontra zawodowiec”: szansa na leg i mecz oraz co najbardziej ją poprawi.
- Sprawdzenie na meczach nieużytych do dopasowania.

**Testy:** symulowany zawodowiec odtwarza swoją skuteczność na T20, zamiana graczy miejscami daje symetryczny wynik, zbiory do dopasowania i oceny się nie pokrywają.
**Gotowe:** raport podaje Brier score, kalibrację i miejsca, w których model zawodzi.

## 6. Publikacja
**Robimy:** README z wynikiem na górze, krótkie nagranie, opis metody i ograniczeń, źródła danych.
**Testy:** Lighthouse, instalacja na Androidzie i iPhonie, sprawdzenie przez kogoś spoza projektu.
**Gotowe:** ktoś obcy otwiera link, bez rzucania widzi przykład, a potem bez pomocy zapisuje podejście.

## 7. Kamera (opcja)
Decyzja dopiero po etapie 6.
