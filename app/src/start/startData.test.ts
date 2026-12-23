import { describe, expect, it } from 'vitest'
import scoring from '../../../shared/control/scoring.json'
import { type Point, SEGMENTS, segmentAt, segmentScore, targetCenter } from '../engine/board'
import { segmentProbabilities } from '../engine/fields'
import { type Profile, profilesAt, type Targets } from '../engine/profile'
import { CASES } from '../phoneCases'
import { EXAMPLE, MAX_SD, MIN_SD, rowFor } from './startData'

const SCORES = SEGMENTS.map(segmentScore)

/** Oczekiwane punkty z trzech lotek w punkcie, policzone w TypeScripcie. */
function threeDarts(aim: Point, shared: Profile, targets: Targets = {}): number {
  const points = Float64Array.of(...aim)
  const probabilities = segmentProbabilities(points, profilesAt(points, shared, targets))
  return 3 * SCORES.reduce((sum, score, i) => sum + score * probabilities[i], 0)
}

describe('suwak celności', () => {
  it.each(scoring.cases)('przy $sigma_mm mm zgadza się z wartościami kontrolnymi', ({ sigma_mm, t20, best }) => {
    const row = rowFor(sigma_mm)
    expect(Math.abs(row.t20 - t20)).toBeLessThanOrEqual(scoring.tolerance)
    expect(Math.abs(row.best - best)).toBeLessThanOrEqual(scoring.tolerance)
  })

  it('w każdym położeniu zgadza się z obliczeniem w TypeScripcie', () => {
    for (let sd = MIN_SD; sd <= MAX_SD; sd++) {
      const row = rowFor(sd)
      const profile: Profile = { shift: [0, 0], cov: [sd * sd, 0, sd * sd] }
      expect(row.sd).toBe(sd)
      expect(Math.abs(row.best - threeDarts(row.aim, profile))).toBeLessThan(0.001)
      expect(Math.abs(row.t20 - threeDarts(targetCenter('T20'), profile))).toBeLessThan(0.001)
    }
  })

  it('między 16 a 17 mm przeskakuje z T20 do T19', () => {
    expect([16, 17].map((sd) => segmentAt(...rowFor(sd).aim))).toEqual(['T20', 'T19'])
  })
})

it('przykład to profil autora z tych samych rzutów co przypadki dla telefonu', () => {
  const author = CASES.find(({ name }) => name === 'author')!
  const { shift, cov } = author.shared
  expect(Math.hypot(EXAMPLE.shift[0] - shift[0], EXAMPLE.shift[1] - shift[1])).toBeLessThan(0.001)
  EXAMPLE.cov.forEach((value, i) => expect(Math.abs(value - cov![i])).toBeLessThan(0.001))
  expect(Math.abs(EXAMPLE.best - threeDarts(EXAMPLE.aim, author.shared, author.targets))).toBeLessThan(0.001)
  expect(Math.abs(EXAMPLE.t20 - threeDarts(targetCenter('T20'), author.shared, author.targets))).toBeLessThan(0.001)
})
