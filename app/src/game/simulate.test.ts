import { describe, expect, it } from 'vitest'
import { SEGMENTS } from '../engine/board'
import { segmentProbabilities } from '../engine/fields'
import { profilesAt } from '../engine/profile'
import { PLAYERS } from '../legCases'
import { DART_CASES, hitsOf } from './dartCases'
import { dartNormals } from './random'
import type { Side } from './rules'
import { levelProfile, simulateDart } from './simulate'

describe('niezależność lotek', () => {
  const SEEDS = 4000
  const VISITS = [1, 2, 3, 8, 17]
  const DARTS = [1, 2, 3]
  const SIDES: Side[] = ['player', 'rival']
  type Place = [seedShift: number, side: Side, visit: number, dart: number]

  /** Liczby w poziomie i w pionie dla kolejnych ziaren. */
  function numbers([shift, side, visit, dart]: Place): [number[], number[]] {
    const pairs = Array.from({ length: SEEDS }, (_, i) => dartNormals({ seed: i + 1 + shift, side, visit, dart }))
    return [pairs.map(([x]) => x), pairs.map(([, y]) => y)]
  }
  const mean = (values: readonly number[]) => values.reduce((sum, v) => sum + v, 0) / values.length
  function correlation(a: readonly number[], b: readonly number[]): number {
    const [ma, mb] = [mean(a), mean(b)]
    const product = (p: readonly number[], mp: number, q: readonly number[], mq: number) =>
      p.reduce((sum, v, i) => sum + (v - mp) * (q[i] - mq), 0)
    return product(a, ma, b, mb) / Math.sqrt(product(a, ma, a, ma) * product(b, mb, b, mb))
  }
  const places = SIDES.flatMap((side) => VISITS.flatMap((visit) => DARTS.map((dart) => ({ side, visit, dart }))))
  const KINDS: Record<string, [Place, Place][]> = {
    'w tym samym podejściu': places.map(({ side, visit, dart }) => [[0, side, visit, dart], [0, side, visit, (dart % 3) + 1]]),
    'w sąsiednich podejściach': places.map(({ side, visit, dart }) => [[0, side, visit, dart], [0, side, visit + 1, dart]]),
    'gracza i rywala': places
      .filter(({ side }) => side === 'player')
      .map(({ visit, dart }) => [[0, 'player', visit, dart], [0, 'rival', visit, dart]]),
    'przy kolejnych ziarnach': places.map(({ side, visit, dart }) => [[0, side, visit, dart], [1, side, visit, dart]]),
  }

  it.each(Object.keys(KINDS))('lotki %s', (kind) => {
    const found = KINDS[kind].flatMap(([one, two]) =>
      numbers(one).flatMap((a) => numbers(two).map((b) => Math.abs(correlation(a, b)))),
    )
    expect(Math.max(...found)).toBeLessThan(4 / Math.sqrt(SEEDS))
  })

  it('poziom i pion jednej lotki są niezależne i mają rozkład normalny 0, 1', () => {
    for (const { side, visit, dart } of places) {
      const [x, y] = numbers([0, side, visit, dart])
      const error = 1 / Math.sqrt(SEEDS)
      expect(Math.abs(correlation(x, y))).toBeLessThan(4 * error)
      for (const values of [x, y]) {
        expect(Math.abs(mean(values))).toBeLessThan(4 * error)
        expect(Math.abs(mean(values.map((v) => v * v)) - 1)).toBeLessThan(4 * Math.SQRT2 * error)
      }
    }
  })
})

describe('lotka z ziarna', () => {
  it('zawsze ma te same trafienia', () => {
    expect(hitsOf()).toEqual(DART_CASES.map(({ hit }) => hit))
  })

  it.each([
    ['autor w T20', PLAYERS.author, [0, 103]],
    ['9 × 7 mm ze znoszeniem i korelacją za drutem D16', PLAYERS['9x7_drift'], [-137, -99]],
    ['60 mm w środek, z pudłami', levelProfile(60), [0, 0]],
  ] as const)('100 tys. rzutów trafia w pola tak często, jak mówi profil: %s', (_, profile, aim) => {
    const count = 100_000
    const hits = new Map<string, number>()
    let lost = 0
    for (let i = 0; i < count; i++) {
      const at = { seed: i, side: 'rival', visit: 1 + (i % 20), dart: 1 + (i % 3) } as const
      const { segment, x } = simulateDart(profile, aim, at)
      hits.set(segment, (hits.get(segment) ?? 0) + 1)
      if (x === null) lost += 1
    }
    const at = Float64Array.from(aim)
    const probabilities = segmentProbabilities(at, profilesAt(at, profile.shared, profile.targets))
    let [chi, fields, rest, restHits] = [0, 0, 0, 0]
    const add = (p: number, found: number) => {
      chi += (found - count * p) ** 2 / (count * p)
      fields += 1
    }
    for (const [i, segment] of SEGMENTS.entries()) {
      const [p, found] = [probabilities[i], hits.get(segment) ?? 0]
      if (count * p >= 5) add(p, found)
      else [rest, restHits] = [rest + p, restHits + found]
    }
    if (count * rest >= 5) add(rest, restHits)
    // χ² ma średnią fields − 1 i wariancję 2 · (fields − 1).
    expect(chi).toBeLessThan(fields - 1 + 4 * Math.sqrt(2 * (fields - 1)))
    // Bez pozycji są tylko pudła za krawędzią tarczy. Przy 60 mm to exp(−225,5² / (2 · 60²)).
    if (profile.shared.cov![0] === 3600) {
      const p = Math.exp(-(225.5 ** 2) / 7200)
      expect(Math.abs(lost / count - p)).toBeLessThan(4 * Math.sqrt((p * (1 - p)) / count))
    }
  })
})
