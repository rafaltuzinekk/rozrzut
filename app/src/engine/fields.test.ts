import { describe, expect, it } from 'vitest'
import control from '../../../shared/control/profile.json'
import { CASES } from '../phoneCases'
import { SEGMENTS, targetCenter } from './board'
import { segmentProbabilities } from './fields'

const COUNT = SEGMENTS.length

function maxDifference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  expect(a.length).toBe(b.length)
  let worst = 0
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]))
  return worst
}

const covariance = ([sx, sy]: number[], corr: number) => [sx * sx, corr * sx * sy, sy * sy]

describe('prawdopodobieństwa pól', () => {
  it.each(control.field_probabilities.cases)('zgadzają się z kontrolą: $target, $sd', (item) => {
    const profile = Float64Array.of(...item.shift, ...covariance(item.sd, item.corr))
    const found = segmentProbabilities(Float64Array.of(...targetCenter(item.target)), profile)
    const listed = item.probabilities as unknown as Record<string, number>
    const expected = SEGMENTS.map((name) => listed[name] ?? 0)
    expect(maxDifference(found, expected)).toBeLessThan(control.field_probabilities.tolerance)
  })

  it.each(CASES)('różnią się od silnika najwyżej o 1e-9: $name', ({ points }) => {
    const aims = Float64Array.from(points.flatMap(({ point }) => point))
    const found = segmentProbabilities(aims, Float64Array.from(points.flatMap(({ profile }) => profile)))
    expect(maxDifference(found, points.flatMap(({ probabilities }) => probabilities))).toBeLessThan(1e-9)
  })

  it('mają błąd całkowania najwyżej 1e-9 także dla skrajnych rozrzutów', () => {
    const shapes = [[0.7, 0.7, 0], [2, 2, 0.9], [3, 3, 0], [5, 12, -0.5], [9, 7, 0.3], [14, 14, 0], [20, 30, 0.6]]
    shapes.push([40, 50, 0], [60, 25, -0.9], [100, 80, 0.2], [200, 200, 0])
    const aims: number[] = []
    const profiles: number[] = []
    for (const [sx, sy, corr] of shapes) {
      for (const point of [[0, 0], [6.35, 0], [40, -15], [0, 103], [-134.3, -97.6], [166, 3], [-160, 159]]) {
        aims.push(...point)
        profiles.push(-6, 4, ...covariance([sx, sy], corr))
      }
    }
    const [a, p] = [Float64Array.from(aims), Float64Array.from(profiles)]
    const found = segmentProbabilities(a, p)
    expect(maxDifference(found, segmentProbabilities(a, p, { nodes: 24, cutoff: 8.5 }))).toBeLessThan(1e-9)
    for (let row = 0; row < found.length; row += COUNT) {
      const values = found.slice(row, row + COUNT)
      expect(Math.min(...values)).toBeGreaterThanOrEqual(0)
      expect(Math.abs(values.reduce((sum, p) => sum + p, 0) - 1)).toBeLessThan(1e-9)
    }
  })

  it('odrzuca rozrzut poniżej 0,1 mm i brak liczby', () => {
    const at = (...profile: number[]) => () => segmentProbabilities(Float64Array.of(0, 0), Float64Array.from(profile))
    expect(at(0, 0, 100, 0, 0.0025)).toThrow('rozrzut')
    expect(at(0, 0, NaN, 0, 100)).toThrow('rozrzut')
  })
})
