import { describe, expect, it } from 'vitest'
import authorCsv from '../../../data/public/rzuty.csv?raw'
import control from '../../../shared/control/profile.json'
import {
  AUTHOR,
  CONTROL_CASES,
  type ControlValues,
  type Dart,
  type ExpectedProfile,
  SERIES_CASES,
  seriesOf,
} from '../profileCases'
import { type Circle, type Estimate, estimateProfile, mapTargets, playerProfile, profileDarts, type ProfileCI, seriesCircle } from './estimate'
import { type Profile, spreadOf } from './profile'
import { parseThrows } from './throws'

/** Przesunięcie, rozrzut i korelacja z [x, y, xx, xy, yy]. */
function inMillimetres(profile: readonly number[] | null): number[] | null {
  if (!profile || profile.length === 2) return profile && [...profile]
  const [x, y, xx, xy, yy] = profile
  const { sd, corr } = spreadOf([xx, xy, yy])
  return [x, y, ...sd, corr]
}

/** Wynik telefonu w postaci z pliku silnika. */
const numbers = (profile: Profile | null) => profile && [...profile.shift, ...(profile.cov ?? [])]
const interval = (ci: ProfileCI | null) =>
  ci && [...ci.shift, ...ci.sd, ci.corr].map(({ low, high }) => [low, high])

function expectClose(found: unknown, expected: unknown, tolerance: number, where = ''): void {
  if (typeof expected === 'number') {
    // Końce przedziałów rozrzutu liczymy na skali log, więc przy setkach mm liczy się błąd względny.
    const allowed = Math.max(tolerance, 3e-5 * Math.abs(expected))
    expect(Math.abs((found as number) - expected), where).toBeLessThanOrEqual(allowed)
  } else if (Array.isArray(expected)) {
    expect(found, where).toHaveLength(expected.length)
    expected.forEach((value, i) => expectClose((found as unknown[])[i], value, tolerance, `${where}/${i}`))
  } else expect(found, where).toEqual(expected)
}

// Silnik kończy szukanie maksimum trochę wcześniej niż telefon. Końce przedziałów to różnice wielu
// takich dopasowań, stąd większa tolerancja. Liczby w mm, korelacja bez jednostki.
const TOLERANCE = 1e-4
const INTERVAL_TOLERANCE = 1e-3

function expectEngine(found: Estimate, expected: ExpectedProfile): void {
  expect(Object.keys(found.targets).sort()).toEqual(Object.keys(expected.targets).sort())
  for (const [name, target] of Object.entries(expected.targets)) {
    const own = found.targets[name]
    const counts = [own.n, own.positioned, own.censored, own.bounced, own.visits]
    expect(counts, name).toEqual([target.n, target.positioned, target.censored, target.bounced, target.visits])
    expectClose(inMillimetres(numbers(own.profile)), inMillimetres(target.profile), TOLERANCE, name)
    expectClose(interval(own.ci), target.ci, INTERVAL_TOLERANCE, `${name} przedział`)
  }
  expectClose(inMillimetres(numbers(found.shared)), inMillimetres(expected.shared), TOLERANCE, 'wspólny')
  expectClose(interval(found.sharedCi), expected.shared_ci, INTERVAL_TOLERANCE, 'wspólny przedział')
  expectClose(inMillimetres(numbers(found.cautious)), inMillimetres(expected.cautious), TOLERANCE, 'ostrożny')
}

const codes = (list: readonly { code: string }[]) => list.map(({ code }) => code)
const named = (name: string) => estimateProfile(SERIES_CASES.find((item) => item.name === name)!.series)

const circleNumbers = (circle: Circle | null) =>
  circle && [circle.value, ...(circle.ci ? [circle.ci.low, circle.ci.high] : [])]

describe('krąg serii', () => {
  it.each(CONTROL_CASES)('zgadza się z wartościami kontrolnymi: $name', ({ series, tolerance, expected }) => {
    for (const one of series) {
      const { value, ci } = seriesCircle(one)!
      const wanted = expected.targets[one.target].circle
      expect(Math.abs(value - wanted.value), one.target).toBeLessThan(tolerance)
      expect(Math.abs(ci!.low - wanted.low), one.target).toBeLessThan(tolerance)
      expect(Math.abs(ci!.high - wanted.high), one.target).toBeLessThan(tolerance)
    }
  })

  it.each(SERIES_CASES)('zgadza się z silnikiem: $name', ({ series, circles }) => {
    for (const one of series) {
      expectClose(circleNumbers(seriesCircle(one)), circles[one.target], INTERVAL_TOLERANCE, one.target)
    }
  })

  it('ma go każda seria autora, w kolejności rzutów', () => {
    const { circles } = estimateProfile(parseThrows(authorCsv))
    expect(circles.map(({ id }) => id)).toEqual(Object.keys(AUTHOR.circles))
    for (const one of circles) expectClose(circleNumbers(one), AUTHOR.circles[one.id], INTERVAL_TOLERANCE, one.id)
    expect(circles.map(({ target }) => target)).toEqual(['T20', 'T19', 'BULL', 'D20', 'D16'])
    expect(circles[0].time).toMatch(/^2026-12-22/)
  })

  it('liczy go od 15 lotek bez odbitych, osobno dla każdej serii w ten sam cel', () => {
    const line = (n: number): Dart[] => Array.from({ length: n }, (_, i) => [(i * 7) % 11, (i * 5) % 13])
    const at = (id: string, day: string, darts: Dart[]) => {
      const one = seriesOf('BULL', darts)
      return { ...one, id, throws: one.throws.map((thrown) => ({ ...thrown, time: `2026-12-${day}` })) }
    }
    const found = estimateProfile([
      at('nowsza', '24', line(15)),
      at('za krótka', '23', [...line(14), 'X', 'X']),
      at('same pudła', '23', Array.from({ length: 15 }, () => '0')),
      at('starsza', '22', [...line(14), '0']),
    ])
    expect(found.circles.map(({ id }) => id)).toEqual(['starsza', 'nowsza'])
  })
})

describe('profil z serii', () => {
  it.each(CONTROL_CASES)('zgadza się z wartościami kontrolnymi: $name', ({ series, tolerance, expected }) => {
    const found = estimateProfile(series)
    const check = (profile: Profile | null, ci: ProfileCI | null, values: ControlValues) => {
      const { sd, corr } = spreadOf(profile!.cov!)
      const names = ['shift_x', 'shift_y', 'sd_x', 'sd_y', 'corr'] as const
      const value = [...profile!.shift, ...sd, corr]
      interval(ci)!.forEach(([low, high], i) => {
        const wanted = values[names[i]]
        expect(Math.abs(value[i] - wanted.value), names[i]).toBeLessThan(tolerance)
        expect(Math.abs(low - wanted.low), names[i]).toBeLessThan(tolerance)
        expect(Math.abs(high - wanted.high), names[i]).toBeLessThan(tolerance)
      })
    }
    for (const [name, values] of Object.entries(expected.targets)) {
      const target = found.targets[name]
      expect([target.n, target.visits]).toEqual([values.n, values.visits])
      check(target.profile, target.ci, values)
    }
    expect(found.n).toBe(expected.shared.n)
    check(found.shared, found.sharedCi, expected.shared)
    const wanted = [...expected.cautious.shift, ...expected.cautious.cov]
    numbers(found.cautious)!.forEach((value, i) => expect(Math.abs(value - wanted[i])).toBeLessThan(tolerance))
  })

  it('zgadza się z wartościami kontrolnymi bez pudeł', () => {
    const { throws, targets, shared, tolerance } = control.coordinates
    const found = estimateProfile(Object.entries(throws).map(([target, darts]) => seriesOf(target, darts)))
    for (const [name, { n, shift, cov }] of Object.entries(targets)) {
      expect(found.targets[name].n).toBe(n)
      expectClose(numbers(found.targets[name].profile), [...shift, ...cov], tolerance)
    }
    expectClose(numbers(found.shared), [...shared.shift, ...shared.cov], tolerance)
  })

  it('profil autora z danych publicznych zgadza się z silnikiem, razem z pudłami bez pozycji', () => {
    const found = estimateProfile(parseThrows(authorCsv))
    expect(Object.values(found.targets).reduce((sum, { censored }) => sum + censored, 0)).toBeGreaterThan(5)
    expectEngine(found, AUTHOR)
  })

  it.each(SERIES_CASES.filter(({ expected }) => expected))('zgadza się z silnikiem: $name', ({ series, expected }) => {
    expectEngine(estimateProfile(series), expected!)
  })

  it.each(SERIES_CASES.filter(({ expected }) => !expected))('nie ma profilu wspólnego: $name', ({ series }) => {
    const found = estimateProfile(series)
    expect([found.shared, found.sharedCi, found.cautious]).toEqual([null, null, null])
  })

  it('liczy lotki do profilu, pudła i odbite', () => {
    const bounced = named('same odbite')
    expect([bounced.n, bounced.bounced, bounced.thrown]).toEqual([0, 3, 3])
    expect(named('jedna lotka').n).toBe(1)
    expect(named('piętnaście celów po jednej lotce').n).toBe(15)
    // Cel z samymi pudłami nie ma profilu, więc jego lotki nie liczą się do N.
    const misses = named('same pudła w jednym celu')
    expect([misses.n, misses.censored]).toEqual([9, 3])
    expect(estimateProfile([])).toMatchObject({ n: 0, thrown: 0, shared: null, targets: {} })
  })

  it('liczbę lotek do profilu zna bez szacowania', () => {
    const cases = [...SERIES_CASES, ...CONTROL_CASES].map(({ series }) => series)
    for (const series of [...cases, cases.flat(), parseThrows(authorCsv), []]) {
      expect(profileDarts(series)).toBe(estimateProfile(series).n)
    }
  })

  it('profil do gry jest ten sam bez liczenia przedziałów', () => {
    const cases = [...SERIES_CASES, ...CONTROL_CASES].map(({ series }) => series)
    for (const series of [...cases, parseThrows(authorCsv), []]) {
      const estimate = estimateProfile(series)
      expect(playerProfile(series)).toEqual({ n: estimate.n, cautious: estimate.cautious, targets: mapTargets(estimate) })
    }
  })

  it('łączy serie w ten sam cel, a podejść z różnych serii nie skleja', () => {
    const darts = control.coordinates.throws.D16
    const parts = [seriesOf('D16', darts.slice(0, 5)), { ...seriesOf('D16', darts.slice(5)), id: 'druga' }]
    const found = estimateProfile(parts).targets.D16
    expect(found.visits).toBe(Math.ceil(5 / 3) + Math.ceil((darts.length - 5) / 3))
    expectClose(numbers(found.profile), numbers(estimateProfile([seriesOf('D16', darts)]).targets.D16.profile), 1e-9)
  })

  it('cel z korelacją na ograniczeniu ma przedział jak w silniku', () => {
    // Bez jednego podejścia szukanie z wyniku na pełnych danych czasem się nie zbiega. W T19 zależy to
    // od zaokrągleń na danym komputerze.
    const t19: Dart[] = [
      [-25.6, -91], [4.2, -144.2], '0', [-95, 45.2], [37.3, -194.4], [-49.5, -49.9], [-2.6, -121.4], [-94.6, 41.5],
      [-38.8, -55.3], [-25.6, -93.7], [-19.2, -79], [-117.7, 84.9], [-69.7, -15.2], [-5.8, -104.4], '0',
    ]
    expect(estimateProfile([seriesOf('T19', t19)]).targets.T19.ci).not.toBeNull()

    const t20: Dart[] = [
      [137.8, -53], [71, 30.5], [-49.9, 162.8], '0', [128.9, -43.7], [-83.9, 190.3], [7.2, 99.6], [51.2, 35.9],
      [181.2, -89.3],
    ]
    const engine = [
      [-68.25908, 189.71717], [-211.10298, 78.33692], [62.85624, 101.82405], [71.32524, 108.4659], [-0.9999965, 0.9987251],
    ]
    expectClose(interval(estimateProfile([seriesOf('T20', t20)]).targets.T20.ci), engine, INTERVAL_TOLERANCE)
  })

  it('bez żadnego przedziału zostaje profil wspólny z ostrzeżeniem', () => {
    const found = named('pięć celów po jednym podejściu')
    expect(found.sharedCi).toBeNull()
    expect(found.shared?.cov).not.toBeNull()
    expect(found.cautious?.cov).not.toBeNull()
    expect(found.warnings).toEqual([{ code: 'noIntervals' }])
  })

  it('ostrzega kodami', () => {
    const partial = named('bez jednego podejścia nie ma rozrzutu')
    expect(partial.warnings).toContainEqual({ code: 'intervalWithout', targets: ['T19'] })
    expect(codes(partial.targets.T19.warnings)).toEqual(['twoThrows', 'bounced', 'noInterval'])
    expect(codes(named('same pudła w jednym celu').targets.D3.warnings)).toEqual(['noProfile'])
    expect(codes(named('za mało pozycji przy pudle').targets.D3.warnings)).toEqual(['noProfile'])
    expect(codes(named('cel z jedną lotką i cel z dwiema').targets.BULL.warnings)).toEqual(['oneThrow', 'noInterval'])
    expect(codes(named('wynik na ograniczeniu').targets.D20.warnings)).toContain('bound')
    expect(named('zerowy rozrzut w poziomie').targets.T20.warnings).toContainEqual({ code: 'zeroSpread', axes: ['x'] })
  })
})
