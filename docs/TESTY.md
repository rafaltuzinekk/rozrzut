# Strategia testów

| Rodzaj | Co wykrywa | Narzędzie | Kiedy |
|---|---|---|---|
| Jednostkowe | błąd w jednej funkcji | pytest, Vitest | przy każdej zmianie |
| Własności | przypadki, o których nie pomyśleliśmy | hypothesis | przy każdej zmianie |
| Kontrolne | zgodny ze sobą, ale błędny model | `shared/control/` | przy każdej zmianie |
| Symulacyjne | złe szacowanie rozrzutu | pytest ze stałym ziarnem | przy każdej zmianie, dłuższe w CI |
| Zgodności | różnica między Pythonem a TypeScriptem | `shared/*.json` | od etapu 4 |
| W przeglądarce | ekran, który nie działa mimo zielonych testów | Playwright | od etapu 4 |

## Własności do sprawdzenia
- Każdy punkt należy do dokładnie jednego pola, a prawdopodobieństwa wszystkich pól sumują się do 1.
- Obrót o 18 stopni nie zmienia pierścienia, tylko numer.
- Po podejściu wynik nigdy nie jest ujemny, równy 1 ani wyższy niż przed nim.
- Eksport i ponowny import CSV dają te same rzuty.

## Zasady
1. Wartości w `shared/control/` policzono niezależnie od kodu projektu. Zmieniamy je tylko z uzasadnieniem w opisie commita.
2. Te same kontrole działają lokalnie (`node scripts/check.mjs`) i w CI.
3. Testu nie usuwamy ani nie rozluźniamy, żeby przeszedł.
4. Test na naprawiony błąd zostaje w projekcie na stałe.

## Dane z zewnątrz
Plik CSV od użytkownika sprawdzamy w całości przed zapisem: kolumny, zakresy, liczba wierszy. Błędny plik nie nadpisuje istniejących rzutów, a jego treść nigdy nie trafia na ekran jako HTML.
