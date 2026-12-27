import { describe, expect, it } from 'vitest'
import scoring from '../../../shared/control/scoring.json'
import { CASES, H_MM, K } from '../phoneCases'
import { AUTHOR, MAP_POINTS, MAPS } from '../profileCases'
import { adviceFor, aimName, nameAim, prepareMap, valueAt } from './aimMap'
import { MAP_RADIUS_MM, MAP_SIZE, placeName } from './mapGrid'
import { namedAims, type Point, segmentAt, SEGMENTS, targetCenter } from './board'
import { segmentProbabilities } from './fields'
import { type Profile, profilesAt, type Targets } from './profile'
import {
  aimAt,
  bestStrategy,
  dartExpectation,
  firstDart,
  gridAims,
  groupedProbabilities,
  simpleAim,
  solve,
} from './strategy'

const round = (sd: number): Profile => ({ shift: [0, 0], cov: [sd * sd, 0, sd * sd] })
const at = (map: ArrayLike<number>, x: number, y: number) => map[(x + MAP_RADIUS_MM) * MAP_SIZE + y + MAP_RADIUS_MM]
/** Punkty całkowite rozrzucone po mapie. */
const SAMPLE: Point[] = MAP_POINTS.map(([x, y]): Point => [Math.trunc(x), Math.trunc(y)])

const models = new Map(
  CASES.map(({ name, shared, targets }) => [
    name,
    prepareMap(shared, targets, bestStrategy(shared, targets, { k: K, h: H_MM })),
  ]),
)

describe('mapa punktów, od 171 do 501', () => {
  it.each(scoring.cases)('zgadza się z wartościami kontrolnymi: $sigma_mm mm', ({ sigma_mm, t20, best }) => {
    const shared = round(sigma_mm)
    const model = prepareMap(shared, {}, solve(gridAims(20), shared, {}, { maxScore: 2 }))
    expect(Math.abs(valueAt(model, 501, targetCenter('T20')) - t20)).toBeLessThan(scoring.tolerance)
    expect(Math.abs(adviceFor(model, 501).best.value - best)).toBeLessThan(scoring.tolerance)
  })

  it.each(CASES)('zgadza się z silnikiem: $name', ({ name }) => {
    const model = models.get(name)!
    const { best, expected } = MAPS[name]
    MAP_POINTS.forEach(([x, y], i) => {
      expect(Math.abs(valueAt(model, 501, [x, y]) / 3 - expected[i])).toBeLessThan(1e-6)
    })
    const advice = adviceFor(model, 501)
    expect(advice.best.point).toEqual(best.point)
    expect(Math.abs(advice.best.value / 3 - best.expected)).toBeLessThan(1e-6)
    // Limit ze SPEC to 0,05 punktu na lotkę.
    for (const [x, y] of SAMPLE) {
      expect(Math.abs(at(advice.map, x, y) - valueAt(model, 501, [x, y])) / 3).toBeLessThan(0.05)
    }
  })

  it('jest jedna dla wszystkich wyników i sięga 190 mm', () => {
    const model = models.get('author')!
    const [high, low] = [adviceFor(model, 501), adviceFor(model, 171)]
    expect(low.map).toEqual(high.map)
    expect(low.best).toEqual(high.best)
    expect([low.kind, high.kind]).toEqual(['points', 'points'])
    expect(at(high.map, 0, 190)).toBeGreaterThan(0)
    expect(at(high.map, 135, 135)).toBeNaN()
    expect(high.map).toHaveLength(MAP_SIZE * MAP_SIZE)
  })
})

describe('mapa podejść, od 2 do 170', () => {
  it.each(CASES)('na siatce 8 mm zgadza się z silnikiem: $name', ({ name, shared, targets }) => {
    const solution = solve(gridAims(8), shared, targets, { k: K, h: H_MM })
    const grouped = groupedProbabilities(Float64Array.from(MAP_POINTS.flat()), shared, targets)
    for (const [score, expected] of Object.entries(MAPS[name].visits)) {
      const found = dartExpectation(grouped, firstDart(solution, Number(score)))
      expected.forEach((value, i) => expect(Math.abs((1 + found[i]) / value - 1)).toBeLessThan(1e-6))
    }
  })

  it.each(CASES)('ma błąd do 0,005 podejścia: $name', ({ name }) => {
    const model = models.get(name)!
    for (const score of [2, 3, 32, 40, 50, 81, 121, 170]) {
      const { map } = adviceFor(model, score)
      for (const [x, y] of SAMPLE) {
        expect(Math.abs(at(map, x, y) - valueAt(model, score, [x, y]))).toBeLessThan(0.005)
      }
    }
  })

  it('cel dalej niż 190 mm zostaje, z wartością strategii', () => {
    const model = models.get('40x50')!
    const { best } = adviceFor(model, 2)
    expect(Math.hypot(...best.point)).toBeGreaterThan(MAP_RADIUS_MM)
    expect(best).toMatchObject({ name: 'D1', value: model.solution.visits[2] })
  })

  it('liczy węzły co 1 mm przy bardzo małym rozrzucie, bez splajnu', () => {
    const shared = round(2.5)
    const model = prepareMap(shared, {}, solve(gridAims(20), shared, {}, { maxScore: 40 }))
    expect(model.step).toBe(1)
    const { map } = adviceFor(model, 40)
    for (const [x, y] of SAMPLE.slice(0, 20)) {
      expect(Math.abs(at(map, x, y) - valueAt(model, 40, [x, y]))).toBeLessThan(1e-5)
    }
  })

  it('podaje wartość w środku pola z prostej zasady', () => {
    const model = models.get('author')!
    for (const [score, name] of [[501, 'T20'], [61, 'T20'], [57, 'S17'], [40, 'D20'], [39, 'S7'], [17, 'S1'], [3, 'S1'], [2, 'D1']] as const) {
      const { simple } = adviceFor(model, score)
      expect(simple.name).toBe(name)
      expect(simple.point).toEqual(simpleAim(score))
      expect(simple.value).toBe(valueAt(model, score, simpleAim(score)))
    }
  })

  it('odrzuca wynik i punkt spoza zakresu', () => {
    const model = models.get('author')!
    for (const score of [1, 0, 502, 40.5, NaN]) expect(() => adviceFor(model, score)).toThrow('od 2 do 501')
    expect(() => valueAt(model, 40, [200, 200])).toThrow('poza tarczą')
    expect(() => valueAt(model, 40, [NaN, 0])).toThrow('poza tarczą')
  })
})

describe('nazwa celu', () => {
  const targets: Targets = {}
  const name = (point: Point, score: number, sd = 10) => aimName(point, score, round(sd), targets)

  it('to pole, w którym leży punkt', () => {
    expect(name([0, 103], 180)).toBe('T20')
    expect(name(namedAims().S16, 48)).toBe('S16')
    expect(name(namedAims().s5, 45)).toBe('S5')
  })

  it('za drutem i od 150 mm przy kończącej podwójnej to podwójna', () => {
    expect(name([0, 180], 100)).toBe('D20')
    expect(name([0, 155], 40)).toBe('D20')
    expect(name([0, 155], 60)).toBe('S20')
    expect(name([0, 149], 40)).toBe('S20')
  })

  it('w środku tarczy to DB tylko przy 50', () => {
    expect(name([3, 2], 50)).toBe('DB')
    expect(name([12, 2], 50)).toBe('DB')
    expect(name([0, 0], 170)).toBe('SB')
  })

  it('gdy pole daje „bust”, bierze najbardziej prawdopodobne, które go nie daje', () => {
    // Przy 4 potrójna 1 zostawia 1, a przy 5 zostawia 2.
    const [x, y] = targetCenter('T1')
    expect(segmentAt(x, y)).toBe('T1')
    expect(name([x, y], 4)).toBe('S1')
    expect(name([x, y], 5)).toBe('T1')
  })

  it('„0” nie jest nazwą, nawet gdy pudło jest najbardziej prawdopodobnym polem bez „bust”', () => {
    // Przy 2 „bust” daje wszystko poza D1 i pudłem.
    expect(name([0, 160], 2, 25)).toBe('D1')
  })

  it('przy remisie bierze pole za więcej punktów', () => {
    // Przy 21 pojedyncza i potrójna 20 dają „bust”, a S1 i S5 leżą symetrycznie.
    expect(name([0, 103], 21, 15)).toBe('S5')
  })

  it('celowy „bust” zachowuje nazwę prawdziwego pola', () => {
    const { S8 } = namedAims()
    expect(nameAim(S8, 3, round(10), targets)).toEqual({ name: 'S8', bust: true })
    // Przy większym rozrzucie „bust” ma mniej niż 90%, więc to nie jest celowy „bust”.
    expect(nameAim(S8, 3, round(60), targets)).toEqual({ name: 'S1', bust: false })
    expect(nameAim(S8, 40, round(10), targets)).toEqual({ name: 'S8', bust: false })
  })

  it.each([
    [24, 0.9, 0.93, 'S8', true],
    [28, 0.87, 0.9, 'S1', false],
  ])('próg celowego „bust” to 0,9: rozrzut %i mm, szansa od %f do %f', (sd, low, high, name, bust) => {
    const { S8 } = namedAims()
    const at = Float64Array.from(S8)
    const probabilities = segmentProbabilities(at, profilesAt(at, round(sd), targets))
    // Przy 3 „bust” daje wszystko poza S1 i pudłem.
    const chance = 1 - probabilities[SEGMENTS.indexOf('S1')] - probabilities[SEGMENTS.indexOf('0')]
    expect(chance).toBeGreaterThan(low)
    expect(chance).toBeLessThan(high)
    expect(nameAim(S8, 3, round(sd), targets)).toEqual({ name, bust })
  })

  it('dotknięte miejsce to zwykłe pole, a za drutem podwójna', () => {
    expect(placeName([0, 155])).toBe('S20')
    expect(placeName([0, 200])).toBe('D20')
    expect(placeName([1, 1])).toBe('DB')
  })
})

describe('autor z profilem ostrożnym', () => {
  const toProfile = ([x, y, xx, xy, yy]: number[]): Profile => ({ shift: [x, y], cov: [xx, xy, yy] })
  const targets: Targets = Object.fromEntries(
    Object.entries(AUTHOR.targets).map(([name, { n, profile }]) => [name, { n, profile: toProfile(profile!) }]),
  )
  const shared = toProfile(AUTHOR.cautious)
  const solution = bestStrategy(shared, targets)
  const nameOf = (start: number, remaining: number, darts: number) => {
    const point = aimAt(solution, start, remaining, darts)
    return { field: segmentAt(...point), ...nameAim(point, remaining, shared, targets) }
  }

  it('cel powyżej 170 zgadza się z silnikiem', () => {
    const { best } = adviceFor(prepareMap(shared, targets, solution), 501)
    expect(best.point).toEqual(AUTHOR.best.point)
    expect(Math.abs(best.value / 3 - AUTHOR.best.expected)).toBeLessThan(1e-6)
  })

  it.each([
    [93, 3, 'S1', 'S1', false],
    [113, 3, 'T1', 'S1', false],
    [16, 3, 'S8', 'S8', true],
  ])('start %i, zostało %i, ostatnia lotka: pole %s, nazwa %s', (start, remaining, field, name, bust) => {
    expect(nameOf(start, remaining, 1)).toEqual({ field, name, bust })
  })

  it('przy wyniku 2 ostatnia lotka idzie w D1', () => {
    expect(nameOf(4, 2, 1)).toMatchObject({ name: 'D1', bust: false })
  })

  it('żaden stan strategii nie ma nazwy „0”', () => {
    const size = solution.visits.length
    const seen = new Set<string>()
    solution.index.forEach((row, state) => {
      if (row < 0) return
      const remaining = Math.floor(state / 4) % size
      const key = `${row} ${remaining}`
      if (remaining > 170 || seen.has(key)) return
      seen.add(key)
      const point: Point = [solution.points[2 * row], solution.points[2 * row + 1]]
      if (aimName(point, remaining, shared, targets) === '0') throw new Error(`„0” przy wyniku ${remaining}, cel ${point}`)
    })
    expect(seen.size).toBeGreaterThan(200)
  })
})
