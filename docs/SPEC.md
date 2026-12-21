# Specyfikacja

## Cel
Pokazać graczowi jego rzeczywisty rozrzut, najlepsze miejsca do celowania i szanse w meczu z zawodowcem, a rekruterowi: statystykę, optymalizację, walidację i działającą aplikację.

## Użytkownik i sytuacja
Gracz stoi przy tarczy z telefonem. Rzuca trzy lotki, zaznacza trzy punkty, wyjmuje lotki. Zapis jednego podejścia ma być szybki i możliwy do cofnięcia.

## Model
1. **Tarcza.** Promienie w mm: DB 6,35; SB 15,9; potrójne 99–107; podwójne 162–170; krawędź tarczy 225,5. Sektory po 18°, zgodnie z ruchem wskazówek zegara od góry: 20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5.
   - Granica pierścieni należy do pola punktowanego wyżej: r = 6,35 to DB, 15,9 to SB, 99 i 107 to potrójna, 162 i 170 to podwójna.
   - Granica sektorów należy do sektora, który zaczyna się na niej zgodnie z ruchem wskazówek zegara, tak jak w prototypie: (20, 20) to S4.
   - Od 170 do 225,5 mm lotka jest w tarczy, ale nie punktuje (`0` z pozycją). Dalej jest poza tarczą.
   - **Cele:** BULL w (0, 0), T1–T20 na r = 103 i D1–D20 na r = 166, na środku kąta sektora. Pojedyncze pola, z podziałem na część wewnętrzną i zewnętrzną, dochodzą razem ze strategią.
2. **Profil.** Punkt trafienia = punkt celowania + przesunięcie + szum normalny 2D. Rozrzut to odchylenie standardowe w poziomie i w pionie (σx, σy, nie promień), do tego korelacja. Przesunięcie i osie są w układzie tarczy i nie obracają się z celem.
   - **Profil celu** j liczymy z n_j lotek z pozycją rzuconych w ten cel.
   - **Profil wspólny:** kowariancję liczymy wewnątrz każdego celu, względem jego własnej średniej, i łączymy z wagami n_j − 1. Przesunięcie to średnia przesunięć celów z wagami n_j.
   - **Profil w punkcie celowania** p zmienia się płynnie, bez skoków na granicach pól. Tym wzorem uśredniamy przesunięcie i macierz kowariancji:
     ```
     profil(p) = (k · wspólny + Σ n_j · K_j · profil_j) / (k + Σ n_j · K_j)
     K_j = exp(−d_j² / (2h²)),  d_j = odległość p od środka celu j
     ```
     Na start k = 100 i h = 30 mm. Obie wartości dobierzemy walidacją krzyżową.
   - Mapa, strategia i mecz dostają funkcję: punkt celowania → profil.
3. **Szacowanie.**
   - Profil celu liczymy ze współrzędnych: średnia i kowariancja z dzielnikiem n − 1.
   - Pudło poza tarczą (`0` bez pozycji) to obserwacja ucięta: wiemy tylko, że r > 225,5. Jeśli takie są, zamiast wzorów liczymy największą wiarygodność. Nie usuwamy ich po cichu.
   - Lotki odbite (`X`) pomijamy w profilu i zakładamy, że odbicie nie zależy od miejsca trafienia. Wynik podaje ich odsetek i ostrzega, gdy przekracza 5%.
   - Przedziały ufności 95%: bootstrap percentylowy, 2000 losowań, stałe ziarno. Losujemy całe podejścia, nie pojedyncze lotki.
   - Z samych pól (dane zawodowców): największa wiarygodność, przedziały z bootstrapu parametrycznego. Nazwa `S20` nie mówi, czy lotka trafiła w część wewnętrzną, czy zewnętrzną.
4. **Gdzie celować.** Oczekiwane punkty jednej lotki dla każdego punktu celowania na siatce 1 mm w obrębie r ≤ 170, z błędem obliczenia najwyżej 0,05 pkt. Wynik z 3 lotek to 3 × wynik jednej.
5. **Strategia 501.** Start bez podwójnej, koniec na podwójnej albo DB. „Bust” (wynik poniżej zera, równy 1 albo zero bez podwójnej) kończy podejście i cofa wynik do stanu z jego początku. `0` i `X` to lotki rzucone za 0. W zapisie gry 501 lotka po wygranej albo po „bust” w tym samym podejściu to błąd. Serii treningowych to nie dotyczy.
   - Stan to (wynik na początku podejścia, obecny wynik, lotki w ręce), bo „bust” cofa do wyniku z początku. Programowanie dynamiczne daje dla każdego stanu cel o minimalnej oczekiwanej liczbie podejść do zera. Celowy „bust” jest dozwolony.
   - Zakończenia do 170 zależą od osobistego profilu: gracz celniejszy na D16 niż na D20 dostaje przy 48 inną radę. Liczy je telefon, jeśli pozwoli na to pomiar w etapie 3.
   - Powyżej 170 najpierw sprawdzamy, czy wystarczy celować w maksimum oczekiwanych punktów. Jeśli tak, tabel nie ma. Jeśli nie, Python liczy tabele dla siatki rozrzutów, a aplikacja bierze najbliższą.
   - Python liczy też pełną strategię jako punkt odniesienia dla aplikacji.
6. **Średnia z 3 lotek** = zdobyte punkty / lotki faktycznie rzucone × 3. Podejście z „bust” daje 0 punktów, a jego rzucone lotki się liczą.
7. **Mecz.** Symulacja lotka po lotce: leg, set, format. Każda symulacja ma ziarno losowe i podany błąd Monte Carlo.

## Założenia i ograniczenia
- Strategia minimalizuje oczekiwaną liczbę podejść do zera i nie patrzy na wynik rywala.
- Pomijamy zasłanianie pola przez lotki już wbite w tarczę, zmęczenie i presję meczu.
- Seria treningowa w jeden cel może być celniejsza niż gra, więc profil może zawyżać celność w meczu.

## Plik z rzutami
Kolumny opisuje `data/README.md`. Plik sprawdzamy w całości i zgłaszamy wszystkie błędy z numerami wierszy. Błąd to:
- brak kolumny, tekst zamiast liczby, nieznany cel, środek celu dalej od reguły niż 0,01 mm (odległość, nie każda oś osobno);
- pole różne od wyznaczonego ze współrzędnych albo tylko jedna współrzędna;
- `X` z pozycją albo pole inne niż `0` i `X` bez pozycji;
- `0` z pozycją przy r ≤ 170 albo r > 225,6 (krawędź tarczy plus 0,1 mm na zaokrąglenie);
- `throw_no` niekolejne od 1 w serii, powtórzone albo niezgodne z `visit` i `dart`;
- data w złej postaci albo nieistniejąca: w eksporcie `time_iso` i `session_updated_iso` to `RRRR-MM-DDTGG:MM:SS[.ułamek]Z` (tylko UTC), w wersji publicznej `time_iso` to sama `RRRR-MM-DD`; o postaci decyduje obecność kolumny `session_updated_iso`;
- różny cel albo różne `session_updated_iso` w wierszach jednej serii;
- nieznana albo powtórzona kolumna, separator inny niż przecinek, plik bez nagłówka, plik nie w UTF-8.

Pusta współrzędna nigdy nie zamienia się w zero. Kolejność kolumn i wierszy jest dowolna. BOM i końce linii CRLF lub CR są dozwolone, puste linie pomijamy. Plik z samym nagłówkiem jest poprawny i nie ma serii.

Każdy eksport zawiera wszystkie serie z telefonu, więc pliki się pokrywają. Dla każdego `session_id` bierzemy wersję z najpóźniejszym `session_updated_iso`. Ta sama chwila przy różnej treści to błąd. Wersja publiczna nie ma tej kolumny i ma inne `session_id`, więc nie łączymy jej z eksportami ani z drugą wersją publiczną: te same rzuty policzyłyby się dwa razy.

## Wartości kontrolne
Policzone niezależnie przed startem projektu, rozrzut równy we wszystkich kierunkach, bez przesunięcia:

| Rozrzut | 3 lotki, celowanie w środek T20 | Najlepszy cel, 3 lotki |
|---|---|---|
| 10 mm | 88,5 | 88,6 (T20) |
| 20 mm | 51,7 | 53,4 (okolice T19) |
| 30 mm | 40,9 | 44,2 (okolice T19) |
| 40 mm | 36,5 | 40,8 (pole 7, w stronę środka) |

Tolerancja: 0,3 pkt. Te same wartości, przypadki pól i podejścia 501 są w `shared/control/`.

Odzyskiwanie profilu: 99 lotek w środek, przesunięcie (4, −7), rozrzut 19 × 26 mm, 200 powtórzeń ze stałym ziarnem. Typowy błąd (RMSE) rozrzutu, osobno dla każdej osi: ze współrzędnych poniżej 3 mm, z samych pól poniżej 3,5 mm (symulacja przed etapem 2 dała 2,5 i 3,0 mm). Pełna wersja jest testem `slow`.

Zawodowcy (T20, sezon 2019, źródło w `data/README.md`), przy założeniu celowania w środek T20: van Gerwen 45,3% trafień, rozrzut ok. 8,8 × 6,2 mm; Wade 38,0%, ok. 8,8 × 7,6 mm.

## Wejście do aplikacji
Nikt nie musi rzucać, żeby zobaczyć, o co chodzi. Ekran startowy daje trzy drogi:
1. **Zobacz przykład.** Gotowy profil autora i profile zawodowców, od razu z mapą celowania i meczem. Droga dla rekrutera, bez tarczy i bez konta.
2. **Ustaw suwakiem.** Poziom gracza (rozrzut w mm albo średnia z 3 lotek), wynik zmienia się na żywo.
3. **Zmierz siebie.** Od 15 lotek profil wstępny, od 30 podstawowy, od 99 dokładny. Zawsze z przedziałem niepewności. Każda kolejna lotka go poprawia i nie trzeba rzucać wszystkiego jednego dnia.

Profil przykładowy, z suwaka i zmierzony są wyraźnie podpisane, żeby nikt ich nie pomylił.

## Aplikacja, wersja 1.0
- Zapis rzutów na rysunku tarczy: lupa, przybliżenie, cofanie, odbita, poza tarczą, wybór celu.
- Profil: rozrzut, przesunięcie, elipsa, niepewność, zmiana w czasie.
- Gdzie celować: mapa oczekiwanych punktów i zalecany cel dla dowolnego wyniku 2–501, z osobistymi zakończeniami do 170. Użytkownik podaje wynik z początku podejścia i zaznacza kolejne lotki.
- Ty kontra zawodowiec: szansa na leg i co najbardziej ją poprawi.
- Działa bez internetu po pierwszym otwarciu i bez serwera. Rzuty są w IndexedDB na telefonie, a eksport i import CSV służą jako kopia zapasowa.

## Poza zakresem 1.0
Kamera, konta użytkowników, gra online, płatności, zakłady.

## Do rozstrzygnięcia po pierwszych danych
- Jakie k i h w profilu w punkcie celowania? Na start 100 i 30 mm, potem walidacja krzyżowa.
- Czy rozkład normalny pasuje i czy rozrzut przy środku i przy T20 się różni? Tylko diagnostyka w notatniku: Q-Q odległości Mahalanobisa względem χ²₂, porównanie z t-Studenta, test ilorazu wiarygodności. Wynik nie przełącza modelu automatycznie.
- Czy telefon policzy osobiste zakończenia dość szybko? Pomiar w etapie 3.
- Czy powyżej 170 wystarczy maksymalizacja oczekiwanych punktów? Sprawdzenie w etapie 3.
