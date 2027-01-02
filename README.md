# Rozrzut

**Gdzie celować w darta przy Twoim rozrzucie i ile legów urwiesz zawodowcowi?**

**[Otwórz aplikację](https://rafaltuzinekk.github.io/rozrzut/)** i przesuń suwak celności albo zobacz [przykład z profilem autora](https://rafaltuzinekk.github.io/rozrzut/#przyklad). Tarcza nie jest potrzebna.

Większość graczy celuje w T20, choć nie każdemu się to opłaca. Według naszego modelu przy rozrzucie 30 mm celowanie w T20 daje średnio 40,9 punktu z trzech lotek, a w okolice T19 już 44,1.

Aplikacja z kilkudziesięciu rzutów zaznaczonych na tarczy szacuje rozrzut gracza i wskazuje najlepszy cel dla każdego wyniku od 2 do 501. W grze 501 po każdej lotce podaje też szansę na wygranie lega. Docelowo także z zawodowcem.

> Projekt w budowie. Działa silnik, ekran startowy z suwakiem, zapis serii i legów z kopią w plikach CSV, profil gracza, mapa celów i gra 501. Rywal to Duch, który rzuca tak jak gracz, albo poziom ustawiony suwakiem. Przykład pokazuje te same ekrany na rzutach autora. Po pierwszym otwarciu aplikacja nie potrzebuje internetu, a rzuty i legi zostają na telefonie. Następne jest laboratorium: testy statystyczne na rzutach autora.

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
