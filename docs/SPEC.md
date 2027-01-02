# Specyfikacja

## Cel
Pokazać graczowi jego rzeczywisty rozrzut, najlepsze miejsca do celowania i szansę na wygraną po każdej lotce, a rekruterowi: statystykę, testowanie hipotez, optymalizację, walidację i działającą aplikację.

## Użytkownik i sytuacja
Gracz stoi przy tarczy z telefonem. Rzuca trzy lotki, zaznacza trzy punkty, wyjmuje lotki. Zapis jednego podejścia ma być szybki i możliwy do cofnięcia.

## Model
1. **Tarcza.** Promienie w mm: DB 6,35; SB 15,9; potrójne 99–107; podwójne 162–170; krawędź tarczy 225,5. Sektory po 18°, zgodnie z ruchem wskazówek zegara od góry: 20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5.
   - Granica pierścieni należy do pola punktowanego wyżej: r = 6,35 to DB, 15,9 to SB, 99 i 107 to potrójna, 162 i 170 to podwójna.
   - Granica sektorów należy do sektora, który zaczyna się na niej zgodnie z ruchem wskazówek zegara, tak jak w prototypie: (20, 20) to S4.
   - Od 170 do 225,5 mm lotka jest w tarczy, ale nie punktuje (`0` z pozycją). Dalej jest poza tarczą.
   - **Cele:** BULL w (0, 0), T1–T20 na r = 103 i D1–D20 na r = 166, na środku kąta sektora. W grze dochodzą środki pojedynczych pól: część wewnętrzna na r = 57,5 i zewnętrzna na r = 134,5. Serii treningowych w pojedyncze pola nie ma, więc w pliku z rzutami taki cel to błąd.
2. **Profil.** Punkt trafienia = punkt celowania + przesunięcie + szum normalny 2D. Rozrzut to odchylenie standardowe w poziomie i w pionie (σx, σy, nie promień), do tego korelacja. Przesunięcie i osie są w układzie tarczy i nie obracają się z celem.
   - **Profil celu** j liczymy z n_j lotek rzuconych w ten cel: lotek z pozycją plus pudeł bez pozycji, bo pudła wchodzą do największej wiarygodności. Lotki odbite (`X`) się nie liczą. Ta sama definicja n_j obowiązuje w profilu wspólnym i w profilu w punkcie celowania.
   - **Profil wspólny:** kowariancję liczymy wewnątrz każdego celu, względem jego własnej średniej, i łączymy z wagami n_j − 1. Przesunięcie to średnia przesunięć celów z wagami n_j.
   - **Profil w punkcie celowania** p zmienia się płynnie, bez skoków na granicach pól. Tym wzorem uśredniamy przesunięcie i macierz kowariancji:
     ```
     profil(p) = (k · wspólny + Σ n_j · K_j · profil_j) / (k + Σ n_j · K_j)
     K_j = exp(−d_j² / (2h²)),  d_j = odległość p od środka celu j
     ```
     Na start k = 100 i h = 30 mm. Obie wartości dobierzemy walidacją krzyżową.
   - Mapa, strategia i mecz dostają funkcję: punkt celowania → profil.
   - **Profil ostrożny** służy w aplikacji tylko do wyboru celu, mapy i strategii. Po 15 lotkach kształt rozrzutu i znoszenie są niepewne, a najlepszy cel mocno od nich zależy. Dlatego w miejsce profilu wspólnego wchodzi:
     ```
     przesunięcie · N / (N + 15)
     ((N − J) · kowariancja wspólna + 15 · s² · I) / (N − J + 15),  s² = (σx² + σy²) / 2
     ```
     N to suma n_j, a J to liczba celów z profilem. Wielkość rozrzutu zostaje z pomiaru, a do koła zbliża się tylko kształt. Reguła działa zawsze, więc cel nie skacze na żadnym progu, a przy 693 lotkach zmienia profil o ok. 2%. Profile celów zostają bez zmian. Ekran profilu pokazuje sam pomiar.
     Symulacja 400 graczy o rozrzucie od 8 do 50 mm, średnia strata punktów z 3 lotek względem najlepszego celu, z błędem standardowym:

     | Lotki | Sam pomiar | Profil ostrożny | Mieszanie z typowym rozrzutem 31 mm |
     |---|---|---|---|
     | 15 | 1,46 ± 0,09 | 0,68 ± 0,03 | 3,23 ± 0,19 |
     | 30 | 0,69 ± 0,04 | 0,47 ± 0,03 | 2,38 ± 0,15 |
     | 99 | 0,22 ± 0,01 | 0,20 ± 0,01 | 0,45 ± 0,03 |

     Ustawienia symulacji (drugi parametr N to odchylenie standardowe):
     - Ziarno 1 w `numpy.random.default_rng`. Każdy gracz rzuca 99 lotek w jeden cel, a profil liczymy z pierwszych 15, 30 i 99.
     - Wielkość rozrzutu s = √(σx · σy) jest log-jednostajna od 8 do 50 mm. Kształt q = exp(N(0,05; 0,22)) daje σx = s / √q i σy = s · √q. Korelacja to N(0; 0,15) przycięta do ±0,6, a znoszenie w każdej osi osobno N(0; 0,2 · s).
     - Lotki to szum normalny 2D, bez pudeł uciętych i bez odbitych.
     - Cel to maksimum oczekiwanych punktów na siatce 1 mm w r ≤ 170, z tym samym oszacowanym profilem w każdym punkcie, bez wag k i h.
     - Strata to 3 × (punkty najlepszego celu − punkty wybranego celu), oba z prawdziwym profilem gracza.
     - Sam pomiar: średnia i kowariancja S z dzielnikiem n − 1. Profil ostrożny: wzór wyżej, N = n, J = 1. Mieszanie: przesunięcie · n / (n + 15) i kowariancja ((n − 1) · S + 15 · 31² · I) / (n − 1 + 15).

     Mieszanie z typowym graczem szkodzi, bo rozrzut różnych graczy różni się kilka razy. Na fragmentach serii autora po 15 lotek strata spadła z 1,07 do 0,52 pkt.
3. **Szacowanie.**
   - Profil celu liczymy ze współrzędnych: średnia i kowariancja z dzielnikiem n − 1.
   - Pudło poza tarczą (`0` bez pozycji) to obserwacja ucięta: wiemy tylko, że r > 225,5 (od środka tarczy). Jeśli takie są, zamiast wzorów liczymy największą wiarygodność. Nie usuwamy ich po cichu. Kowariancję z największej wiarygodności mnożymy przez n/(n − 1), gdzie n to lotki z pozycją plus pudła bez pozycji, żeby bez pudeł zgadzała się ze zwykłym wzorem. Wartości w `shared/control/profile.json` są bez tej poprawki. Ograniczenia: odchylenia standardowe od 2 do 300 mm, |korelacja| ≤ 0,9, przesunięcie do ±225,5 mm w każdej osi. Wynik na ograniczeniu dostaje ostrzeżenie.
   - Lotki odbite (`X`) pomijamy w profilu i zakładamy, że odbicie nie zależy od miejsca trafienia. Odsetek `X` = lotki `X` / wszystkie rzucone lotki, razem z pudłami. Liczymy go osobno dla każdego celu i dla całości, a ostrzeżenie pojawia się, gdy przekracza 5%, w obu miejscach niezależnie.
   - Przedziały ufności 95%: bootstrap, 2000 losowań, stałe ziarno. Losujemy całe podejścia, nie pojedyncze lotki, osobno w każdym celu.
     ```
     oszacowanie ± t(0,975; V − J) · √(V / (V − J)) · odchylenie standardowe losowań
     ```
     Środkiem jest oszacowanie z pełnych danych. Liczymy na skali: przesunięcie bez zmian, log(sd), atanh(korelacja przycięta do ±0,999), a końce wracają do mm i korelacji. V to liczba podejść z co najmniej jedną lotką inną niż `X`, J to liczba celów: dla jednego celu J = 1, dla profilu wspólnego V i J są sumą po celach. Przedziały percentylowe były za wąskie: przy 10 podejściach obejmowały prawdę w 85–90% przypadków zamiast w 95%. Pokrycie sprawdza test `slow`: 1000 symulacji, 10 podejść, każdy parametr między 92,5% a 97,5%.
   - **Przedziały w aplikacji.** Z pudłami bez pozycji 2000 losowań trwa w Pythonie prawie 4 minuty, więc telefon ich nie robi. Liczy profil od nowa bez każdego podejścia po kolei. Dla celu o V_j podejściach wariancja to
     ```
     (V_j − 1) / V_j · Σ (θ_i − średnia θ)²
     ```
     na tej samej skali co wyżej. W profilu wspólnym sumujemy wariancje po celach, a cel bez jednego podejścia zachowuje wagi n_j i n_j − 1 z pełnych danych. Bez tego przy 2–5 podejściach w kilku celach przedziały obejmowały prawdę tylko w 74–93% przypadków. Przedział to oszacowanie ± t(0,975; V − J) · √wariancja. Końce przedziału jak w bootstrapie, a V i J liczymy tylko z celów, które mają przedział.
     W symulacji przedziały obejmowały prawdę w 94–96% przypadków, od 1 do 5 celów i od 2 do 66 podejść w celu. Na rzutach autora ich końce różnią się od bootstrapu najwyżej o 0,3 mm. Cel, któremu bez któregoś podejścia brakuje profilu albo rozrzutu, nie ma przedziału i nie wnosi niepewności do wspólnego, a ekran o tym mówi. Gdy żaden cel nie ma przedziału, np. po jednym podejściu w pięć celów, nie ma go też profil wspólny, ale cel i mapa działają. Wartości kontrolne są w `shared/control/profile_ci.json`.
   - **Krąg serii.** Zmianę w czasie pokazuje średnica kręgu z dwiema trzecimi lotek, 3 · √((σx² + σy²) / 2), osobno dla każdej serii, która ma co najmniej 15 lotek bez odbitych. Przedział liczymy jak wyżej, przez usuwanie po jednym podejściu na skali log, z t(0,975; V − 1). Wartości kontrolne to pole `circle` w `shared/control/profile_ci.json`. Wykres niczego nie rozstrzyga: różnicę między dniami sprawdza test w laboratorium.
   - Z samych pól (dane zawodowców): największa wiarygodność, przedziały percentylowe z bootstrapu parametrycznego. Nazwa `S20` nie mówi, czy lotka trafiła w część wewnętrzną, czy zewnętrzną. Jest opcja ustalonego przesunięcia (0, 0) i korelacji 0, potrzebna dla danych zawodowców. Ograniczenia szacowania: przesunięcie ±50 mm w każdej osi, odchylenia standardowe od 2 do 200 mm, |korelacja| ≤ 0,9. Bez nich wynik potrafi uciec do korelacji bliskiej 1. Wynik na ograniczeniu dostaje ostrzeżenie, bo jest granicą szacowania, a nie pomiarem. Wiarygodność miewa kilka maksimów, więc szacowanie zaczyna z kilku punktów siatki przesunięć, a bootstrap z każdego dobrego maksimum na pełnych danych.
   - **Prawdopodobieństwa pól** dla rozkładu normalnego liczy jedna funkcja, z której korzystają szacowanie z pól, ucięte pudła i mapa celowania. Całka w układzie biegunowym o środku w środku tarczy: po promieniu postać zamknięta (exp i Φ), po kącie kwadratura Gaussa–Legendre'a z przedziałami nie szerszymi niż jedno „kątowe” odchylenie standardowe. Błąd na pole najwyżej 1e-9. Duże siatki liczymy porcjami, w granicy ok. 200 MB pamięci, a wynik nie zależy od wielkości porcji. Odchylenia standardowe poniżej 0,1 mm (rozdzielczość zapisu) podnosimy do 0,1 mm.
   - **Przypadki brzegowe:**
     1. Cel z 1 lotką z pozycją ma przesunięcie, ale nie ma kowariancji; w profilu w punkcie w jej miejsce wchodzi kowariancja wspólna. Cel z 2 lotkami ma kowariancję i dostaje ostrzeżenie. Przedziały ufności celu tylko przy co najmniej 2 podejściach z lotką inną niż `X` i tylko wtedy, gdy losowania się różnią. Cel z jednym podejściem nie wnosi niepewności do przedziału wspólnego, więc wynik o tym ostrzega. Przy pudłach bez pozycji i mniej niż 3 lotkach z pozycją cel nie ma profilu i nie wchodzi do wspólnego; wynik podaje liczbę tych pudeł z ostrzeżeniem.
     2. Przy jednym celu profil wspólny jest profilem tego celu.
     3. Gdy wszystkie lotki są w jednym punkcie, profil ma rozrzut 0 i korelację 0, z ostrzeżeniem i bez przedziałów ufności. Tak samo przy zerowym rozrzucie w jednej osi.
     4. Cel z samymi `X` albo samymi pudłami bez pozycji nie ma profilu; wynik ostrzega i liczy te lotki.
     5. Bez żadnego celu z profilem szacowanie kończy się błędem z komunikatem.
     6. Gdy suma n_j − 1 po celach z profilem wynosi 0 (np. kilka celów po jednej lotce z pozycją), kowariancji wspólnej nie ma i szacowanie kończy się błędem: potrzebne są co najmniej 2 lotki z pozycją w jednym celu. Gdy w losowaniu bootstrapu cel traci profil, kowariancję albo rozrzut, które ma w pełnych danych, losujemy ten cel od nowa. Podajemy, w ilu losowaniach było takie powtórzenie.
4. **Gdzie celować.** Oczekiwane punkty jednej lotki dla każdego punktu celowania na siatce 1 mm w obrębie r ≤ 170, z błędem obliczenia najwyżej 0,05 pkt. Wynik z 3 lotek to 3 × wynik jednej.
   - Mapę składamy z węzłów policzonych dokładnie i splajnu sześciennego. Krok węzłów to mniejsza z wartości σ_min/3 i h/3, ale od 1 do 5 mm, a przy 1 mm splajnu nie ma. σ_min to najmniejszy rozrzut w dowolnym kierunku wśród profili w punktach siatki, już połączonych ze wspólnym, więc cel z 2 lotkami nie blokuje mapy.
   - Gdy σ_min jest poniżej 2 · √(1 − 0,9) ≈ 0,63 mm, mapy nie liczymy i zgłaszamy błąd. To najwęższy kierunek, na jaki pozwalają ograniczenia szacowania: σx = σy = 2 mm i |korelacja| = 0,9. Przy σ_min poniżej ok. 3 mm mapa trwa dziesiątki sekund albo dłużej.
   - Cele gorsze od najlepszego najwyżej o 0,1 pkt na lotkę traktujemy jako prawie równe. Obok jednego najlepszego celu podajemy spójne obszary takich punktów, każdy z polem powierzchni i własnym najlepszym punktem. Wartości w tych obszarach liczymy dokładnie, bez splajnu. Przy remisie wygrywa punkt bliżej środka tarczy.
   - **Mapa dla wyniku** pokazuje w aplikacji początek podejścia. Od 171 do 501 to oczekiwane punkty z 3 lotek, jedna mapa dla wszystkich wyników. Od 2 do 170 to średnia liczba podejść do zera, gdy pierwsza lotka idzie w dany punkt, a każda następna w swój najlepszy cel:
     ```
     1 + Σ P(pole | punkt) · W(pole)
     ```
     W(pole) to średnia liczba podejść po tym podejściu: 0, gdy lotka kończy lega, a oczekiwane podejścia od początku podejścia, gdy daje „bust”. W najlepszym celu ta liczba równa się wynikowi strategii. Strategia szuka celu co 2 mm, więc obok niego trafia się punkt odrobinę lepszy (do 0,002 podejścia przy 9 × 7 mm, u autora do 0,0003). Mapa nie schodzi poniżej wyniku strategii: takie punkty dostają jej wartość. Błąd obliczenia w pozostałych to najwyżej 0,005 podejścia.
   - Mapa dla wyniku sięga r ≤ 190 mm, bo najlepszy cel przy podwójnych bywa za drutem. U autora najdalszy leży 188 mm od środka. Cel jeszcze dalszy (przy 40 × 50 mm i wyniku 2 to 197 mm) zostaje poza kolorami mapy, z dokładną wartością. Od 171 najlepszego celu szukamy w r ≤ 170, jak w mapie oczekiwanych punktów. Obok celu podajemy wartość mapy w środku pola z prostej zasady z `leg.json`: pierwsza lotka idzie tam, a następne w swoje najlepsze cele.
   - **Czas na telefonie:** od otwarcia ekranu po nowej lotce do mapy najwyżej 3 s, a po zmianie wyniku 100 ms, dla rozrzutów z limitu strategii (co najmniej 6 mm w każdej osi, |korelacja| do 0,7). Telefon liczy dopiero wtedy, gdy otwarty jest ekran profilu albo mapy, a nie w czasie zapisywania serii.
     Pomiar na iPhonie (Safari 27.2, strona przez HTTPS, Worker z Bloba) spełnia oba limity. Czas od żądania ekranu do mapy, najwolniejsze z 5 powtórzeń:

     | Rzuty | Do mapy |
     |---|---|
     | autor, 495 lotek | 1266 ms |
     | 9 × 7 mm ze znoszeniem, 99 lotek | 1185 ms |
     | 40 × 50 mm, 99 lotek | 1373 ms |
     | 10 × 20 mm ze znoszeniem, 99 lotek | 1275 ms |
     | 45 × 60 mm, 7 celów i dużo pudeł, 693 lotki | 1742 ms |

     Najwięcej trwa strategia: 1059 ms u autora i 1299 ms w ostatnim wierszu. Profil z przedziałami i kręgami serii to 81 i 320 ms, a mapa 119 i 112 ms. Zmiana wyniku trwa najdłużej 23 ms, przerwa między klatkami 29 ms, a opóźnienie dotknięcia 21 ms przy 420 dotknięciach.
   - **Czego brakuje do mapy.** Decyduje N, czyli suma n_j celów z profilem, w tej kolejności: N = 0 to brak lotek do profilu, od 1 do 14 za mało lotek (ekran podaje, ilu brakuje do 15), od 15 bez 2 lotek z pozycją w jednym celu brak rozrzutu, a na końcu rozrzut za mały na mapę.
5. **Strategia 501.** Start bez podwójnej, koniec na podwójnej albo DB. „Bust” (wynik poniżej zera, równy 1 albo zero bez podwójnej) kończy podejście i cofa wynik do stanu z jego początku. `0` i `X` to lotki rzucone za 0. W zapisie gry 501 lotka po wygranej albo po „bust” w tym samym podejściu to błąd. Serii treningowych to nie dotyczy.
   - Stan to (wynik na początku podejścia, obecny wynik, lotki w ręce), bo „bust” cofa do wyniku z początku. Programowanie dynamiczne daje dla każdego stanu cel o minimalnej oczekiwanej liczbie podejść do zera. Celowy „bust” jest dozwolony. Liczba lotek, którą podajemy obok, dotyczy tej samej strategii i nie jest najmniejszą możliwą.
   - Cel to punkt na całej tarczy (r ≤ 225,5 mm), a nie nazwa pola, bo punkt wyrównuje znoszenie gracza. Przy podwójnych najlepszy punkt bywa kilka milimetrów za drutem. Mapa oczekiwanych punktów zostaje przy r ≤ 170 mm.
   - Cele szukamy na siatce co 4 mm razem z 81 środkami pól, a potem co 2 i 1 mm wokół użytych punktów. Zagęszczenie jest lokalne. Różnica do 1e-9 podejścia to remis i wygrywa punkt bliżej środka tarczy. Najmniejszy rozrzut ogranicza ten sam próg co w mapie, ok. 0,63 mm.
   - **Porównanie z prostą zasadą** z `leg.json` liczymy dokładnie, bez losowania. Przedział 95% to bootstrap po podejściach, a strategie są ustalone na pełnych danych. Porównanie zakłada, że profil jest poprawny: przedział obejmuje niepewność profilu, a nie błąd modelu. Nowe rzuty z 23 grudnia 2026, których nie ma jeszcze w danych publicznych, sugerują, że model zaniża wynik autora w T20 (50,2 pkt z 3 lotek wobec przewidywanych 42). Przewaga T19 nad T20 powyżej 170 jest więc niepewna.
   - Zakończenia do 170 zależą od osobistego profilu: gracz celniejszy na D16 niż na D20 dostaje przy 48 inną radę. Liczy je telefon w Web Workerze, bez tabel i bez serwera.
     - „Do 170” i „powyżej 170” dotyczy obecnego wyniku, także w środku podejścia, a nie wyniku z jego początku.
     - Telefon liczy starty od 2 do 181. Przy starcie od 171 do 181 można w tym samym podejściu zejść do 170 lub niżej i zrobić „bust”, więc cel zależy od wartości startu. Przy starcie powyżej 181 „bust” z wyniku do 170 nie jest możliwy i obowiązuje cel ze stanu (wynik, wynik, lotki w ręce).
     - Cele telefonu leżą na tej samej tarczy (r ≤ 225,5 mm), ale na rzadszej siatce: co 8 mm razem z 81 środkami pól, potem co 4 i 2 mm wokół użytych punktów. Strata względem siatki zagęszczanej do 1 mm może wynosić najwyżej 0,03 podejścia i 1,5% dla każdego wyniku od 2 do 170, gdy rozrzut to co najmniej 6 mm w każdej osi, a |korelacja| najwyżej 0,7. Przy węższych rozrzutach i silniejszej korelacji strata może być większa, np. 1,96% przy 3 × 3 mm z przesunięciem (−6, 4) i 2,1% przy 1 × 20 mm. To świadoma decyzja: krok 1 mm albo start od siatki co 4 mm wydłużyłby liczenie każdemu.
     - Przy zagęszczaniu na telefonie stan sprawdza tylko swój poprzedni cel i jego 8 sąsiadów, a gdy krok ma najwyżej 3000 celów, każdy stan sprawdza wszystkie. Największa strata: profil autora 0,003 podejścia (0,04%), 9 × 7 mm z przesunięciem (−6, 4) i korelacją 0,3 0,005 (0,22%), 10 × 20 mm z przesunięciem (−5, 5) i korelacją 0,5 0,004 (0,18%), 14 × 14 mm z przesunięciem (−6, 4) 0,003 (0,12%), 40 × 50 mm 0,002 (0,01%), a poniżej zakresu limitu 5 × 5 mm z przesunięciem (−6, 4) 0,008 (0,44%). Przy granicy 1200 profil 10 × 20 mm tracił 1,28%.
     - Limit na telefonie: najwolniejsze z 5 powtórzeń do 3 s, a najdłuższa przerwa między klatkami do 100 ms, żeby strona reagowała na dotyk. Pomiar na iPhonie (Safari 27.2, strona przez HTTPS) spełnia oba:

       | Profil | Najwolniejsze z 5 powtórzeń |
       |---|---|
       | profil autora | 1043 ms |
       | 9 × 7 mm, przesunięcie (−6, 4), korelacja 0,3 | 784 ms |
       | 40 × 50 mm | 1228 ms |
       | 10 × 20 mm, przesunięcie (−5, 5), korelacja 0,5 | 1132 ms |

       Najdłuższa przerwa między klatkami to 28 ms, a największe opóźnienie dotknięcia 19 ms.
     - Aplikacja wymaga HTTPS. Na tym samym telefonie przez `http://` w sieci lokalnej te obliczenia, jeszcze z granicą 1200 celów, trwały do 32 s, bo Safari nie kompilowało JavaScriptu.
   - Powyżej 170 celujemy w maksimum oczekiwanych punktów, bez tabel. Strata względem najlepszej strategii, policzona dokładnie na siatce co 4 mm z 81 środkami pól:

     | Rozrzut | Strata w podejściach od 501 | Najgorszy start od 171 do 501 |
     |---|---|---|
     | profil autora, 20 × 20, 30 × 30 i 40 × 50 mm | poniżej 0,000001 | poniżej 0,000001 |
     | 26 × 36 mm, przesunięcie (−9, 4) | 0,00001 | 0,00004 |
     | 14 × 14 mm | 0,00002 | 0,0005 |
     | 9 × 7 mm, przesunięcie (−6, 4), korelacja 0,3 | 0,001 | 0,008 |
     | 9 × 7 mm | 0,0003 | 0,012 |
     | 8,8 × 6,2 mm | 0,0004 | 0,015 |

     Test pilnuje granic 0,002 podejścia od 501 i 0,02 od dowolnego wyniku. Poniżej ok. 6 mm zasada słabnie: najgorszy start traci 0,05 podejścia przy 5 × 5 mm i 0,15 przy 3 × 3 mm.
   - Python liczy też pełną strategię jako punkt odniesienia dla aplikacji.
   - **Symulacja lega** (jeden gracz): strategia to funkcja (wynik na początku podejścia, obecny wynik, lotki w ręce) → punkt celowania. Musi być deterministyczna, bo wołamy ją raz dla każdego stanu. Punkt celowania dalej niż 1000 mm od środka tarczy jest błędem, bo czas i pamięć całki rosną z odległością. Wynik startowy to liczba całkowita od 2 do 501, inny jest błędem.
   - Lega przerywamy po 1000 podejść. Przerwane legi zostają w wyniku, a ostrzeżenie podaje ich liczbę: oczekiwana liczba lotek i podejść jest wtedy dolnym ograniczeniem, średnia z 3 lotek dotyczy tylko rozegranych podejść, a błąd Monte Carlo tego nie obejmuje.
6. **Średnia z 3 lotek** = zdobyte punkty / lotki faktycznie rzucone × 3. Podejście z „bust” daje 0 punktów, a jego rzucone lotki się liczą.
   - W symulacji to iloraz sum po wszystkich legach, a nie średnia ze średnich legów. Błąd Monte Carlo liczymy metodą delta, a jednostką jest leg, bo lotki w jednym legu są zależne:
     ```
     3 / D̄ · √( Σ(P_i − r · D_i)² / (n(n − 1)) ),  r = ΣP / ΣD
     ```
     P_i i D_i to punkty i lotki w legu i, D̄ to średnia liczba lotek, n to liczba legów.
   - Błąd szansy zakończenia w pierwszym podejściu liczymy z p̃ = (k + 1)/(n + 2), a samą szansę z k/n. Bez tego przy k = 0 błąd wychodziłby równy 0. Gdy wszystkie legi mają tyle samo lotek albo podejść, błąd tej liczby wychodzi 0, a wynik dostaje ostrzeżenie, że to nie oznacza dokładności.
7. **Mecz.** Symulacja lotka po lotce: leg, set, format. Każda symulacja ma ziarno losowe i podany błąd Monte Carlo.
8. **Szansa na lega.** Strategia nie patrzy na wynik rywala, więc liczby podejść obu graczy do zera są niezależne i symulacja nie jest potrzebna.
   - Gracz celuje tak jak w punkcie „Strategia 501” na telefonie: do 170 według strategii, wyżej w punkt o największych oczekiwanych punktach. Szansę liczymy z tego samego profilu co strategię, czyli z ostrożnego, żeby gra i mapa opierały się na jednym profilu. Rywal ma własny profil i własną strategię.
   - Rozkład liczby podejść N_s od wyniku s do zera liczymy rekurencją: P(N_s = 1) to szansa zakończenia w jednym podejściu, a dla n > 1 P(N_s = n) = Σ P(s → s′) · P(N_s′ = n − 1). Przejście P(s → s′) obejmuje całe podejście przy strategii gracza, a „bust” zostawia s.
   - Gracz z wynikiem a, który zaczyna podejście, gdy rywal ma b, wygrywa z szansą Σ P(N_a = n) · P(N_b ≥ n). Gdy podejście zaczyna rywal, jest to 1 minus jego szansa.
   - W środku podejścia szansa to średnia po wynikach następnej lotki, aż do końca podejścia.
   - Sumy urywamy, gdy szansa, że żaden z graczy jeszcze nie skończył, spada poniżej 1e-6, a najpóźniej po 1000 podejść. Urwana reszta przypada temu, kto nie zaczyna, bo jego szansa to 1 minus szansa zaczynającego. To najwyżej 1e-6, a więcej tylko po limicie 1000 podejść, przy rozrzutach rzędu 300 mm.
   - Średnia z rozkładu to średnia liczba podejść tej strategii. Wyjątkiem są starty od 171 do 181 na telefonie: strategia zakłada tam najlepszy cel, a gra celuje w maksimum punktów, więc średnia z rozkładu jest wyższa o 0–0,014 podejścia (u autora o 0).
   - Rozkłady dla wyników od 2 do 501 liczymy raz przed legiem, a po lotce tylko średnią po wynikach. Limit na telefonie: przygotowanie jednego gracza razem ze strategią 3 s, a szansa po lotce 50 ms. Pomiar na iPhonie (Safari 27.2, strona przez HTTPS) spełnia oba. Przygotowanie, najwolniejsze z 5 powtórzeń: autor 1487 ms, 9 × 7 mm ze znoszeniem 1285 ms, 40 × 50 mm 1525 ms, 10 × 20 mm ze znoszeniem 1405 ms, 45 × 60 mm z 693 lotkami w 7 celów 2175 ms. Sam rozkład podejść to 86–171 ms, a szansa, droga i plan B po lotce najwyżej 3 ms.
   - Obok podajemy szansę na zejście, czyli na zakończenie lega w tym podejściu tą samą strategią.
   - Lotka lega to ta, po której szansa zwycięzcy wzrosła najbardziej.
   - Przy każdej lotce zapisujemy szansę przed rzutem i po nim. Na zapisanych legach sprawdzimy kalibrację i Brier score.
   - **Szansa przy wybranym celu** to średnia po polach, w które może trafić ta jedna lotka, a dalej gracz gra według strategii. Tak samo liczymy szansę na zejście. Różnicę względem celu programu podajemy w punktach procentowych. Bywa dodatnia, bo strategia nie patrzy na wynik rywala. Celem jest środek pola. Pojedyncze pole ma dwa środki, wewnętrzny i zewnętrzny, i bierzemy ten z większą szansą.
9. **Droga i plan B.**
   - Nazwa celu to pole, w którym leży punkt celowania. Punkt za drutem podwójnych (r > 170) bierze nazwę podwójnej ze swojego sektora. Tak samo punkt dalej niż 150 mm od środka, jeśli ta podwójna kończy lega. Punkt do 15,9 mm to DB przy wyniku 50, a w innych przypadkach SB. Gdy nazwane pole daje „bust”, bierzemy najbardziej prawdopodobne pole, które go nie daje, ale nigdy „0”, a przy remisie to za więcej punktów. Miejsce dotknięte na mapie nazywamy prościej: zwykłe pole, a za drutem podwójna ze swojego sektora.
   - **Celowy „bust”:** gdy nazwane pole daje „bust”, a szansa na „bust” w punkcie celowania wynosi co najmniej 90%, zostaje nazwa prawdziwego pola. Droga się na nim kończy, zostaje wynik z początku podejścia, a planu B nie ma.
   - Remis to różnica prawdopodobieństw do 1e-9, czyli tyle, ile błąd całki.
   - Droga to cele kolejnych lotek tego podejścia, jeśli każda trafi w nazwane pole. Od 170 w dół pokazujemy całą drogę i plan B, wyżej tylko następny cel, bez planu B i bez wyniku, który zostaje.
   - Plan B to dwa najbardziej prawdopodobne wyniki następnej lotki, każdy z następnym celem. Pola za tyle samo punktów to jeden wynik: „po 8” to S8 albo D4, a „po pudle” to 0. Pomijamy wynik planowany, „bust” i zakończenie lega. Przy remisie pierwszy jest wynik za więcej punktów. Przy ostatniej lotce nie ma planu B.
   - Gdy droga nie kończy lega, zamiast szansy na zejście pokazujemy wynik, który po niej zostaje: gracz go sobie ustawia.
10. **xPunkty i xŚrednia.** Pokazują celność bez szczęścia przy drutach.
    - xPunkty lotki to oczekiwane punkty z miejsca trafienia rozmytego szumem normalnym o odchyleniu 5 mm w każdej osi. Lotka odbita i lotka bez pozycji mają 0. xŚrednia = 3 × średnia xPunktów.
    - Wstępna próba na 7 seriach (693 lotki): przy losowym podziale serii na połówki xŚrednia przewiduje drugą połowę z błędem o ok. 11% mniejszym niż zwykła średnia, a przy podziale w kolejności rzucania z większym (5,5 wobec 4,9 pkt). To za mało danych, żeby rozstrzygnąć. Nie piszemy, że xŚrednia lepiej przewiduje, dopóki nie pokażą tego nowe serie z kryterium zapisanym wcześniej.
11. **Sprawdzanie modelu i eksperymenty.**
    - Przewidywanie pola z pozostałych: profil bez rzutów w to pole daje oczekiwaną średnią z 3 lotek i 95% zakres. Zakres obejmuje niepewność profilu, różnice między celami i przypadek w tylu lotkach, ile liczy seria.
    - Eksperyment: przewidywanie, metodę i kryterium zapisujemy w repozytorium przed rzutami. Serii nie powtarzamy po zobaczeniu wyniku.
    - Testy hipotez podają wielkość efektu z przedziałem ufności. Przy kilku testach naraz stosujemy poprawkę Holma. „Nie widać różnicy” nie znaczy „nie ma różnicy”, więc podajemy też, jaki efekt test mógłby wykryć.

## Założenia i ograniczenia
- Strategia minimalizuje oczekiwaną liczbę podejść do zera i nie patrzy na wynik rywala.
- Pomijamy zasłanianie pola przez lotki już wbite w tarczę, zmęczenie i presję meczu.
- Szansa na lega zakłada, że profile obu graczy są dokładne. Nie ma przedziału, więc przy małej liczbie lotek jest orientacyjna.
- Symulacja lega pomija lotki odbite (`X`), bo profil ich nie obejmuje. Średnia gracza z częstymi odbiciami jest więc trochę zawyżona.
- Seria treningowa w jeden cel może być celniejsza niż gra, więc profil może zawyżać celność w meczu.

## Plik z rzutami
Kolumny opisuje `data/README.md`. Plik sprawdzamy w całości i zgłaszamy wszystkie błędy z numerami wierszy. Błąd to:
- brak kolumny, tekst zamiast liczby, nieznany cel, środek celu dalej od reguły niż 0,01 mm (odległość, nie każda oś osobno);
- pole różne od wyznaczonego ze współrzędnych albo tylko jedna współrzędna;
- `X` z pozycją albo pole inne niż `0` i `X` bez pozycji;
- `0` z pozycją przy r ≤ 170 albo r > 225,6 (krawędź tarczy plus 0,1 mm na zaokrąglenie);
- `throw_no` niekolejne od 1 w serii, powtórzone, dłuższe niż 9 cyfr albo niezgodne z `visit` i `dart`;
- data w złej postaci albo nieistniejąca: w eksporcie `time_iso` i `session_updated_iso` to `RRRR-MM-DDTGG:MM:SS[.ułamek]Z` (tylko UTC), w wersji publicznej `time_iso` to sama `RRRR-MM-DD`; o postaci decyduje obecność kolumny `session_updated_iso`;
- różny cel albo różne `session_updated_iso` w wierszach jednej serii;
- nieznana albo powtórzona kolumna, separator inny niż przecinek, plik bez nagłówka, plik nie w UTF-8.

Pusta współrzędna nigdy nie zamienia się w zero. Liczby i daty zapisujemy cyframi 0–9, bez wykładnika. Kolejność kolumn i wierszy jest dowolna. BOM i końce linii CRLF lub CR są dozwolone, puste linie pomijamy. Plik z samym nagłówkiem jest poprawny i nie ma serii.

Każdy eksport zawiera wszystkie serie z telefonu, więc pliki się pokrywają. Dla każdego `session_id` bierzemy wersję z najpóźniejszym `session_updated_iso`. Ta sama chwila przy różnej treści to błąd. Treść serii to cel oraz pozycja, pole i chwila każdej lotki, a chwile porównujemy z dokładnością do 6 cyfr ułamka sekundy. Środek celu służy tylko do sprawdzenia. Wersja publiczna nie ma tej kolumny i ma inne `session_id`, więc nie łączymy jej z eksportami ani z drugą wersją publiczną: te same rzuty policzyłyby się dwa razy.

Aplikacja sprawdza i łączy pliki tak samo jak silnik, a pilnuje tego `shared/csv_cases.json`. Różnice są trzy:
- Wczytuje tylko eksporty. Wersję publiczną odrzuca także wtedy, gdy na telefonie nie ma żadnej serii.
- Odrzuca pliki większe niż 10 MB (ok. 90 tys. lotek), zanim je odczyta.
- Treść komunikatów może być inna, ale numery wierszy są te same.

Plik nie zapisuje serii pustych ani usuniętych, więc wczytanie starszej kopii przywraca usuniętą serię.

## Zapis serii
- Przytrzymanie tarczy pokazuje lupę, a puszczenie zapisuje dokładnie ten punkt, który było w niej widać. Puszczenie dalej niż 225,5 mm od środka anuluje punkt.
- **Lupa stoi w rogu tarczy i nie rusza się za palcem**, zmienia się tylko jej wnętrze. Zaczyna w lewym górnym rogu, a w prawym tylko wtedy, gdy palec jest bliżej niż 28 px od lewego miejsca. W trakcie przytrzymania zmienia róg dopiero, gdy palec podejdzie do niej tak samo blisko, a drugi róg jest wolny. Nad tarczę wystaje najwyżej 100 px i zawsze mieści się na ekranie. Tak samo jest w serii i w legu.
- Punkt zaokrąglamy do 0,1 mm, a dopiero potem wyznaczamy pole, żeby współrzędne i pole w pliku zawsze się zgadzały.
- Seria powstaje z pierwszą lotką i jest pełna po 99, ale można rzucać dalej. Zmiana celu wraca do niedokończonej serii w ten cel, jeśli ostatnia lotka jest z dzisiaj według zegara telefonu. W innym przypadku zaczyna nową.
- Każda lotka to osobna transakcja w IndexedDB, a licznik pokazuje tylko potwierdzone lotki. Gdy zapis się nie uda, widać to od razu, także po wyjściu z serii.
- W dwóch otwartych kartach każda zmiana dotyczy aktualnego stanu bazy, więc karty nie nadpisują sobie lotek. „Cofnij” usuwa tylko tę lotkę, którą widać.
- `session_updated_iso` jest zawsze późniejsze niż poprzednie, także po cofnięciu zegara telefonu. Bez tego przy łączeniu starsza kopia mogłaby wygrać z nowszą.
- Seria cofnięta do zera zostaje na telefonie, ale nie widać jej na liście ani w pliku. Dzięki temu cofnięta lotka nie wraca ze starszej kopii.
- Na iPhonie aplikacja z ekranu głównego ma osobne dane niż Safari, więc podpowiedź o ekranie głównym pojawia się przed pierwszą serią. Według zgłoszeń błędów WebKit pobieranie pliku potrafi tam zawieść bez komunikatu, dlatego kopię zapisuje się przez udostępnianie.

## Ekrany profilu i mapy
- „Twój profil” i „Gdzie celować” działają na wszystkich seriach z telefonu. Przykład to te same dwa ekrany z rzutami autora z `data/public/rzuty.csv`, wbudowanymi w aplikację. Tytuł „Profil autora” zamiast „Twój profil” i podtytuł mapy, na przykład „Profil autora, 495 lotek”, mówią, czyje to dane. Dane publiczne mają samą datę UTC, więc pokazujemy ją bez przeliczania na strefę telefonu.
- Liczenie startuje po otwarciu ekranu. Profil pojawia się od razu, a mapa ok. sekundy później. Przejście między profilem a mapą ani powrót na nie nie liczy niczego od nowa, dopóki nie zmienią się rzuty. Błąd mapy nie zabiera policzonego profilu.
- Etapy (15, 30 i 99) dotyczą lotek całego profilu, bez odbitych. Dopóki jest ich mniej niż 99, w serii obok licznika widać następny etap: „od 15 profil wstępny”, „od 30 profil podstawowy”, „do dokładnego: 41”. Potem zostaje sam postęp serii. Znaczniki 15 i 30 pod paskiem serii są tylko wtedy, gdy cały profil to ta jedna seria.
- Duża liczba na profilu i w podtytule mapy to wszystkie rzucone lotki, także odbite. Etap i brakujące lotki liczymy bez odbitych i bez celów z samymi pudłami. Gdy przez to rzuconych jest już 15, a do profilu nadal brakuje, wyjaśnia to jedno zdanie.
- „Odbite” i „Poza tarczą” zawsze dotyczą wszystkich lotek, także po wybraniu jednego celu. Wiersz jest wtedy, gdy liczba jest większa od zera.
- Wykres „Seria po serii” jest od dwóch serii z kręgiem, bo jedna nie pokazuje zmiany.
- Osie rozrzutu (do 60 mm) i znoszenia (±30 mm) rosną dwukrotnie, gdy nie mieści się sam wynik. Przedział, który się nie mieści, kończy się na krawędzi. Krok osi wykresu to 5, 10, 20, 50 albo 100 mm.
- Poniżej 15 lotek ekran profilu pokazuje trafienia i liczbę brakujących lotek, bez rozrzutu i znoszenia. Od 15 do 98 lotek ma zdanie o tym, że cel liczymy ostrożnie.
- Na mapie przykładu, przy wyniku od 171, czyli tam, gdzie mapa podaje punkty, jest zdanie, że w serii z 23 grudnia, której model nie widział, autor zdobywał w T20 średnio 50,2 punktu z trzech lotek, więc więcej, niż przewiduje mapa.
- Pole „Zostało” przyjmuje liczby od 2 do 501. Przy innej liczbie mapa zostaje bez zmian, a pod polem jest podpowiedź. Przy pustym polu i samej „1” pojawia się dopiero po wyjściu z pola, bo to może być początek dobrej liczby. Przyciski − i + zatrzymują się na 2 i 501.
- W czasie przesuwania palca po mapie widać wartość z mapy, a po puszczeniu dokładną. Zmiana wyniku albo rzutów, np. w drugiej karcie, usuwa dotknięte miejsce. Mapa sięga 190 mm od środka, a punkt pod palcem, który wyjdzie dalej, zatrzymuje się na jej brzegu.
- Mapa przykładu zaczyna od 501, a mapa gracza od ostatnio wybranego wyniku, także po zamknięciu aplikacji. Za pierwszym razem jest to 501.

## Przechodzenie między ekranami
- Każdy ekran poza startem ma w lewym górnym rogu strzałkę „Wstecz”, bo aplikacja otwarta z ekranu głównego iPhone’a nie ma przycisków przeglądarki.
- Strzałka prowadzi na poprzedni ekran, tak samo jak „wstecz” w przeglądarce. Gdy poprzedniego ekranu nie ma, na przykład po wejściu z linku, prowadzi na ekran nadrzędny: z serii na listę serii, z mapy na profil, którego dotyczy, a z pozostałych ekranów na start.
- Po powrocie ekran jest przewinięty tam, gdzie był, a profil pokazuje ten sam cel. Profil otwarty od nowa zaczyna od „Razem” i od góry.
- Wybór celu nie zostaje w historii: z nowej serii strzałka prowadzi na ekran sprzed wyboru. Gdy gracz wybierze ten sam cel i wróci do tej samej serii, w historii nie przybywa wpisu.

## Gra
Leg 501: start bez podwójnej, koniec na podwójnej albo DB. Gracz rzuca do prawdziwej tarczy i zaznacza trafienia, a lotki rywala losuje telefon.
- **Rywal.** Duch ma taki sam profil jak gracz. Poziom to rozrzut równy w obu osiach i bez przesunięcia, od 5 do 60 mm co 1 mm, jak na suwaku. Rywal gra własną najlepszą strategią.
- **Profil na czas lega.** Do gry potrzeba profilu, czyli co najmniej 15 lotek. Leg zapamiętuje profil ostrożny z chwili startu i używa go do końca, także po przerwie. Serie rzucone w międzyczasie go nie zmieniają.
- **Kto zaczyna.** Wybiera gracz. Podpowiadamy tego, kto nie zaczynał poprzedniego lega z tym samym rywalem tego samego dnia, a w pierwszym legu gracza.
- **Lotka gracza.** Dotknięty punkt działa jak w serii: lupa, zaokrąglenie do 0,1 mm, anulowanie dalej niż 225,5 mm od środka. „Pudło” to lotka poza tarczą albo odbita: 0 punktów, bez pozycji.
- **Lotka rywala.** Punkt celowania ze strategii plus przesunięcie i szum normalny 2D z profilu w tym punkcie, zaokrąglone do 0,1 mm. Dalej niż 225,5 mm to pudło bez pozycji. Lotek odbitych nie losujemy. Liczby losowe zależą tylko od ziarna lega, numeru podejścia i numeru lotki, a strategia nie patrzy na wynik gracza. Cofnięcie nie daje więc rywalowi nowych rzutów.
- **Kolejka.** Podejście kończy się po trzeciej lotce, po „bust” albo po wygranej. Potem rzuca druga strona.
- **„Cofnij”** usuwa ostatnią lotkę gracza i wszystkie lotki rywala po niej. Działa także w trakcie podejścia rywala i po zakończeniu lega.
- **Zapis.** Każda lotka, także rywala, to osobna transakcja w IndexedDB, z tymi samymi zasadami co w serii. Przy lotce zapisujemy punkt i nazwę celu, trafienie, czas, szansę gracza na lega przed rzutem i szansę rzucającego na zejście przed rzutem. Szansa po rzucie to szansa przed następną lotką, a po ostatniej 1 albo 0. Cel lotki to ten, który był na ekranie, także wybrany ręcznie. Obie szanse są zawsze dla strategii programu, więc wykres nie zależy od wyboru celu.
- **Przerwany leg.** Niedokończony leg jest najwyżej jeden. Po ponownym otwarciu aplikacji wraca w to samo miejsce, także w środku podejścia rywala. Rozpoczęcie nowego usuwa niedokończony, po potwierdzeniu, a leg bez żadnej lotki bez pytania.
- **Bilans** to legi wygrane przez obie strony tego samego dnia z tym samym rywalem.
- **Lotki z gry nie wchodzą do profilu.** Cel na ekranie, także wybrany ręcznie, nie mówi, czy gracz naprawdę w niego celował.
- **Kiedy można grać.** Oprócz 15 lotek potrzebny jest rozrzut, i to nie za mały: warunki są takie same jak przy mapie.
- **Początek lega.** Leg zapisuje się po przygotowaniu obu graczy, w jednej transakcji z usunięciem niedokończonego. Gdy przygotowanie się nie uda, stary leg zostaje.
- **Dwie karty.** Lotkę zapisujemy z jej numerem w legu, bo jej cel i szansa dotyczą konkretnego stanu. Gdy to miejsce zajmuje już inna lotka albo leg zmienił się od policzenia celu i szansy (np. po cofnięciu i innym rzucie), zapis jest odrzucany i karta pokazuje aktualny stan. Ta sama lotka rywala z drugiej karty to nie błąd.
- **Cofnięcie zakończonego lega** otwiera go na nowo, więc działa tylko wtedy, gdy nie ma innego niedokończonego. Leg wczytany z pliku nie ma ziarna ani profilu i cofnąć się go nie da.
- **„Tego samego dnia”** dotyczy dnia, w którym leg się zaczął, według zegara telefonu. W bilansie i w podpowiedzi, kto zaczyna, liczą się tylko zakończone legi.
- **„Co najbardziej skróci lega”** po legu liczymy z profilu z dnia gry, gdy leg go ma, a w przeciwnym razie z obecnego profilu gracza, i ekran to mówi.

## Ekrany gry
- **Start.** Gdy da się grać, żółty przycisk to „Zagraj lega”, a obok jest „Wróć do serii” albo „Nowa seria”. Przy przerwanym legu żółty to „Wróć do lega”, obok jest „Nowy leg”, a nad nimi wynik: „Leg z Duchem: ty 113, Duch 36”. Kto nie ma jeszcze profilu, widzi start bez zmian, ale przerwanego lega może dokończyć zawsze, bo ma on własny profil. Zamiast „Nowy leg” jest wtedy przycisk serii.
- **Leg bez żadnej lotki** nie jest przerwany: start go nie pokazuje, a nowy zastępuje go bez pytania.
- **Wybór rywala.** Duch albo Poziom, do tego kto zaczyna i szansa gracza na lega. Tarcza pokazuje rozrzut rywala wokół jego najlepszego celu przy 501. Ostatni wybór rywala i poziomu zostaje na telefonie. Znacznik „ty” pod suwakiem to √((σx² + σy²) / 2) z profilu ostrożnego, zaokrąglone do 1 mm, a podpis, który by na niego zachodził, znika. Poza zakresem suwaka znacznika nie ma. Wybór w „Zaczyna” zostaje po zmianie rywala, do wyjścia z ekranu. Bez profilu ekran mówi, czego brakuje, i prowadzi do serii.
- **Przygotowanie w tle.** Obliczenia zaczynają się po otwarciu wyboru rywala, a po ruchu suwaka dopiero po jego puszczeniu. Przygotowanego gracza nie liczymy drugi raz, gdy zmienia się tylko rywal, a zmiana tego, kto zaczyna, nie liczy od nowa żadnego z nich. „Zacznij lega” działa od razu: jeśli obliczenia jeszcze trwają, leg zaczyna się sam, gdy się skończą. Start lega nie powtarza przygotowania. Dopóki szansa się liczy, zamiast niej jest „…”, a naciśnięty przycisk ma napis „Zaczynamy…”. Zmiana wyboru albo wyjście z ekranu odwołuje taki start.
- **Nowy leg przy przerwanym.** Po „Zacznij lega” pytamy: „Przerwany leg z Duchem, 113 do 36, zostanie usunięty.” Przyciski: „Usuń i zacznij” oraz „Wróć do lega”.
- **Tarcza w legu** przybliża się do następnego celu gracza. „Cała tarcza” zmienia widok do końca lega. Dopóki palec dotyka tarczy, widok się nie przesuwa, a po puszczeniu przechodzi do nowego celu.
- **Zanim policzą się szanse**, wynik i trafienia już widać, a obok drogi jest „Liczymy szanse…”. Tarcza i „Pudło” czekają, a „Cofnij” działa. W trakcie gry tak samo jest wtedy, gdy obliczenia po lotce trwają dłużej niż 0,1 s.
- **Obok drogi**, po kolei: przy celu wybranym ręcznie „zamiast T19” i różnica szansy; szansa na zejście w tym podejściu, jeśli po zaokrągleniu jest większa od 0,0%; „poniżej 0,1%”, gdy droga kończy się zejściem, ale szansa jest mniejsza; „Wracasz do 32” przy celowym „bust”; „Ustawiasz 32” w pozostałych. Powyżej 170 jest tam średnia z 3 lotek gracza w tym legu, a przed jego pierwszą lotką nic. W podejściu rywala jest „Wraca do 32” albo „Ustawia 32”, a powyżej 170 nic.
- **Plan B** pokazuje tylko cele inne niż ten, który i tak jest następny na drodze, czyli jej drugie pole. Gdy nic nie zostaje, wiersz jest pusty, ale zachowuje wysokość.
- **Zmiana celu.** „Zmień cel” pokazuje całą tarczę i sześć pól: zalecane przez program i pięć następnych według szansy na lega, każde z różnicą szansy. Gracz wybiera pole z listy albo dotyka tarczy, a wtedy liczy się najbliższy środek pola. Droga, plan B, zbliżenie i elipsa dotyczą potem wybranego celu, a obok drogi jest „zamiast T19” i różnica szansy. Wybór zostaje do końca podejścia, dopóki program poleca to samo pole co w chwili zmiany. „Cofnij” przywraca cel cofniętej lotki, a po odświeżeniu wraca cel programu. Rywal zawsze gra według programu.
- **Dwa panele wyników.** Ten, kto rzuca, ma duży panel: licznik 160 px i trzy pola, które wypełniają się od razu po każdej lotce. Ostatnia jest wyróżniona, a nad polami jest suma podejścia. Puste pola to lotki w ręce. Drugi panel jest mały: trzy pola z lotkami z jego ostatniego podejścia, ich suma i wynik. Razem mają zawsze 202 px, więc przy zmianie kolejki nic pod nimi się nie przesuwa. Podejście rywala zostaje w małym panelu przez całe następne podejście gracza. Po „bust” zamiast sumy jest „bust”, a pola nierzuconych lotek są puste. Przed pierwszym podejściem nie ma pól ani sumy. Pod imieniem jest bilans, np. „legi 2”.
- **Wykres szans** obejmuje całego lega i mieści się na szerokość. Skala to 50% ± 25 punktów, a gdy szansa wyjdzie poza nią, od 0 do 100%.
- **Podejście rywala** zaczyna się samo: pierwsza lotka po 0,8 s, następne co 0,9 s, a po ostatniej 0,9 s przerwy i widok wraca do celu gracza. Widać wtedy całą tarczę, a cel, droga i trafienia rywala są kremowe, bo żółty należy do gracza. „Pomiń” od razu rzuca resztę podejścia, bez przerwy na końcu, a naciśnięte w przerwie ją kończy. „Cofnij” działa cały czas i zatrzymuje rywala. Gdy aplikacja jest w tle, rywal czeka.
- **Koniec lega.** „Wygrywasz” albo „Przegrywasz”, dzisiejszy bilans z tym rywalem, wykres szans od 0 do 100% ze startem, najniższym punktem (po przegranej najwyższym) i ostatnią lotką, średnia z 3 lotek i najlepsze podejście obu stron. Po lotce gracza ten ekran jest od razu, a po lotce rywala po 0,9 s. Najwyższy punkt nazywa się „Szczyt”, a najniższy „Dołek”. Gdy jest nim start, zostaje sam „Start”. „Cofnij” wraca do lega. „Rewanż” od razu zaczyna następnego z tym samym rywalem, a rozpoczyna ten, kto nie zaczynał poprzedniego. „Zmień rywala” prowadzi do wyboru.
- **Bilans** na ekranach lega jest z dnia, w którym ten leg się zaczął. Gdy to nie dziś, zamiast „Dziś” jest data.
- **Rewanż** bierze obecne serie, przygotowuje się w tle i tak jak start z wyboru rywala czeka na koniec obliczeń. Przy innym przerwanym legu pada to samo pytanie co przy nowym. Gdy z obecnych serii nie da się grać, przycisk jest nieaktywny, a powód podaje wybór rywala. Gdy rewanż się nie zacznie, koniec lega zostaje, z komunikatem i działającymi „Rewanż” i „Cofnij”.
- **„Cofnij” na końcu lega** jest nieaktywne, gdy trwa inny leg, i dla lega z pliku.
- **Adresy.** Każdy leg ma własny: niedokończony otwiera grę, a zakończony ekran końca lega, także po odświeżeniu. Leg zaczęty z wyboru rywala zastępuje go w historii, więc strzałka prowadzi z lega na ekran sprzed wyboru. Rewanż tak samo zastępuje poprzedniego lega.
- **Ekran telefonu nie gaśnie** w trakcie lega, jeśli przeglądarka na to pozwala.
- **Błędy.** Po awarii obliczeń wynik zostaje na ekranie, a pasek ma przycisk „Spróbuj ponownie”. Nieudany zapis lotki wygląda tak jak w serii, a przy lotce rywala zatrzymuje jego podejście do ponowienia. Na końcu lega na telefonie pasek stoi nad dolnymi przyciskami, żeby nie zasłaniał „Cofnij” w nagłówku. Leg usunięty w drugiej karcie pokazuje „Tego lega już nie ma”.
- **Niski ekran.** Poniżej 700 px wykres maleje do jednego wiersza z szansami, a potem maleje tarcza. Na końcu lega maleje wykres. Licznik tego, kto rzuca, ma zawsze 160 px, więc poniżej 390 px szerokości zwęża się kolumna obok niego. Trzy pola drogi są węższe niż jedno albo dwa. Od 900 px szerokości tarcza jest po lewej, a reszta po prawej. Na końcu lega po lewej jest wykres.

## Plik z legami
Jeden wiersz to jedna lotka gracza albo rywala. Plik zawiera tylko zakończone legi. Postać liczb i dat, kodowanie, separator i zgłaszanie błędów są takie jak w pliku z rzutami.

| Kolumna | Treść |
|---|---|
| `leg_id`, `leg_start_iso`, `leg_updated_iso` | identyfikator, początek i ostatnia zmiana lega |
| `starts` | kto zaczynał: `player` albo `rival` |
| `rival`, `rival_sd_mm` | `ghost` bez rozrzutu albo `level` z rozrzutem w mm |
| `throw_no`, `thrower`, `visit`, `dart` | kolejna lotka lega, `player` albo `rival`, numer podejścia tej strony i lotka w podejściu |
| `score_before`, `score_after` | wynik rzucającego przed lotką i po niej; po „bust” wraca wynik z początku podejścia |
| `aim`, `aim_x_mm`, `aim_y_mm` | nazwa celu i punkt celowania |
| `x_mm`, `y_mm`, `segment` | trafienie; pudło bez pozycji to `0` z pustymi współrzędnymi |
| `chance_before`, `chance_after` | szansa gracza na lega, 6 cyfr po przecinku |
| `finish_before` | szansa rzucającego na zejście w tym podejściu |
| `time_iso` | chwila zapisania lotki |

- Błąd to także leg niezgodny z zasadami 501: zła kolejność rzucających, wynik różny od wyliczonego z pól, lotka po „bust” albo po wygranej, leg bez zwycięzcy, a także szansa po lotce różna od szansy przed następną.
- Pliki łączymy jak serie: dla każdego `leg_id` wygrywa najpóźniejszy `leg_updated_iso`, a ta sama chwila przy różnej treści to błąd.
- Kopia zapasowa to dwa pliki, z rzutami i z legami. Na iPhonie i iPadzie zapisuje je jeden przycisk, w jednym udostępnieniu. Inne przeglądarki potrafią bez błędu pominąć drugie pobranie po jednym dotknięciu, więc po pliku z rzutami pojawia się przycisk „Zapisz legi”. Wczytać można jeden albo oba naraz, a rodzaj poznajemy po nagłówku. Gdy jeden jest błędny, nie zmienia się nic. Ekran mówi, ile serii i zakończonych legów jest na telefonie, a trwający leg nie wchodzi do kopii.
- Punkt celowania ma dokładność do 0,01 mm, a obie szanse do 6 cyfr po przecinku. Tak samo zaokrąglone są w bazie, żeby plik i telefon miały tę samą treść.
- `X` w pliku z legami to błąd, bo gra zapisuje lotkę odbitą jako `0`.
- Złe wartości w polach zgłaszamy wszystkie, a niezgodność z zasadami tylko w pierwszym takim wierszu lega, bo następne z niej wynikają.
- Plik z legami może mieć do 30 MB (ok. 1700 legów). Naraz można wczytać najwyżej jeden plik z rzutami i jeden z legami.
- Plik nie zawiera ziarna ani profilu. Gdy leg jest też na telefonie, zachowuje swoje.

## Wartości kontrolne
Policzone niezależnie przed startem projektu, rozrzut równy we wszystkich kierunkach, bez przesunięcia:

| Rozrzut | 3 lotki, celowanie w środek T20 | Najlepszy cel, 3 lotki |
|---|---|---|
| 10 mm | 88,5 | 88,6 (T20) |
| 20 mm | 51,7 | 53,4 (okolice T19) |
| 30 mm | 40,9 | 44,2 (okolice T19) |
| 40 mm | 36,5 | 40,8 (pole 7, w stronę środka) |

Tolerancja: 0,3 pkt. Te same wartości, przypadki pól i podejścia 501 są w `shared/control/`. Dokładne oczekiwane liczby lotek i podejść dla prostej strategii są w `shared/control/leg.json`. Profile ze współrzędnych, profil w punkcie celowania, największa wiarygodność z uciętymi pudłami i prawdopodobieństwa pól są w `shared/control/profile.json`, a przedziały ufności z aplikacji i profil ostrożny w `shared/control/profile_ci.json`. Najlepsza strategia przy 81 dozwolonych celach i trzech profilach jest w `shared/control/strategy.json`. Szansa na lega, rozkład liczby podejść, droga i plan B przy prostej zasadzie są w `shared/control/leg_chance.json`.

Odzyskiwanie profilu: 99 lotek w środek, przesunięcie (4, −7), rozrzut 19 × 26 mm, 200 powtórzeń ze stałym ziarnem. Typowy błąd (RMSE) rozrzutu, osobno dla każdej osi: ze współrzędnych poniżej 3 mm, z samych pól poniżej 4,0 mm. Symulacja z 2000 powtórzeń dała ze współrzędnych 1,4 i 1,8 mm, a z pól 2,4 mm w poziomie i 3,3 mm w pionie (wcześniejsze 2,5 i 3,0 mm opierały się na słabym założeniu o korelacji). Pełna wersja jest testem `slow`. Wersja krótka ma 30 powtórzeń i progi 3 mm dla współrzędnych oraz 5,0 mm dla pól.

Zawodowcy (T20, sezon 2019, źródło w `data/README.md`), przy założeniu celowania w środek T20: van Gerwen 45,3% trafień, rozrzut ok. 8,8 × 6,2 mm; Wade 38,0%, ok. 8,8 × 7,6 mm.

## Wejście do aplikacji
Nikt nie musi rzucać, żeby zobaczyć, o co chodzi. Ekran startowy daje trzy drogi:
1. **Zobacz przykład.** Te same ekrany profilu i mapy co u gracza, z rzutami autora z danych publicznych. Droga dla rekrutera, bez tarczy i bez konta. Mecz i zawodowcy dochodzą razem z tymi ekranami.
2. **Ustaw suwakiem.** Rozrzut równy w obu osiach i bez przesunięcia, od 5 do 60 mm co 1 mm. Obok suwaka podajemy średnicę kręgu z dwiema trzecimi lotek, czyli 3 odchylenia standardowe: 26 mm to krąg 78 mm. Cele i punkty dla wszystkich ustawień liczy wcześniej silnik i zapisuje w `shared/start.json`. Podpisy pod suwakiem są przybliżone: „zawodowiec” to 8 mm, „autor” 31 mm, a „początkujący” 50 mm, przyjęte umownie.
3. **Zmierz siebie.** Od 15 lotek profil wstępny, od 30 podstawowy, od 99 dokładny. Zawsze z przedziałem niepewności. Liczą się wszystkie lotki profilu, bez odbitych, a nie jedna seria. Każda kolejna lotka go poprawia i nie trzeba rzucać wszystkiego jednego dnia. Od 15 lotek na starcie pod głównym przyciskiem są „Twój profil”, „Gdzie celować” i „Twoje serie”, a wcześniej „Zobacz przykład” i „Twoje serie”. Kto nie ma jeszcze rzutów, widzi „Zobacz przykład”, a na wyborze celu link do wczytania pliku. Gdy ostatnio zmieniana seria ma mniej niż 99 lotek, przycisk nazywa się „Wróć do serii”, a nad nim jest cel i postęp.

Profil przykładowy, z suwaka i zmierzony są wyraźnie podpisane, żeby nikt ich nie pomylił.

## Wygląd
- Licznik i droga zamiast zdań: ile zostało, pola na kolejne lotki, plan B. Licznik ma być czytelny z linii rzutu (2,37 m).
- Kolory pubowej tablicy: bordowe tło `#4a0f1c`, kremowy tekst `#f3e6c8`, żółty `#ffd84a` tylko dla najważniejszej rzeczy na ekranie, np. następnego celu.
- Kroje Sofia Sans Extra Condensed (liczby) i Sofia Sans Semi Condensed (tekst) są częścią aplikacji, żeby działały bez internetu.
- W grze tarcza przybliża się do następnego celu. Elipsa ma półosie 1,5 odchylenia standardowego, więc obejmuje dwie trzecie lotek.
- Dotykane elementy mają co najmniej 44 px, tekst kontrast co najmniej 4,5:1, a systemowe ograniczenie ruchu wyłącza animacje.
- Na ekranie startowym tarcza i suwak są widoczne razem, także na niskim ekranie: najpierw maleje tarcza, potem pod krawędź schodzą przyciski. Od 900 px szerokości tarcza jest po lewej, a wyniki i suwak po prawej.

## Aplikacja, wersja 1.0
- Start: przykład, suwak celności i pomiar siebie.
- Zapis serii na rysunku tarczy: lupa, cofanie, odbita, poza tarczą, wybór celu.
- Profil: rozrzut, przesunięcie, elipsa, niepewność, zmiana w czasie.
- Gdzie celować: mapa oczekiwanych punktów i zalecany cel dla dowolnego wyniku 2–501, z osobistymi zakończeniami do 170. Użytkownik podaje wynik z początku podejścia, a kolejne lotki zaznacza w grze.
- Gra: licznik, osobista droga, plan B i szansa na lega po każdej lotce. Rywal to duch z profilem gracza, poziom z suwaka albo zawodowiec.
- Po legu: wykres szans, lotka lega, tabela statystyk i to, co najbardziej skróci lega.
- Laboratorium: sprawdzian modelu, testy na rzutach autora, eksperymenty, xŚrednia.
- Ty kontra zawodowiec: szansa na leg i co najbardziej ją poprawi.
- Działa bez internetu po pierwszym otwarciu i bez serwera. Wymaga HTTPS (punkt „Strategia 501”). Rzuty i legi są w IndexedDB na telefonie, a eksport i import plików służą jako kopia zapasowa. Bez niej wyczyszczenie danych przeglądarki usuwa je na stałe.
- Nowa wersja nigdy nie przeładowuje strony sama, bo przerwałaby serię albo lega. Pojawia się pasek z przyciskiem „Odśwież”, a bez niego nowa wersja wchodzi po zamknięciu aplikacji.

## Poza zakresem 1.0
Zapis kamerą (etap 7), konta użytkowników, gra online, płatności, zakłady.

## Do rozstrzygnięcia po pierwszych danych
- Jakie k i h w profilu w punkcie celowania? Na start 100 i 30 mm, potem walidacja krzyżowa.
- Czy rozkład normalny pasuje i czy rozrzut przy środku i przy T20 się różni? Tylko diagnostyka w notatniku: Q-Q odległości Mahalanobisa względem χ²₂, porównanie z t-Studenta, test ilorazu wiarygodności. Wynik nie przełącza modelu automatycznie.
- Czy rozmycie 5 mm w xPunktach to dobry wybór? Sprawdzimy na nowych seriach.
- Czy w grze gracz rzuca tak samo jak w serii treningowej? Porównamy rozrzut z zapisanych legów i z serii.
