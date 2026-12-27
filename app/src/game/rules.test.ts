import { describe, expect, it } from 'vitest'
import visits from '../../../shared/control/visits.json'
import { dartResult, followLeg, lastPlayerDart, type Side } from './rules'

/** Podejście za 60 punktów. */
const SIXTY = ['S20', 'S20', 'S20']
const course = (segments: readonly string[], starts: Side = 'player') => {
  const { side, visit, darts, scores, remaining, winner } = followLeg(starts, segments)
  return { side, visit, darts, scores, remaining, winner }
}

describe('jedno podejście', () => {
  it.each(visits)('$start: $darts, $note', ({ start, darts, after }) => {
    let remaining = start
    for (const [i, segment] of darts.entries()) {
      const { after: left, bust } = dartResult(start, remaining, segment)
      remaining = left
      // Przypadki kończą się na „bust” albo wygranej, więc wcześniej nie może ich być.
      if (bust || !left) expect(i).toBe(darts.length - 1)
    }
    expect(remaining).toBe(after)
  })
})

describe('przebieg lega', () => {
  it('na początku obaj mają 501, a rzuca ten, kto zaczyna', () => {
    for (const starts of ['player', 'rival'] as const) {
      expect(course([], starts)).toEqual({
        side: starts, visit: 1, darts: 3, scores: { player: 501, rival: 501 }, remaining: 501, winner: null,
      })
    }
  })

  it('w środku podejścia zostaje wynik z jego początku, a po trzeciej lotce rzuca druga strona', () => {
    expect(course(['T20', 'S5'])).toEqual({
      side: 'player', visit: 1, darts: 1, scores: { player: 501, rival: 501 }, remaining: 436, winner: null,
    })
    expect(course(['T20', 'S5', '0'])).toEqual({
      side: 'rival', visit: 1, darts: 3, scores: { player: 436, rival: 501 }, remaining: 501, winner: null,
    })
    expect(course([...SIXTY, ...SIXTY], 'rival')).toMatchObject({ side: 'rival', visit: 2, scores: { player: 441, rival: 441 } })
  })

  // Gracz schodzi do 21, rywal zostaje przy 501.
  const toTwentyOne = [
    ...['T20', 'T20', 'T20', '0', '0', '0'],
    ...['T20', 'T20', 'T20', '0', '0', '0'],
    ...['T20', 'S20', 'S20', '0', '0', '0'],
    ...['S20', '0', '0', '0', '0', '0'],
  ]

  it('„bust” kończy podejście, a wynik wraca do stanu z jego początku', () => {
    const { steps } = followLeg('player', [...toTwentyOne, 'S1', 'S20'])
    expect(steps.slice(-2)).toEqual([
      { side: 'player', visit: 5, dart: 1, before: 21, after: 20, bust: false },
      { side: 'player', visit: 5, dart: 2, before: 20, after: 21, bust: true },
    ])
    expect(course([...toTwentyOne, 'S1', 'S20'])).toMatchObject({ side: 'rival', visit: 5, darts: 3, scores: { player: 21 } })
  })

  it('podwójna do zera kończy lega, a każda następna lotka to błąd', () => {
    const won = [...toTwentyOne, 'S1', 'D10']
    expect(course(won)).toMatchObject({ winner: 'player', scores: { player: 0, rival: 501 }, remaining: 0 })
    expect(() => followLeg('player', [...won, 'S20'])).toThrow('po wygranej')
  })

  it('wygrać może też rywal', () => {
    // Te same lotki, gdy zaczyna rywal: to on schodzi do zera.
    expect(course([...toTwentyOne, 'S1', 'D10'], 'rival')).toMatchObject({ winner: 'rival', scores: { player: 501, rival: 0 } })
  })
})

describe('miejsce cofnięcia', () => {
  const at = (starts: Side, count: number) => lastPlayerDart(followLeg(starts, Array<string>(count).fill('S1')))

  it('to ostatnia lotka gracza, także pod lotkami rywala', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((count) => at('player', count))).toEqual([0, 1, 2, 2, 2, 2, 6])
  })

  it('nie ma go, dopóki gracz nie rzucił', () => {
    expect([0, 1, 3, 4, 7].map((count) => at('rival', count))).toEqual([null, null, null, 3, 5])
  })
})
