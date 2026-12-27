# Strategia testów

| Rodzaj | Co wykrywa | Narzędzie | Kiedy |
|---|---|---|---|
| Jednostkowe | błąd w jednej funkcji | pytest, Vitest | przy każdej zmianie |
| Własności | przypadki, o których nie pomyśleliśmy | hypothesis | przy każdej zmianie |
| Kontrolne | zgodny ze sobą, ale błędny model | `shared/control/` | przy każdej zmianie |
| Symulacyjne | złe szacowanie rozrzutu, złe lotki rywala albo zła szansa na lega | pytest i Vitest ze stałym ziarnem | krótka wersja przy każdej zmianie, pełna (`slow`) w CI |
| Zgodności | różnica między Pythonem a TypeScriptem | `shared/control/`, `shared/*.json` | przy każdej zmianie |
| W przeglądarce | ekran, który nie działa mimo zielonych testów | Playwright | od etapu 4 |
| Modelu | poprawny kod, ale model niepasujący do gracza | przewidywania zapisane przed rzutami, kalibracja | etapy 5 i 6 |

## Własności do sprawdzenia
- Każdy punkt należy do dokładnie jednego pola, a prawdopodobieństwa wszystkich pól sumują się do 1.
- Obrót o 18 stopni nie zmienia pierścienia, tylko numer.
- Po podejściu wynik nigdy nie jest ujemny, równy 1 ani wyższy niż przed nim.
- Eksport i ponowny import CSV dają te same rzuty.
- Wynik łączenia plików CSV nie zależy od ich kolejności.
- Aplikacja przyjmuje i odrzuca te same pliki CSV co silnik.
- Mała zmiana punktu celowania daje małą zmianę profilu.
- Lotki losowane z ziarna są niezależne: w podejściu, między podejściami, między stronami i między ziarnami.
- Liczba podejść w 20 000 legów i odsetek wygranych w 1000 legów zgadzają się z rozkładem podejść i szansą na lega.
- „Cofnij” z każdego miejsca lega daje dokładnie poprzedni stan, a rywal rzuca potem to samo.
- Leg przerwany po dowolnej lotce i wznowiony kończy się tak samo jak nieprzerwany.
- Leg zapisany do pliku i wczytany jest taki sam.

## Zasady
1. Wartości w `shared/control/` policzono niezależnie od kodu projektu. Zmieniamy je tylko z uzasadnieniem w opisie commita.
2. Te same kontrole działają lokalnie (`node scripts/check.mjs`) i w CI, gdzie silnik i aplikacja idą równolegle jako osobne zadania (`node scripts/check.mjs engine` i `app`). Wdrożenie czeka na oba. Testy symulacyjne mają wersję krótką, uruchamianą zawsze, i pełną z oznaczeniem `slow`, którą pytest uruchamia, gdy ustawiona jest zmienna `CI`. Testy w przeglądarce są w obu, a pomija je tylko skrócone wywołanie `node scripts/check.mjs --hook`.
3. Testu nie usuwamy ani nie rozluźniamy, żeby przeszedł.
4. Test na naprawiony błąd zostaje w projekcie na stałe.
5. Pliki `shared/*.json` poza `shared/control/` liczy skrypt z `engine/scripts/`. Służą tylko do porównania TypeScriptu z Pythonem i nie dowodzą, że model jest poprawny. Po zmianie danych albo metody liczymy je od nowa.

## Dane z zewnątrz
Plik CSV od użytkownika sprawdzamy w całości przed zapisem: wielkość, kolumny, zakresy. Błędny plik nie nadpisuje istniejących rzutów, a jego treść nigdy nie trafia na ekran jako HTML.

Testy używają małych plików syntetycznych z `engine/tests/data/`, nigdy danych z `data/raw/`. Wyjątki to `test_profile_notebook.py`, `test_strategy_results.py`, `test_phone_cases.py`, `test_phone_profile.py`, `test_phone_leg.py` i `estimate.test.ts` w aplikacji: czytają `data/public/` i sprawdzają, czy zapisane wyniki notatnika, porównania strategii i przypadki dla TypeScriptu pasują do danych i kodu. Testy przykładu w przeglądarce, czyli `example.spec.ts` i `offline.spec.ts`, też widzą te rzuty, bo są wbudowane w aplikację. Skrót danych ma być identyczny, a liczby zgadzają się z tolerancją, bo systemy różnią się zaokrągleniami.
