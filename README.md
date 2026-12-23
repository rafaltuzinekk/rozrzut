# Rozrzut

**Gdzie celować w darta przy Twoim rozrzucie i ile legów urwiesz zawodowcowi?**

Większość graczy celuje w T20, choć nie każdemu się to opłaca. Według naszego modelu przy rozrzucie 30 mm celowanie w T20 daje średnio 40,9 punktu z trzech lotek, a w okolice T19 już 44,2.

Aplikacja z kilkudziesięciu rzutów zaznaczonych na tarczy szacuje rozrzut gracza, wskazuje najlepszy cel dla każdego wyniku w 501 i symuluje mecz z zawodowcem.

> Projekt w budowie. Działa prototyp zapisu rzutów, trwają prace nad silnikiem.

## Jak to działa
1. **Profil.** Punkty trafień dają rozrzut poziomy i pionowy oraz przesunięcie względem celu, z przedziałem niepewności.
2. **Strategia.** Programowanie dynamiczne wybiera cel dla każdego wyniku od 501 do zera.
3. **Mecz.** Symulacja Monte Carlo, lotka po lotce.

## Technologie
Python (numpy, scipy, pytest) dla silnika, TypeScript i React dla aplikacji PWA.

## Dokumentacja
- [Specyfikacja i model](docs/SPEC.md)
- [Strategia testów](docs/TESTY.md)
- [Plan prac](docs/PLAN.md)
- [Dane i źródła](data/README.md)
- [Notatnik: profil autora z 495 lotek](engine/notebooks/my_profile.ipynb)
