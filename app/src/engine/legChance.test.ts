import { describe, expect, it } from 'vitest'
import { ABOVE, CONTROL, GRID, gridPlayer, PLAYERS, REFERENCE, simplePlayer } from '../legCases'
import { CASES } from '../phoneCases'
import { isBust } from './aimMap'
import { namedAims, SEGMENTS, segmentScore } from './board'
import { segmentProbabilities } from './fields'
import { aimChances, finishChance, legChance, legPlayer, type LegPlayer, type State, strategyAims, visitChances } from './legChance'
import { profilesAt } from './profile'
import { bestStrategy } from './strategy'

// Sumy urywamy przy 1e-6, a w porównaniu są dwie takie sumy.
const CUT = 2e-6

const simple = Object.fromEntries(Object.entries(CONTROL.players).map(([name, shared]) => [name, simplePlayer(shared)]))
const onGrid = Object.fromEntries(Object.keys(PLAYERS).map((name) => [name, gridPlayer(name)]))
const close = (found: number, expected: number, tolerance: number) =>
  expect(Math.abs(found - expected), `${found} zamiast ${expected}`).toBeLessThan(tolerance)

describe('wartości kontrolne, prosta zasada', () => {
  it.each(CONTROL.visits)('rozkład podejść: $player od $start', ({ player, start, first, p }) => {
    const chances = visitChances(simple[player], start)
    p.forEach((expected, i) => close(chances[first - 1 + i], expected, CONTROL.tolerance))
  })

  it.each(CONTROL.chances)('szansa: $player $score, $rival $rival_score', ({ player, score, rival, rival_score, starts, waits }) => {
    close(legChance(simple[player], [score, score, 3], simple[rival], rival_score), starts, CONTROL.tolerance)
    close(1 - legChance(simple[rival], [rival_score, rival_score, 3], simple[player], score), waits, CONTROL.tolerance)
  })

  it.each(CONTROL.inVisit)('w podejściu: $player od $visit_start, zostało $remaining, lotki $darts', (one) => {
    const state: State = [one.visit_start, one.remaining, one.darts as 1 | 2 | 3]
    close(legChance(simple[one.player], state, simple[one.rival], one.rival_score), one.chance, CONTROL.tolerance)
    close(finishChance(simple[one.player], state), one.finish, CONTROL.tolerance)
  })
})

describe('zgodność z silnikiem na siatce 8 mm', () => {
  it.each(Object.keys(GRID.visits))('rozkład podejść: %s', (name) => {
    for (const [score, expected] of Object.entries(GRID.visits[name])) {
      const chances = visitChances(onGrid[name], Number(score))
      expect(chances).toHaveLength(expected.length)
      expected.forEach((p, i) => close(chances[i], p, 1e-6))
    }
  })

  it.each(GRID.pairs)('szanse i zejścia: $players', ({ players: [name, rival], states }) => {
    for (const { state, rival_score, chance, finish } of states) {
      close(legChance(onGrid[name], state as State, onGrid[rival], rival_score), chance, 1e-6)
      close(finishChance(onGrid[name], state as State), finish, 1e-6)
    }
  })
})

describe('wybrany cel', () => {
  const places = Object.keys(namedAims())

  it.each(CONTROL.aims)('wartości kontrolne: $player od $visit_start, zostało $remaining, lotki $darts, $aim', (one) => {
    const state: State = [one.visit_start, one.remaining, one.darts as 1 | 2 | 3]
    const { centers } = aimChances(simple[one.player], state, simple[one.rival], one.rival_score)
    close(centers[places.indexOf(one.aim)], one.chance, CONTROL.tolerance)
  })

  it('w celu strategii to szansa na lega', () => {
    for (const { players: [name, rival], states } of GRID.pairs) {
      for (const { state, rival_score } of states) {
        const { own } = aimChances(onGrid[name], state as State, onGrid[rival], rival_score)
        close(own, legChance(onGrid[name], state as State, onGrid[rival], rival_score), CUT)
      }
    }
  })

  it('odrzuca niemożliwy stan i wynik rywala', () => {
    expect(() => aimChances(onGrid.author, [501, 40, 1], onGrid.author, 40)).toThrow('nie da się dojść')
    expect(() => aimChances(onGrid.author, [40, 40, 3], onGrid.author, 1)).toThrow('od 2 do 501')
  })
})

describe('zależności', () => {
  const pairs: [string, LegPlayer, LegPlayer][] = [
    ['prosta zasada', simple['9x7'], simple['20x20']],
    ['najlepsza strategia', onGrid.author, onGrid['9x7_drift']],
  ]
  const states: State[] = [[501, 501, 3], [501, 441, 2], [181, 181, 3], [181, 121, 2], [181, 61, 1], [60, 3, 1], [48, 48, 3], [48, 32, 2], [32, 16, 1], [2, 2, 3]]

  it.each(pairs)('szansa przed lotką to średnia z szans po niej: %s', (_, player, rival) => {
    for (const state of states) {
      const [start, remaining, darts] = state
      const row = player.aims.rowOf(...state)
      const at = player.aims.points.slice(2 * row, 2 * row + 2)
      const probabilities = segmentProbabilities(at, profilesAt(at, player.shared, player.targets))
      for (const rivalScore of [501, 40, 2]) {
        let mean = 0
        let finish = 0
        SEGMENTS.forEach((segment, i) => {
          const p = probabilities[i]
          const left = remaining - segmentScore(segment)
          const bust = isBust(segment, remaining)
          if (!bust && left === 0) {
            mean += p
            finish += p
          } else if (bust || darts === 1) {
            mean += p * (1 - legChance(rival, [rivalScore, rivalScore, 3], player, bust ? start : left))
          } else {
            const after: State = [start, left, (darts - 1) as 1 | 2]
            mean += p * legChance(player, after, rival, rivalScore)
            finish += p * finishChance(player, after)
          }
        })
        close(legChance(player, state, rival, rivalScore), mean, CUT)
        close(finishChance(player, state), finish, 1e-9)
      }
    }
  })

  it.each(CASES)('średnia z rozkładu to liczba podejść strategii dla 2–170: $name', ({ shared, targets }) => {
    const solution = bestStrategy(shared, targets)
    const player = legPlayer(shared, targets, strategyAims(solution, [0, 103], shared, targets))
    for (let score = 2; score <= 170; score++) {
      const chances = visitChances(player, score)
      const mean = chances.reduce((sum, p, i) => sum + p * (i + 1), 0)
      // Urwana reszta to legi dłuższe niż rozkład. Najwyżej 1e-6, ale razy kilkadziesiąt podejść.
      const rest = 1 - chances.reduce((sum, p) => sum + p, 0)
      expect(rest).toBeLessThan(1e-6)
      close((mean + rest * chances.length) / solution.visits[score], 1, 1e-5)
    }
  })

  it('po 1000 podejść urywa rozkład, a reszta przypada temu, kto nie zaczyna', () => {
    const player = simplePlayer({ shift: [0, 0], cov: [9e4, 0, 9e4] })
    const chances = visitChances(player, 501)
    expect(chances).toHaveLength(1000)
    const rest = 1 - chances.reduce((a, b) => a + b)
    expect(rest).toBeGreaterThan(0.1)
    expect(legChance(player, [501, 501, 3], player, 501)).toBeLessThan(0.5)
  })

  it('odrzuca stan, do którego nie da się dojść, i wynik spoza zakresu', () => {
    const { author } = onGrid
    const wrong = [[501, 502, 3], [501, 1, 1], [40, 60, 2], [501, 40, 1], [501, 501, 0], [40, 40, 2.5], [502, 502, 3]]
    for (const state of wrong as unknown as State[]) {
      expect(() => legChance(author, state, author, 40)).toThrow('nie da się dojść')
      expect(() => finishChance(author, state)).toThrow('nie da się dojść')
    }
    for (const score of [1, 502, NaN]) expect(() => legChance(author, [40, 40, 3], author, score)).toThrow('od 2 do 501')
  })
})

it('strategia telefonu różni się od siatki silnika do 1 mm najwyżej o 0,002', () => {
  const { shared, targets } = PLAYERS.author
  const solution = bestStrategy(shared, targets)
  const player = legPlayer(shared, targets, strategyAims(solution, ABOVE.author, shared, targets))
  for (const { score, rival_score, chance, finish } of REFERENCE) {
    close(legChance(player, [score, score, 3], player, rival_score), chance, 0.002)
    close(finishChance(player, [score, score, 3]), finish, 0.002)
  }
})
