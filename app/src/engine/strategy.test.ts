import { describe, expect, it } from 'vitest'
import control from '../../../shared/control/strategy.json'
import { CASES, H_MM, K, MAX_SCORE, RADIUS_MM } from '../phoneCases'
import { namedAims, type Point, R_BOARD_EDGE } from './board'
import type { Profile } from './profile'
import { aimAt, bestStrategy, gridAims, solve } from './strategy'

const AIM_NAMES = Object.keys(control.aims)
const CONTROL_AIMS = Float64Array.from(Object.values(control.aims).flat())
const TOP = 170

const profile = (shift: number[], [sx, sy]: number[], corr = 0): Profile => ({
  shift: [shift[0], shift[1]],
  cov: [sx * sx, corr * sx * sy, sy * sy],
})

function aimName([x, y]: Point): string {
  const distances = AIM_NAMES.map((_, i) => Math.hypot(CONTROL_AIMS[2 * i] - x, CONTROL_AIMS[2 * i + 1] - y))
  const nearest = distances.indexOf(Math.min(...distances))
  expect(distances[nearest]).toBeLessThan(1e-9)
  return AIM_NAMES[nearest]
}

const relative = (found: number, expected: number) => Math.abs(found / expected - 1)

describe('strategia do 181', () => {
  it.each(control.cases)('zgadza się z wartościami kontrolnymi: $sd', ({ shift, sd, corr, values, decisions }) => {
    const solution = solve(CONTROL_AIMS, profile(shift, sd, corr), {})
    const known = values.filter(({ start }) => start <= TOP)
    expect(known.length).toBeGreaterThan(5)
    for (const { start, expected_visits, expected_darts } of known) {
      expect(relative(solution.visits[start], expected_visits)).toBeLessThan(control.relative_tolerance)
      expect(relative(solution.darts[start], expected_darts)).toBeLessThan(control.relative_tolerance)
    }
    const states = decisions.filter(({ visit_start }) => visit_start <= TOP)
    const found = states.map((state) => aimName(aimAt(solution, state.visit_start, state.remaining, state.darts)))
    expect(found).toEqual(states.map(({ aim }) => aim))
  })

  it.each(CASES)('na siatce 8 mm zgadza się z silnikiem: $name', ({ shared, targets, grid8 }) => {
    const solution = solve(gridAims(8), shared, targets, { k: K, h: H_MM })
    expect([MAX_SCORE, RADIUS_MM]).toEqual([solution.visits.length - 1, R_BOARD_EDGE])
    for (let i = 0; i < grid8.visits.length; i++) {
      expect(relative(solution.visits[i + 2], grid8.visits[i])).toBeLessThan(1e-6)
      expect(relative(solution.darts[i + 2], grid8.darts[i])).toBeLessThan(1e-6)
    }
  })

  it.each(CASES)('po zagęszczaniu mieści się w dopuszczalnej stracie: $name', (item) => {
    const { visits } = bestStrategy(item.shared, item.targets, { k: K, h: H_MM })
    for (let score = 2; score <= TOP; score++) {
      const reference = item.referenceVisits[score - 2]
      expect(visits[score] - reference).toBeLessThan(0.03)
      expect(visits[score] / reference - 1).toBeLessThan(0.01)
    }
  })

  it('przy 10 × 20 mm każdy stan sprawdza dość celów, żeby nie zostać przy gorszym', () => {
    // Gdy stan sprawdza tylko sąsiadów swojego celu, strata wynosi 1,28%.
    const { shared, targets, referenceVisits } = CASES.find(({ name }) => name === '10x20_drift')!
    const { visits } = bestStrategy(shared, targets, { k: K, h: H_MM })
    const losses = referenceVisits.slice(0, TOP - 1).map((reference, i) => visits[i + 2] / reference - 1)
    expect(Math.max(...losses)).toBeLessThan(0.003)
  })

  it('przy starcie powyżej 181 bierze cel ze stanu bez „bust”', () => {
    const solution = solve(CONTROL_AIMS, profile([0, 0], [9, 7]), {})
    expect(aimAt(solution, 220, 160, 2)).toEqual(aimAt(solution, 160, 160, 2))
    expect(aimAt(solution, 290, 170, 1)).toEqual(aimAt(solution, 170, 170, 1))
  })

  it('odrzuca stany, do których nie da się dojść', () => {
    const solution = solve(CONTROL_AIMS, profile([0, 0], [9, 7]), {})
    const states = [[100, 99, 3], [100, 101, 2], [180, 10, 2], [40, 1, 1], [40, 40, 0], [502, 170, 1], [240, 170, 2], [200, 200, 3]]
    for (const [start, remaining, darts] of states) {
      expect(() => aimAt(solution, start, remaining, darts)).toThrow('nie da się dojść')
    }
  })

  it('przy starcie powyżej 181 odrzuca różnice, których nie da się rzucić', () => {
    const solution = solve(CONTROL_AIMS, profile([0, 0], [9, 7]), {})
    // 59 jedną lotką oraz 119 i 118 dwiema.
    for (const [start, remaining, darts] of [[229, 170, 2], [289, 170, 1], [288, 170, 1]]) {
      expect(() => aimAt(solution, start, remaining, darts)).toThrow('nie da się dojść')
    }
    expect(aimAt(solution, 287, 170, 1)).toEqual(aimAt(solution, 170, 170, 1)) // 60 + 57
  })

  it('przy remisie wybiera punkt bliżej środka, niezależnie od kolejności celów', () => {
    // Przy rozrzucie 0,1 mm trzy punkty na D1 trafiają zawsze, a pudło nic nie kosztuje.
    const [x, y] = namedAims().D1.map((value) => value / 166)
    for (const radii of [[167, 164, 300, 166], [166, 300, 164, 167]]) {
      const aims = Float64Array.from(radii.flatMap((r) => [x * r, y * r]))
      const solution = solve(aims, profile([0, 0], [0.1, 0.1]), {}, { maxScore: 2 })
      expect(solution.visits[2]).toBeCloseTo(1, 8)
      expect(aimAt(solution, 2, 2, 3)[0]).toBeCloseTo(x * 164, 9)
    }
  })

  it('zgłasza cele, z których nie da się skończyć, i za mały rozrzut', () => {
    const single = Float64Array.of(...namedAims().S20)
    expect(() => solve(single, profile([0, 0], [0.1, 0.1]), {})).toThrow('z wyniku 2 nie da się skończyć')
    expect(() => solve(new Float64Array(0), profile([0, 0], [9, 7]), {})).toThrow('brak celów')
    expect(() => bestStrategy(profile([0, 0], [0.5, 9]), {})).toThrow('0,63 mm')
  })
})
