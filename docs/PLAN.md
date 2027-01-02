# Plan

Każdy etap: osobna gałąź, zielone `node scripts/check.mjs`, przegląd, scalenie do `main`. Idziemy w kolejności podanej niżej, a następnej pozycji nie zaczynamy, dopóki poprzednia nie jest scalona. Etap albo część kończy się, gdy spełniony jest warunek „Gotowe”. Rodzaje testów opisuje `TESTY.md`.

**Bieżący etap: 5**

**Kolejność:** 4E krok 3 → 5 → 6A → 4E krok 4 → 4F → 6B → 7. Najpierw analiza i raport, bo to główny wynik projektu, potem reszta aplikacji.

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
- Osobiste zakończenia do 170 liczy telefon w Web Workerze, bez tabel i bez serwera. Na iPhonie trwa to najwyżej 1,23 s przy limicie 3 s. Pomiar jest w SPEC, punkt „Strategia 501”.
- Powyżej 170 wystarczy maksymalizacja oczekiwanych punktów, więc tabel nie robimy. Pomiar jest w SPEC, punkt „Strategia 501”.
- Pojedyncze pola jako cele, z podziałem na część wewnętrzną i zewnętrzną.
- Porównanie z prostą zasadą „T20, potem tabela checkoutów wygenerowana algorytmem”.

**Powstaje:** `strategy.py`, `engine/scripts/build_strategy_results.py` z porównaniem na danych publicznych, `shared/phone_strategy.json` z przypadkami do sprawdzenia TypeScriptu, obliczenia w `app/src/engine/` i strona pomiarowa.
**Testy:** przy prawie zerowym rozrzucie 501 kończy się w 3 podejściach, a 170 w jednym. Kontrola rozsądku na 81 środkach pól: dla wybranych rozrzutów większy nie skraca lega. To nie jest ogólna zasada, bo gwarancja wymaga dowolnego wyboru punktu celowania. Wynik obliczeń zgadza się z symulacją w granicach błędu. Gracz z rozrzutem 9 × 7 mm, zostało 17, jedna lotka: przy starcie podejścia od 99 cel S9, przy starcie od 40 celowy „bust”. S9 dotyczy 81 środków pól; na gęstej siatce S9 i S13 są prawie równe, więc sprawdzamy tam tylko, że cel to pojedyncza zostawiająca parzysty wynik. Gorszy profil na D20 nie daje rady „celuj tuż obok D20”.
**Gotowe:** strategia nie przegrywa z prostą zasadą, a różnica ma podany błąd. Decyzja o liczeniu na telefonie ma zapisany pomiar.

## 4. Aplikacja
W grze gracz widzi licznik i drogę, jak w transmisji z meczu, a nie zdania o tym, gdzie celować. Wygląd opisuje sekcja „Wygląd” w SPEC. Etap ma sześć części, każda na osobnej gałęzi i z własnym warunkiem „Gotowe”.

### A. Szkielet, tarcza i start
**Robimy:**
- Vite, React, TypeScript i vite-plugin-pwa. Po zielonych kontrolach na `main` aplikacja sama trafia na GitHub Pages. Wymaga HTTPS, bo przez `http://` Safari liczy strategię kilkadziesiąt razy wolniej. Podgląd na telefonie: `npm run preview:phone` w `app/`.
- Tarcza jako jeden komponent: cała albo zbliżona do wskazanego punktu, z elipsą rozrzutu i znacznikami. Dotknięcie zwraca punkt w mm.
- Ekran startowy z suwakiem celności: najlepszy cel i punkty z 3 lotek zmieniają się razem z suwakiem. Obok przykład z profilem autora.
- README z linkiem do aplikacji i aktualnym stanem prac.

**Testy:** dotknięty punkt wraca do tych samych milimetrów przy każdym zbliżeniu. Wartości z suwaka zgadzają się z `shared/control/scoring.json`, a między 16 a 17 mm cel przeskakuje z T20 do T19. W przeglądarce: szerokość 360 i 390 px oraz ponowne otwarcie bez internetu.
**Gotowe:** link działa na Twoim telefonie, także w trybie samolotowym, a ktoś bez tarczy widzi, jak najlepszy cel zależy od celności.

### B. Zapis serii
**Robimy:** ekran serii według `prototype/`: wybór celu, lupa, cofanie, lotka odbita, lotka poza tarczą. Rzuty w IndexedDB, eksport i import CSV według sekcji „Plik z rzutami” w SPEC. Postęp do 15, 30 i 99 lotek. Aplikacja prosi przeglądarkę o trwały zapis i jeszcze przed pierwszą serią podpowiada dodanie do ekranu głównego. Safari może usunąć dane strony, której długo nikt nie otwierał, a aplikacja z ekranu głównego ma na iPhonie osobne dane niż karta Safari.
**Testy:** w przeglądarce trzy trafienia, cofnięcie, odświeżenie, eksport i import, tryb offline. Błędny plik nie zmienia zapisanych rzutów, a eksport z aplikacji przechodzi sprawdzanie w Pythonie.
**Gotowe:** serię 99 lotek zapisujesz w aplikacji, a nie na stronie tymczasowej.

### C. Profil i mapa
**Robimy:** w dwóch krokach, każdy na osobnej gałęzi.
1. Obliczenia: profil z przedziałami ufności, profil ostrożny i mapa dla wyniku, liczone na telefonie.
2. Ekrany: „Twój profil” z elipsą i zmianą w czasie, „Gdzie celować” z mapą i celem dla dowolnego wyniku od 2 do 501. Przykład dostaje te same ekrany z rzutami autora. Na każdym ekranie poza startem jest strzałka „Wstecz”.

Przy małej liczbie lotek cel wynika z profilu ostrożnego i mówimy to wprost. Nie mieszamy profilu z typowym graczem, bo w symulacji to pogarszało cel (SPEC, punkt „Profil ostrożny”).
**Testy:** `shared/control/profile.json`, `shared/control/profile_ci.json` i profil autora zgodne z Pythonem, razem z pudłami bez pozycji. Liczba podejść w najlepszym celu mapy równa się wynikowi strategii.
**Gotowe:** po 15 lotkach jest profil wstępny i cel, a każda następna lotka je poprawia.

### D. Szansa na lega
**Robimy:** punkty „Szansa na lega” oraz „Droga i plan B” ze SPEC, najpierw w Pythonie, potem na telefonie.
**Testy:** wartości policzone niezależnie w `shared/control/`, zgodność z symulacją legów w granicach błędu. Szanse obu graczy sumują się do 1.
**Gotowe:** telefon podaje szansę po każdej lotce bez zauważalnego czekania.

### E. Gra
**Robimy:** w czterech krokach, każdy na osobnej gałęzi. Zasady są w SPEC, sekcje „Gra” i „Plik z legami”.
1. Zasady i zapis: przebieg lega, lotki rywala, cofanie, przerwany leg, zapis w IndexedDB i plik z legami. Bez ekranów.
2. Rozgrywka: start, wybór rywala z szansą, leg z licznikiem, drogą, planem B, zbliżeniem na następny cel i wykresem szans, podejście rywala i koniec lega. Zasady są w SPEC, sekcja „Ekrany gry”.
3. Kopia: wspólna kopia zapasowa serii i legów.
4. Dodatki, po raporcie z etapu 6: pokaz lega autora dla kogoś bez tarczy, a na życzenie telefon czyta wynik i drogę na głos.

**Testy:** „bust”, cofnięcie także przez granicę podejścia, przerwany i wznowiony leg, eksport i import legów bez strat. W legach granych przez symulację odsetek wygranych zgadza się z szansą sprzed pierwszej lotki. W przeglądarce cały leg od 501 do zera.
**Gotowe:** rozgrywasz lega przy tarczy i wszystko, czego potrzebujesz, widzisz z linii rzutu.

### F. Po legu
**Robimy:** wykres szans z najważniejszymi momentami, lotka lega, tabela (średnia, xŚrednia, podwójne, najlepsze podejście) oraz to, co najbardziej skróci lega: mniejszy rozrzut w pionie, w poziomie czy brak znoszenia.
**Testy:** średnia zgodna z definicją w SPEC, a suma zmian szansy prowadzi od startu do 0 albo 100%.
**Gotowe:** po legu wiadomo, która lotka przesądziła i co warto trenować.

## 5. Laboratorium
Najważniejszy etap dla analizy danych: pytanie, przewidywanie, dane, test, wniosek.
**Robimy:**
- Rzuty z 23 grudnia 2026 w danych publicznych i wszystkie wyniki policzone od nowa.
- Sprawdzian modelu: każde pole przewidziane z rzutów w pozostałe cztery, z 95% zakresem.
- Testy na rzutach autora: rozrzut w pionie i w poziomie, znoszenie, różnica między dniami, zmęczenie w serii, zależność kolejnych lotek. Podajemy wielkość efektu z przedziałem, a nie samo p, i poprawkę na liczbę testów.
- Liczba lotek potrzebna, żeby wykryć poprawę celności o 10%.
- xŚrednia według SPEC i jej sprawdzenie na nowych seriach.
- Eksperyment T17. Model zaniża wynik autora w T20 i nie wiadomo dlaczego. Przewidywanie i kryterium dla T17, którego autor nie trenuje, trafiają do repozytorium przed rzutami. Potem 99 lotek i wniosek.
- Ekrany „Skąd xŚrednia” i „Laboratorium”. Do tabeli po legu xŚrednia wchodzi razem z częścią 4F.

**Testy:** na danych symulowanych o znanej prawdzie 95% zakresy trafiają w ok. 95% przypadków, a testy bez efektu dają fałszywy alarm w ok. 5%.
**Gotowe:** przewidywanie dla T17 ma w historii repozytorium datę wcześniejszą niż rzuty, a wniosek opisujemy niezależnie od wyniku.

## 6. Raport i zawodowcy
Dwie części, każda na osobnej gałęzi.

### A. Raport
**Robimy:** README z wnioskami na górze i aplikacją jako narzędziem do zbierania danych, krótki raport, opis metody i ograniczeń, źródła danych, nagranie.
**Testy:** każda liczba w README i raporcie zgadza się z plikami wyników. Lighthouse, instalacja na Androidzie i iPhonie, sprawdzenie przez kogoś spoza projektu.
**Gotowe:** ktoś obcy po minucie czytania mówi, jakie było pytanie i co z niego wyszło. Otwiera link, bez rzucania widzi przykład, a potem bez pomocy zapisuje podejście.

### B. Zawodowcy
**Robimy:**
- Profile 16 graczy z trafień z 2019 roku i profile obecnych graczy z publicznych statystyk.
- Sprawdzenie, jak źródła statystyk zawodowców liczą średnią z 3 lotek, i porównanie z definicją w SPEC.
- „Ty kontra zawodowiec”: zawodowiec jako rywal w grze, szansa na leg i mecz oraz co najbardziej ją poprawi. Do tego drugi gracz przy tej samej tarczy.
- Kalibracja szans na meczach nieużytych do dopasowania i na zapisanych legach autora. Silnik wczytuje w tym celu plik z legami.

**Testy:** symulowany zawodowiec odtwarza swoją skuteczność na T20, zamiana graczy miejscami daje symetryczny wynik, zbiory do dopasowania i oceny się nie pokrywają.
**Gotowe:** raport podaje Brier score, kalibrację i miejsca, w których model zawodzi.

## 7. Kamera
Zapis lotek kamerą zamiast palcem. Zaczynamy od próby w Pythonie: jedna seria nagrana nieruchomym telefonem i zaznaczona też ręcznie.
**Kryterium:** do profilu wystarcza błąd położenia do 3 mm w każdej osi, bo zmienia rozrzut autora o mniej niż 1%. Do liczenia punktów w grze potrzeba ok. 1 mm, bo przy 3 mm co ósma lotka trafia do złego pola.
**Gotowe:** decyzja z pomiarem: zapis automatyczny, propozycja do poprawienia palcem albo rezygnacja.
