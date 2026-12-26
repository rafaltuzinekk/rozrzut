# Rozrzut

**Gdzie celować w darta przy Twoim rozrzucie i ile legów urwiesz zawodowcowi?**

**[Otwórz aplikację](https://rafaltuzinekk.github.io/rozrzut/)** i przesuń suwak celności albo zobacz [przykład z profilem autora](https://rafaltuzinekk.github.io/rozrzut/#przyklad). Tarcza nie jest potrzebna.

Większość graczy celuje w T20, choć nie każdemu się to opłaca. Według naszego modelu przy rozrzucie 30 mm celowanie w T20 daje średnio 40,9 punktu z trzech lotek, a w okolice T19 już 44,1.

Aplikacja z kilkudziesięciu rzutów zaznaczonych na tarczy szacuje rozrzut gracza i wskazuje najlepszy cel dla każdego wyniku od 2 do 501. Docelowo po każdej lotce poda też szansę na wygraną, także z zawodowcem.

> Projekt w budowie. Działa silnik, ekran startowy z suwakiem, zapis serii rzutów z kopią w pliku CSV, profil gracza i mapa celów. Przykład pokazuje te same ekrany na rzutach autora. Po pierwszym otwarciu aplikacja nie potrzebuje internetu, a rzuty zostają na telefonie. Następna jest szansa na wygranie lega, a po niej gra 501.

## Jak to działa
1. **Profil.** Punkty trafień dają rozrzut poziomy i pionowy oraz przesunięcie względem celu, z przedziałem niepewności.
2. **Strategia.** Programowanie dynamiczne wybiera cel dla każdego wyniku od 501 do zera.
3. **Mecz.** Symulacja Monte Carlo, lotka po lotce.

## Technologie
Python (numpy, scipy, pytest) dla silnika, TypeScript i React dla aplikacji PWA. Testy w przeglądarce: Playwright.

Kroje pisma Sofia Sans Extra Condensed i Sofia Sans Semi Condensed są na licencji SIL Open Font License 1.1.

## Uruchomienie
Potrzebne są Node.js 24 i [uv](https://docs.astral.sh/uv/).

```
cd app
npm ci
npx playwright install chromium webkit
npm run dev
```

Wszystkie kontrole naraz: `node scripts/check.mjs` w głównym katalogu.

## Dokumentacja
- [Specyfikacja i model](docs/SPEC.md)
- [Strategia testów](docs/TESTY.md)
- [Plan prac](docs/PLAN.md)
- [Dane i źródła](data/README.md)
- [Notatnik: profil autora z 495 lotek](engine/notebooks/my_profile.ipynb)
