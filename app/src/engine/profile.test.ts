import { describe, expect, it } from 'vitest'
import control from '../../../shared/control/profile.json'
import { CASES, H_MM, K } from '../phoneCases'
import type { Point } from './board'
import { type Cov, profilesAt, smallestSd, spreadAt, type Targets } from './profile'

const { targets: rawTargets, shared, at_point: atPoint, tolerance } = control.coordinates
const targets: Targets = Object.fromEntries(
  Object.entries(rawTargets).map(([name, { n, shift, cov }]) => [
    name,
    { n, profile: { shift: shift as unknown as Point, cov: cov as unknown as Cov } },
  ]),
)
const sharedProfile = { shift: shared.shift as unknown as Point, cov: shared.cov as unknown as Cov }

function expectClose(found: ArrayLike<number>, expected: ArrayLike<number>, tolerance: number) {
  expect(found.length).toBe(expected.length)
  for (let i = 0; i < expected.length; i++) expect(Math.abs(found[i] - expected[i])).toBeLessThan(tolerance)
}

describe('profil w punkcie celowania', () => {
  it('zgadza się z wartościami kontrolnymi', () => {
    const points = Float64Array.from(atPoint.flatMap(({ point }) => point))
    const found = profilesAt(points, sharedProfile, targets, control.coordinates.k, control.coordinates.h_mm)
    expectClose(found, atPoint.flatMap(({ shift, cov }) => [...shift, ...cov]), tolerance)
  })

  it('dla jednego punktu to samo jako przesunięcie i kowariancja', () => {
    const [{ point, shift, cov }] = atPoint
    const found = spreadAt(point as unknown as Point, sharedProfile, targets)
    expectClose([...found.shift, ...found.cov], [...shift, ...cov], tolerance)
  })

  it.each(CASES)('zgadza się z silnikiem: $name', ({ shared, targets, points }) => {
    const found = profilesAt(Float64Array.from(points.flatMap(({ point }) => point)), shared, targets, K, H_MM)
    expectClose(found, points.flatMap(({ profile }) => profile), 1e-8)
  })

  it('cel z jedną lotką wnosi przesunięcie, a rozrzut bierze ze wspólnego', () => {
    const one: Targets = { BULL: { n: 1, profile: { shift: [10, 0], cov: null } } }
    const [x, y, ...cov] = profilesAt(Float64Array.of(0, 0), { shift: [0, 0], cov: [9, 1, 4] }, one, 1, 30)
    expect([x, y]).toEqual([5, 0])
    expect(cov).toEqual([9, 1, 4])
  })

  it('podaje najmniejszy rozrzut w dowolnym kierunku', () => {
    // σx = σy = 2 i korelacja 0,9
    expect(smallestSd(Float64Array.of(0, 0, 4, 3.6, 4, 0, 0, 100, 0, 100))).toBeCloseTo(2 * Math.sqrt(0.1), 12)
  })

  it('odrzuca profil bez rozrzutu i złe k albo h', () => {
    const p = Float64Array.of(0, 0)
    expect(() => profilesAt(p, { shift: [0, 0], cov: null }, {})).toThrow('musi mieć rozrzut')
    expect(() => profilesAt(p, sharedProfile, {}, -1)).toThrow('k musi być nieujemne')
    expect(() => profilesAt(p, sharedProfile, {}, 100, 0)).toThrow('h dodatnie')
    expect(() => profilesAt(p, sharedProfile, {}, 0)).toThrow('k > 0 albo celów w pobliżu')
  })
})
