import { describe, expect, it } from 'vitest'
import { exampleLeg } from './exampleLeg'
import { courseOf } from './legs'
import { followLeg, type Side } from './rules'
import { average, bestVisit, lastVisit } from './stats'

const after = (count?: number) => courseOf(exampleLeg(count))
/** Przebieg, w którym lotki drugiej strony to same pudła. */
const alone = (...visits: string[][]) =>
  followLeg('player', visits.flatMap((visit, i) => (i < visits.length - 1 ? [...visit, '0', '0', '0'] : visit)))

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

  it.each<[number, Side, number | null]>([
    [0, 'player', null],
    // Pierwsze podejście jeszcze trwa.
    [2, 'player', null],
    [3, 'player', 45],
    [25, 'rival', 33],
    [58, 'player', 47],
    [66, 'rival', 0],
    // Trzecia lotka podejścia zamyka je od razu.
    [66, 'player', 57],
  ])('poprzednie po %i lotkach, strona %s: %s', (count, side, points) => {
    expect(lastVisit(after(count), side)).toBe(points)
  })

  it('po „bust” zamiast punktów jest „bust”', () => {
    const course = alone(['T20', 'T20', 'T20'], ['T20', 'T20', 'T20'], ['T20', 'T20', 'T20'])
    expect(lastVisit(course, 'player')).toBe('bust')
    expect(lastVisit(course, 'rival')).toBe(0)
  })
})
