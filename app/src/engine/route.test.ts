import { describe, expect, it } from 'vitest'
import { CONTROL, GRID, gridPlayer, PLAYERS, type RouteCase, simplePlayer } from '../legCases'
import { segmentAt, SEGMENTS } from './board'
import type { State } from './legChance'
import { fieldAims, findRoute, type Route } from './route'

const onGrid = Object.fromEntries(Object.keys(PLAYERS).map((name) => [name, gridPlayer(name)]))
const { author } = onGrid
const names = ({ route }: Route) => route.map(({ name }) => name)
const planB = ({ planB }: Route) => planB.map(({ points, next }) => [points, next.name])

describe('droga i plan B', () => {
  it.each(CONTROL.routes)('wartości kontrolne: $remaining, lotki $darts', ({ player, remaining, darts, route, leaves, plan_b }) => {
    // Prosta zasada nie patrzy na początek podejścia, więc bierzemy dowolny osiągalny.
    const state = [remaining + 20 * (3 - darts), remaining, darts] as unknown as State
    const found = findRoute(simplePlayer(CONTROL.players[player]), state)
    expect(names(found)).toEqual(route)
    expect(found).toMatchObject({ leaves, endsInBust: false })
    expect(planB(found)).toEqual(plan_b)
  })

  it.each(GRID.pairs.slice(1))('na siatce 8 mm zgadza się z silnikiem: $players', ({ players: [name], states }) => {
    for (const { state, route, points, leaves, ends_in_bust, plan_b } of states) {
      const found = findRoute(onGrid[name], state as State)
      expect([state, names(found), planB(found)]).toEqual([state, route, plan_b])
      expect(found).toMatchObject({ leaves, endsInBust: ends_in_bust })
      expect(found.route.map(({ point }) => point)).toEqual(points)
    }
  })

  it('przy remisie plan B zaczyna się od wyniku za więcej punktów', () => {
    // Przy równym rozrzucie w T20 pola 1 i 5 są tak samo prawdopodobne.
    const found = findRoute(simplePlayer(CONTROL.players['20x20']), [170, 170, 3])
    expect(found.planB.map(({ points }) => points)).toEqual([20, 5])
  })

  it('powyżej 170 jest tylko następny cel', () => {
    for (const state of [[501, 501, 3], [171, 171, 3], [181, 171, 2]] as unknown as State[]) {
      const found = findRoute(author, state)
      expect(names(found)).toEqual(['T19'])
      expect(found).toMatchObject({ leaves: null, endsInBust: false, planB: [] })
    }
  })

  it('odrzuca stan, do którego nie da się dojść', () => {
    expect(() => findRoute(author, [501, 40, 1])).toThrow('nie da się dojść')
  })
})

describe('wybrany cel', () => {
  it.each(GRID.aims)('szanse i drogi zgadzają się z silnikiem: $players, $state', ({ players: [name, rival], state, rival_score, own, fields, routes }) => {
    const player = onGrid[name]
    const found = fieldAims(player, state as State, onGrid[rival], rival_score)
    expect(Math.abs(found.own - own[0])).toBeLessThan(1e-6)
    expect(found.fields.map((one) => one.name).sort()).toEqual(Object.keys(fields).sort())
    for (const { name: field, chance } of found.fields) {
      expect(Math.abs(chance - fields[field][0]), field).toBeLessThan(1e-6)
    }
    for (const [field, expected] of Object.entries<RouteCase>(routes)) {
      const way = findRoute(player, state as State, found.fields.find((one) => one.name === field))
      expect([field, names(way), planB(way)]).toEqual([field, expected.route, expected.plan_b])
      expect(way).toMatchObject({ leaves: expected.leaves, endsInBust: expected.ends_in_bust })
      way.route.forEach(({ point: [x, y] }, i) => {
        expect(Math.hypot(x - expected.points[i][0], y - expected.points[i][1])).toBeLessThan(1e-9)
      })
    }
  })

  it('każde pole jest raz, od największej szansy, a środek to DB tylko przy 50', () => {
    const at = (score: number) => fieldAims(author, [score, score, 3], author, 40).fields
    for (const [score, middle, other] of [[50, 'DB', 'SB'], [75, 'SB', 'DB']] as const) {
      const fields = at(score)
      expect(fields.map(({ name }) => name).sort()).toEqual(SEGMENTS.filter((name) => name !== other && name !== '0').sort())
      expect(fields.find(({ name }) => name === middle)!.point).toEqual([0, 0])
      const chances = fields.map(({ chance }) => chance)
      expect(chances).toEqual([...chances].sort((a, b) => b - a))
    }
  })
})

describe('autor', () => {
  it.each([
    [93, 'S1'],
    [113, 'T1'],
  ])('od %i, zostało 3 i jedna lotka: punkt w %s, nazwa S1', (start, field) => {
    const found = findRoute(author, [start, 3, 1])
    expect(segmentAt(...found.route[0].point)).toBe(field)
    expect(names(found)).toEqual(['S1'])
    expect(found).toMatchObject({ leaves: 2, endsInBust: false })
  })

  it('od 4, zostało 2 i jedna lotka: D1', () => {
    const found = findRoute(author, [4, 2, 1])
    expect(names(found)).toEqual(['D1'])
    expect(found).toMatchObject({ leaves: 0, endsInBust: false })
  })

  it('od 16, zostało 3 i jedna lotka: celowy „bust” w S8 wraca do 16', () => {
    const found = findRoute(author, [16, 3, 1])
    expect(names(found)).toEqual(['S8'])
    expect(found).toMatchObject({ leaves: 16, endsInBust: true, planB: [] })
  })

  it('od 48 zwykła droga kończy lega', () => {
    const found = findRoute(author, [48, 48, 3])
    expect(names(found)).toEqual(['S16', 'D16'])
    expect(found).toMatchObject({ leaves: 0, endsInBust: false })
    expect(planB(found)).toEqual([[8, 'D20'], [0, 'S16']])
  })
})
