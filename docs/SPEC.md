# Specyfikacja

## Cel
Pokazać graczowi jego rzeczywisty rozrzut, najlepsze miejsca do celowania i szanse w meczu z zawodowcem, a rekruterowi: statystykę, optymalizację, walidację i działającą aplikację.

## Użytkownik i sytuacja
Gracz stoi przy tarczy z telefonem. Rzuca trzy lotki, zaznacza trzy punkty, wyjmuje lotki. Zapis jednego podejścia ma być szybki i możliwy do cofnięcia.

## Model
1. **Tarcza.** Promienie w mm: DB 6,35; SB 15,9; potrójne 99–107; podwójne 162–170; krawędź tarczy 225,5.
2. **Profil.** Punkt trafienia = cel + przesunięcie + szum normalny 2D (rozrzut poziomy, pionowy, korelacja). Osobny profil dla każdego celu, dopóki dane nie pokażą, że można je połączyć.
3. **Szacowanie.** Ze współrzędnych: średnia i kowariancja z przedziałami ufności (bootstrap). Z samych pól: największa wiarygodność. Pudła bez pozycji traktujemy jako obserwacje ucięte, nie usuwamy ich po cichu.
4. **Strategia 501.** Programowanie dynamiczne: minimalna oczekiwana liczba podejść do zera z podwójną na koniec i zasadą „bust”.
5. **Mecz.** Symulacja lotka po lotce: leg, set, format. Każda symulacja ma ziarno losowe i podany błąd Monte Carlo.

## Wartości kontrolne
Policzone niezależnie przed startem projektu, rozrzut równy we wszystkich kierunkach, bez przesunięcia:

| Rozrzut | 3 lotki, celowanie w środek T20 | Najlepszy cel, 3 lotki |
|---|---|---|
| 10 mm | 88,5 | 88,6 (T20) |
| 20 mm | 51,7 | 53,4 (okolice T19) |
| 30 mm | 40,9 | 44,2 (okolice T19) |
| 40 mm | 36,5 | 40,8 (pole 7, w stronę środka) |

Tolerancja: 0,3 pkt. Te same wartości, przypadki pól i podejścia 501 są w `shared/control/`.

Granice pól należą do pola punktowanego wyżej: r = 99 i 107 to potrójna, 162 i 170 to podwójna.

Odzyskiwanie profilu: dla 99 lotek w środek, przesunięcia (4,-7) i rozrzutu 19 × 26 mm typowy błąd (RMSE) rozrzutu ma być poniżej 3 mm, także z samych pól.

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
- Gdzie celować: mapa oczekiwanych punktów i zalecany cel dla dowolnego wyniku 2–501.
- Ty kontra zawodowiec: szansa na leg i co najbardziej ją poprawi.
- Działa bez internetu po pierwszym otwarciu. Dane zostają na telefonie, eksport i import CSV.

## Poza zakresem 1.0
Kamera, konta użytkowników, gra online, płatności, zakłady.

## Do rozstrzygnięcia po pierwszych danych
- Czy rozrzut przy środku i przy T20 jest taki sam?
- Czy rozkład normalny pasuje, czy potrzebne są grubsze ogony?
