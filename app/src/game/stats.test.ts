import { describe, expect, it } from 'vitest'
import { exampleLeg } from './exampleLeg'
import { courseOf } from './legs'
import { followLeg, type Side } from './rules'
import { average, bestVisit, lastVisit, latestVisit } from './stats'

const after = (count?: number) => courseOf(exampleLeg(count))
/** Przebieg, w którym lotki drugiej strony to same pudła. */
const alone = (...visits: string[][]) => followLeg('player', aloneSegments(...visits))
const aloneSegments = (...visits: string[][]) =>
  visits.flatMap((visit, i) => (i < visits.length - 1 ? [...visit, '0', '0', '0'] : visit))
/** Poprzednie podejście w legu, w którym lotki drugiej strony to same pudła. */
const lastAlone = (side: Side, ...visits: string[][]) =>
  lastVisit(alone(...visits), aloneSegments(...visits).map((segment) => ({ segment })), side)

describe('średnia z 3 lotek', () => {
  it('to punkty zdobyte w legu na lotkę razy 3, także w środku podejścia', () => {
    // 13 lotek gracza i 501 − 369 punktów, jak we wzorze ekranu.
    expect(average(after(25), 'player')).toBeCloseTo((3 * 132) / 13, 10)
    expect(average(after(25), 'rival')).toBeCloseTo((3 * 218) / 12, 10)
    expect(average(after(), 'player')).toBeCloseTo(42.9, 1)
    expect(average(after(), 'rival')).toBeCloseTo(44.1, 1)
  })

  it('przed pierwszą lotką tej strony jej nie ma', () => {
    expect(average(after(0), 'player')).toBeNull()
    expect(average(after(2), 'rival')).toBeNull()
  })

  it('po „bust” punkty podejścia przepadają, a lotki się liczą', () => {
    const course = alone(['T20', 'T20', 'T20'], ['T20', 'T20', 'T20'], ['T20', 'T20', 'T20'])
    expect(course.scores.player).toBe(501 - 360)
    expect(average(course, 'player')).toBe((3 * 360) / 9)
  })
})

describe('podejścia', () => {
  it('najlepsze to największa suma, a „bust” to 0', () => {
    expect(bestVisit(after(), 'player')).toBe(57)
    expect(bestVisit(after(), 'rival')).toBe(117)
    expect(bestVisit(after(0), 'player')).toBeNull()
    expect(bestVisit(alone(['T20', 'T20', 'T20'], ['T20', 'T20', 'T20'], ['T20', 'T20', 'T20']), 'player')).toBe(180)
  })

  it.each<[number, Side, number | null, string]>([
    [0, 'player', null, ''],
    // Pierwsze podejście jeszcze trwa.
    [2, 'player', null, ''],
    [3, 'player', 45, 'S19 S7 S19'],
    [24, 'rival', 33, 'S7 S7 S19'],
    [25, 'rival', 33, 'S7 S7 S19'],
    [26, 'rival', 33, 'S7 S7 S19'],
    // Gracz skończył podejście i rzuca Duch, więc jego poprzednie jest dalej to samo.
    [27, 'rival', 33, 'S7 S7 S19'],
    [58, 'player', 47, 'T3 S19 S19'],
    [66, 'rival', 0, '0 0 0'],
    // Trzecia lotka podejścia zamyka je od razu.
    [66, 'player', 57, 'S19 S19 S19'],
  ])('poprzednie po %i lotkach, strona %s: %s, %s', (count, side, points, segments) => {
    const last = lastVisit(after(count), exampleLeg(count).darts, side)
    expect(last).toEqual(points === null ? null : { points, segments: segments.split(' ') })
  })

  it('po „bust” zamiast punktów jest „bust” i tylko rzucone lotki', () => {
    const visit = ['T20', 'T20', 'T20']
    expect(lastAlone('player', visit, visit, visit)).toEqual({ points: 'bust', segments: visit })
    expect(lastAlone('rival', visit, visit, visit)).toEqual({ points: 0, segments: ['0', '0', '0'] })
    // Zostaje 60.
    const before = [visit, visit, ['T20', 'S20', 'S1']]
    expect(lastAlone('player', ...before, ['T19', 'T20'])).toEqual({ points: 'bust', segments: ['T19', 'T20'] })
    expect(lastAlone('player', ...before, ['S20', 'S20', 'S19'], ['T20'])).toEqual({ points: 'bust', segments: ['T20'] })
  })

  it.each<[number, number, string]>([
    [1, 19, 'S19'],
    [25, 3, 'S3'],
    [26, 22, 'S3 S19'],
    [27, 43, 'S3 S19 T7'],
    [58, 19, 'S19'],
    [59, 20, 'S19 S1'],
    [60, 39, 'S19 S1 S19'],
    // Ostatnia lotka kończy lega na D20.
    [68, 56, 'S16 D20'],
  ])('z ostatnią lotką po %i lotkach: %i, %s', (count, points, segments) => {
    expect(latestVisit(after(count), exampleLeg(count).darts)).toEqual({ points, segments: segments.split(' ') })
  })

  it('przed pierwszą lotką lega nie ma podejścia, a „bust” zastępuje sumę', () => {
    expect(latestVisit(after(0), [])).toBeNull()
    const segments = ['T20', 'T20', 'T20', '0', '0', '0', 'T20', 'T20', 'T20', '0', '0', '0', 'T20', 'S20', 'T20']
    expect(latestVisit(followLeg('player', segments), segments.map((segment) => ({ segment })))).toEqual({
      points: 'bust', segments: ['T20', 'S20', 'T20'],
    })
  })
})
