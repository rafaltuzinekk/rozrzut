import { expect, it } from 'vitest'
import type { ProfileWarning, TargetWarning } from '../engine/estimate'
import {
  aimValue,
  cautiousNote,
  dartsWords,
  driftRange,
  driftWords,
  isUnfinished,
  missingWords,
  parseScore,
  profileWarning,
  spreadRange,
  stageWords,
  targetWarning,
} from './words'

it('pas mówi, ile lotek i w co, a pod spodem jaki to profil', () => {
  expect(dartsWords(17, ['T20'])).toBe('lotek w T20')
  expect(dartsWords(1, ['BULL'])).toBe('lotka w środek')
  expect(dartsWords(693, ['BULL', 'T20', 'T19', 'D20', 'D16'])).toBe('lotki w 5 celów')
  expect(dartsWords(40, ['T20', 'T19'])).toBe('lotek w 2 cele')
  expect([0, 7, 14, 15, 29, 30, 98, 99].map(stageWords)).toEqual([
    'do profilu brakuje 15',
    'do profilu brakuje 8',
    'do profilu brakuje 1',
    'profil wstępny',
    'profil wstępny',
    'profil podstawowy',
    'profil podstawowy',
    'profil dokładny',
  ])
})

it('rozrzut i znoszenie mają pełne milimetry i kierunek słowami', () => {
  expect(spreadRange({ low: 24.4, high: 27.0 })).toBe('24–27 mm')
  expect(driftWords(-8.4, 'x')).toBe('8 mm w lewo')
  expect(driftWords(9.6, 'x')).toBe('10 mm w prawo')
  expect(driftWords(2.6, 'y')).toBe('3 mm w górę')
  expect(driftWords(-0.9, 'y')).toBe('1 mm w dół')
  expect(driftWords(-0.4, 'y'), 'zero nie ma kierunku').toBe('0 mm')
  expect(driftRange({ low: -10.2, high: -6.6 })).toBe('7–10 mm')
  expect(driftRange({ low: 1.2, high: 5.4 })).toBe('1–5 mm')
  expect(driftRange({ low: -0.3, high: 5.4 })).toBe('może być 0')
})

it('zdanie o ostrożnym celu jest od 15 do 98 lotek', () => {
  const rest =
    'Cel liczymy ostrożnie: zakładamy, że znoszenie oraz różnica między rozrzutem w pionie i w poziomie są mniejsze, niż wyszło. Z każdą lotką to założenie znaczy mniej.'
  expect([14, 15, 29, 30, 98, 99].map(cautiousNote)).toEqual([
    null,
    `Do 30 lotek profil jest wstępny. ${rest}`,
    `Do 30 lotek profil jest wstępny. ${rest}`,
    rest,
    rest,
    null,
  ])
})

it('mówi, ilu lotek brakuje do mapy', () => {
  expect([8, 1, 3].map(missingWords)).toEqual(['8 lotek', '1 lotki', '3 lotek'])
})

it('wynik to liczba od 2 do 501', () => {
  expect(['2', '40', '501', '007'].map(parseScore)).toEqual([2, 40, 501, 7])
  expect(['', '0', '1', '502', '999'].map(parseScore)).toEqual([null, null, null, null, null])
  // Puste pole i „1” mogą być początkiem dobrej liczby, więc podpowiedź czeka na wyjście z pola.
  expect(['', '1', '0', '502'].map(isUnfinished)).toEqual([true, true, false, false])
})

it('punkty mają jedno miejsce po przecinku, a podejścia dwa', () => {
  expect(aimValue(44.066, 'points')).toBe('44,1')
  expect(aimValue(7.4685, 'visits')).toBe('7,47')
})

it('każde ostrzeżenie profilu ma zdanie', () => {
  const words: [ProfileWarning, string][] = [
    [{ code: 'bounced', share: 0.0541 }, 'Odbite to 5,4% lotek. Nie wiadomo, gdzie by trafiły, więc profil może być mniej dokładny.'],
    [{ code: 'noIntervals' }, 'Nie da się jeszcze podać przedziałów. Potrzeba więcej podejść w jeden cel.'],
    [{ code: 'intervalWithout', targets: ['T19'] }, 'Przedziały nie uwzględniają celu T19, bo jest tam za mało podejść.'],
    [{ code: 'intervalWithout', targets: ['T19', 'D16'] }, 'Przedziały nie uwzględniają celów T19 i D16, bo jest tam za mało podejść.'],
    [
      { code: 'intervalWithout', targets: ['BULL', 'T19', 'D16'] },
      'Przedziały nie uwzględniają celów Środek, T19 i D16, bo jest tam za mało podejść.',
    ],
  ]
  for (const [warning, text] of words) expect(profileWarning(warning)).toBe(text)
})

it('każde ostrzeżenie celu ma zdanie', () => {
  const words: [TargetWarning, string][] = [
    [{ code: 'bounced', share: 0.083 }, 'Odbite to 8,3% lotek w ten cel. Nie wiadomo, gdzie by trafiły.'],
    [{ code: 'noInterval' }, 'Dla tego celu nie da się jeszcze podać przedziału. Potrzeba więcej podejść.'],
    [{ code: 'noProfile' }, 'Za mało zaznaczonych trafień, żeby policzyć ten cel. Jego lotki nie liczą się do profilu.'],
    [{ code: 'oneThrow' }, 'Jedno trafienie to za mało, żeby policzyć rozrzut.'],
    [{ code: 'twoThrows' }, 'Rozrzut z dwóch trafień jest bardzo niepewny.'],
    [{ code: 'zeroSpread', axes: ['x', 'y'] }, 'Wszystkie trafienia są w jednym punkcie, więc rozrzut wynosi 0.'],
    [{ code: 'zeroSpread', axes: ['x'] }, 'Rozrzut w poziomie wynosi 0, bo wszystkie trafienia są w jednej linii.'],
    [{ code: 'zeroSpread', axes: ['y'] }, 'Rozrzut w pionie wynosi 0, bo wszystkie trafienia są w jednej linii.'],
    [
      { code: 'bound', parameters: ['sdY'] },
      'Za dużo pudeł poza tarczą, żeby dobrze zmierzyć rozrzut w pionie. Podana liczba to granica obliczeń.',
    ],
    [
      { code: 'bound', parameters: ['shiftX', 'sdY'] },
      'Za dużo pudeł poza tarczą, żeby dobrze zmierzyć znoszenie w poziomie i rozrzut w pionie. Podane liczby to granice obliczeń.',
    ],
    [
      { code: 'bound', parameters: ['corr'] },
      'Za dużo pudeł poza tarczą, żeby dobrze zmierzyć kształt elipsy. Narysowany kształt to granica obliczeń.',
    ],
  ]
  for (const [warning, text] of words) expect(targetWarning(warning)).toBe(text)
})
