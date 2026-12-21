# Plan

Każdy etap: osobna gałąź, zielone `node scripts/check.mjs`, przegląd, scalenie do `main`. Następnego nie zaczynamy, dopóki warunek „Gotowe” nie jest spełniony. Rodzaje testów opisuje `TESTY.md`.

**Bieżący etap: 1**

## 0. Pomiar (poza kodem)
**Robimy:** 99 lotek w środek i 99 w T20 w prototypie, eksport CSV do `data/raw/`.
**Powstaje:** pierwszy plik danych i lista rzeczy, które przeszkadzały w zapisie.
**Gotowe:** plik ma obie serie. Nie blokuje etapu 1.

## 1. Fundament
**Robimy:**
- `engine/` jako pakiet Pythona: uv, pytest, hypothesis, ruff.
- GitHub Actions uruchamiające te same kontrole co `scripts/check.mjs`.
- Pierwszy prawdziwy moduł: wczytywanie i sprawdzanie CSV z rzutami.

**Powstaje:** `engine/pyproject.toml`, `engine/src/rozrzut/throws.py`, `.github/workflows/check.yml`.
**Testy:** poprawny plik się wczytuje, a brak kolumny, tekst zamiast liczby, nieznany cel i pole niezgodne ze współrzędnymi dają czytelny błąd. Pusta pozycja nie zamienia się w zero.
**Gotowe:** celowo zepsuty test zatrzymuje kontrole lokalne i CI.

## 2. Silnik
**Robimy:**
- `board.py`: punkt w mm na pole i punkty.
- `profile.py`: rozrzut, przesunięcie i korelacja ze współrzędnych, z samych pól oraz przy uciętych pudłach, z przedziałami ufności.
- `aim.py`: oczekiwane punkty dla każdego miejsca celowania.
- `rules.py` i `leg.py`: zasady 501 i symulacja lega.
- Notatnik z Twoim profilem: czy rozrzut przy środku i T20 jest taki sam, czy pasuje rozkład normalny.

**Testy:** wszystkie pliki z `shared/control/`, odzyskiwanie znanego rozrzutu z danych symulowanych, powtarzalność przy tym samym ziarnie.
**Gotowe:** wartości kontrolne się zgadzają, a Twój profil ma podaną niepewność.

## 3. Strategia 501
**Robimy:**
- Programowanie dynamiczne: dla każdego wyniku i liczby lotek w ręce najlepszy cel, z zasadą „bust”.
- Tabele dla siatki rozrzutów zapisane do plików dla aplikacji, z limitem rozmiaru ustalonym na początku etapu.
- Porównanie z prostą zasadą „T20, potem typowa tabela checkoutów”.

**Powstaje:** `strategy.py`, `engine/scripts/build_tables.py`, tabele w `shared/`.
**Testy:** przy prawie zerowym rozrzucie 501 kończy się w 3 podejściach, a 170 w jednym. Większy rozrzut nigdy nie skraca lega. Wynik obliczeń zgadza się z symulacją w granicach błędu.
**Gotowe:** strategia nie przegrywa z prostą zasadą, a różnica ma podany błąd.

## 4. Aplikacja
**Robimy, po jednym ekranie:**
1. Szkielet: Vite, React, TypeScript, vite-plugin-pwa, wdrożenie na GitHub Pages od pierwszego dnia.
2. Start: przykład, suwak, zmierz siebie.
3. Zapis rzutów według `prototype/`.
4. Profil z niepewnością.
5. Gdzie celować: mapa i cel dla dowolnego wyniku.

**Testy:** obliczenia TypeScript zgodne z Pythonem na `shared/`, testy komponentów, a w przeglądarce pełna ścieżka przy 360 i 390 px: trzy trafienia, cofnięcie, odświeżenie, eksport i import, tryb offline.
**Gotowe:** aplikacja działa w trybie samolotowym na Twoim telefonie.

## 5. Zawodowcy i mecz
**Robimy:**
- Profile 16 graczy z trafień z 2019 roku i profile obecnych graczy z publicznych statystyk.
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
