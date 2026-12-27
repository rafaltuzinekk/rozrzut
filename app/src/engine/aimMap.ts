// Gdzie celować: mapa i najlepszy cel dla wyniku od 2 do 501. Reguły są w docs/SPEC.md, punkty „Gdzie
// celować” (mapa dla wyniku) i „Droga i plan B” (nazwa celu).
//
// Prawdopodobieństwa pól w węzłach siatki liczymy raz dla profilu. Mapa dla wyniku to ich iloczyn
// z wartościami pól i splajn sześcienny do punktów co 1 mm, więc zmiana wyniku trwa milisekundy.

import { type Point, R_BOARD_EDGE, R_DOUBLE_OUTER, SEGMENTS, segmentAt, segmentScore } from './board'
import { segmentProbabilities } from './fields'
import { doubleOf, MAP_RADIUS_MM, MAP_SIZE, mapIndex } from './mapGrid'
import { H_DEFAULT_MM, type Profile, profilesAt, type Targets } from './profile'
import {
  aimAt,
  type DartValues,
  dartExpectation,
  firstDart,
  groupedProbabilities,
  POINTS,
  simpleAim,
  smallestSpread,
  type Solution,
} from './strategy'

/** Od tego wyniku w dół mapa pokazuje podejścia do zera, a wyżej punkty z 3 lotek. */
const TOP_FINISH = 170
const START_SCORE = 501
const DARTS = 3

const MAX_STEP_MM = 5
// Krok węzłów to najwyżej jedna trzecia najmniejszego rozrzutu i skali h, w której zmienia się profil.
const STEPS_PER_SCALE = 3
// Węzły za krawędzią mapy, żeby warunek brzegowy splajnu jej nie psuł.
const MARGIN_STEPS = 4
// Zapas na błąd splajnu przy wyborze punktów, które liczymy dokładnie, i remis, jak w silniku.
const SPLINE_SLACK = 0.02
const TIE_POINTS = 1e-6
// Od tylu mm punkt w polu pojedynczym nazywamy podwójną, jeśli ona kończy lega.
const DOUBLE_NAME_MM = 150
// Od tej szansy na „bust” w punkcie celowania „bust” jest celowy.
const DELIBERATE_BUST = 0.9
/** Różnica prawdopodobieństw, którą uznajemy za remis: tyle wynosi błąd całki. */
export const TIE_PROBABILITY = 1e-9

export interface Aim {
  /** Punkt celowania w mm. */
  point: Point
  /** Nazwa pola. „0” to pudło. */
  name: string
  /** Punkty z 3 lotek od 171, a do 170 średnia liczba podejść do zera. */
  value: number
}

export interface Advice {
  score: number
  kind: 'points' | 'visits'
  best: Aim
  /** Środek pola z prostej zasady: pierwsza lotka tam, a następne w najlepsze cele. */
  simple: Aim
  /** Wartości co 1 mm, pod mapIndex. NaN dalej niż 190 mm od środka tarczy. */
  map: Float32Array
}

export interface MapModel {
  shared: Profile
  targets: Targets
  solution: Solution
  /** Krok węzłów w mm. Przy 1 mm węzły to punkty mapy. */
  step: number
  /** Węzłów w jednej osi. */
  size: number
  grouped: Float64Array
  /** Mapa punktów jest jedna dla wszystkich wyników od 171. */
  points: { best: Point; value: number; map: Float32Array }
}

/** Punkty mapy: [x0, y0, x1, y1, …] co 1 mm w kole. */
const DISC = (() => {
  const out: number[] = []
  for (let x = -MAP_RADIUS_MM; x <= MAP_RADIUS_MM; x++) {
    for (let y = -MAP_RADIUS_MM; y <= MAP_RADIUS_MM; y++) if (Math.hypot(x, y) <= MAP_RADIUS_MM) out.push(x, y)
  }
  return Float64Array.from(out)
})()

function nodePoints(step: number, size: number): Float64Array {
  const out = new Float64Array(2 * size * size)
  const half = (size - 1) / 2
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      out[2 * (i * size + j)] = (i - half) * step
      out[2 * (i * size + j) + 1] = (j - half) * step
    }
  }
  return out
}

/** Współczynniki splajnu B, który przechodzi przez wartości line, w miejscu. */
function splineCoefficients(line: Float64Array): void {
  const pole = Math.sqrt(3) - 2
  const n = line.length
  let first = 0
  for (let i = Math.min(n, 30) - 1; i >= 0; i--) first = first * pole + line[i]
  line[0] = 6 * first
  for (let i = 1; i < n; i++) line[i] = 6 * line[i] + pole * line[i - 1]
  line[n - 1] = (pole / (pole * pole - 1)) * (line[n - 1] + pole * line[n - 2])
  for (let i = n - 2; i >= 0; i--) line[i] = pole * (line[i + 1] - line[i])
}

/** Wartości w punktach mapy z wartości w węzłach: splajn sześcienny osobno po obu osiach. */
function interpolate(nodes: Float64Array, size: number, step: number): Float64Array {
  const half = (size - 1) / 2
  const from = new Int32Array(MAP_SIZE)
  const weights = new Float64Array(4 * MAP_SIZE)
  for (let i = 0; i < MAP_SIZE; i++) {
    const position = (i - MAP_RADIUS_MM) / step + half
    const k = Math.floor(position)
    const u = position - k
    from[i] = k - 1
    weights.set(
      [(1 - u) ** 3 / 6, (3 * u ** 3 - 6 * u * u + 4) / 6, (-3 * u ** 3 + 3 * u * u + 3 * u + 1) / 6, u ** 3 / 6],
      4 * i,
    )
  }
  const along = (line: Float64Array, i: number) => {
    const [k, w] = [from[i], 4 * i]
    return line[k] * weights[w] + line[k + 1] * weights[w + 1] + line[k + 2] * weights[w + 2] + line[k + 3] * weights[w + 3]
  }
  const columns = Array.from({ length: MAP_SIZE }, () => new Float64Array(size))
  for (let i = 0; i < size; i++) {
    const line = nodes.slice(i * size, (i + 1) * size)
    splineCoefficients(line)
    for (let y = 0; y < MAP_SIZE; y++) columns[y][i] = along(line, y)
  }
  columns.forEach(splineCoefficients)
  const out = new Float64Array(DISC.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = along(columns[DISC[2 * i + 1] + MAP_RADIUS_MM], DISC[2 * i] + MAP_RADIUS_MM)
  }
  return out
}

/** Σ p · wartość w każdym punkcie DISC. */
function discValues({ grouped, size, step }: Pick<MapModel, 'grouped' | 'size' | 'step'>, values: DartValues): Float64Array {
  const nodes = dartExpectation(grouped, values)
  return step === 1 ? nodes : interpolate(nodes, size, step)
}

const exact = (points: Float64Array, shared: Profile, targets: Targets, values: DartValues) =>
  dartExpectation(groupedProbabilities(points, shared, targets), values)

function toMap(disc: Float64Array, convert: (value: number) => number): Float32Array {
  const map = new Float32Array(MAP_SIZE * MAP_SIZE).fill(NaN)
  for (let i = 0; i < disc.length; i++) map[mapIndex(DISC[2 * i], DISC[2 * i + 1])] = convert(disc[i])
  return map
}

/** Największe oczekiwane punkty w r ≤ 170 mm. Przy remisie wygrywa punkt bliżej środka tarczy. */
function bestPoints(disc: Float64Array, shared: Profile, targets: Targets): { best: Point; value: number } {
  const inside = (i: number) => Math.hypot(DISC[2 * i], DISC[2 * i + 1]) <= R_DOUBLE_OUTER
  let most = -Infinity
  for (let i = 0; i < disc.length; i++) if (disc[i] > most && inside(i)) most = disc[i]
  const near: number[] = []
  for (let i = 0; i < disc.length; i++) {
    if (disc[i] >= most - SPLINE_SLACK && inside(i)) near.push(DISC[2 * i], DISC[2 * i + 1])
  }
  const values = exact(Float64Array.from(near), shared, targets, POINTS)
  const top = values.reduce((a, b) => Math.max(a, b))
  const points = Array.from(values, (value, i) => ({ value, best: [near[2 * i], near[2 * i + 1]] as const }))
  const radius = ([x, y]: Point) => x * x + y * y
  return points
    .filter(({ value }) => value >= top - TIE_POINTS)
    .reduce((a, b) => (radius(a.best) - radius(b.best) || a.best[0] - b.best[0] || a.best[1] - b.best[1]) <= 0 ? a : b)
}

/** Wszystko, co zależy od profilu, a nie od wyniku: prawdopodobieństwa w węzłach i mapa punktów. */
export function prepareMap(shared: Profile, targets: Targets, solution: Solution): MapModel {
  const scale = Math.min(smallestSpread(shared, targets), H_DEFAULT_MM)
  const step = Math.min(Math.max(scale / STEPS_PER_SCALE, 1), MAX_STEP_MM)
  const size = step === 1 ? MAP_SIZE : 2 * (Math.ceil(MAP_RADIUS_MM / step) + MARGIN_STEPS) + 1
  const grouped = groupedProbabilities(step === 1 ? DISC : nodePoints(step, size), shared, targets)
  const disc = discValues({ grouped, size, step }, POINTS)
  const points = { ...bestPoints(disc, shared, targets), map: toMap(disc, (value) => DARTS * value) }
  return { shared, targets, solution, step, size, grouped, points }
}

function checkScore(score: number): void {
  if (!(Number.isInteger(score) && score >= 2 && score <= START_SCORE)) throw new Error(`wynik ma być od 2 do 501: ${score}`)
}

/** Podejścia do zera w punktach mapy, bez dolnej granicy: obok celu bywają odrobinę mniejsze. */
export function visitsMap(model: MapModel, score: number): Float64Array {
  return discValues(model, firstDart(model.solution, score)).map((value) => 1 + value)
}

/** Dokładna wartość mapy w dowolnym punkcie tarczy. */
export function valueAt({ shared, targets, solution }: MapModel, score: number, point: Point): number {
  checkScore(score)
  if (!(Math.hypot(...point) <= R_BOARD_EDGE)) throw new Error('punkt poza tarczą')
  const at = Float64Array.from(point)
  if (score > TOP_FINISH) return DARTS * exact(at, shared, targets, POINTS)[0]
  return Math.max(1 + exact(at, shared, targets, firstDart(solution, score))[0], solution.visits[score])
}

/** Najlepszy cel, środek pola z prostej zasady i mapa dla wyniku na początku podejścia. */
export function adviceFor(model: MapModel, score: number): Advice {
  checkScore(score)
  const { shared, targets, solution, points } = model
  const at = simpleAim(score)
  const simple = { point: at, name: segmentAt(...at), value: valueAt(model, score, at) }
  const best = (point: Point, value: number) => ({ point, name: aimName(point, score, shared, targets), value })
  if (score > TOP_FINISH) {
    return { score, kind: 'points', best: best(points.best, DARTS * points.value), simple, map: points.map }
  }
  const least = solution.visits[score]
  // Strategia ma cele co 2 mm, więc obok trafia się punkt lepszy o ok. 0,001 podejścia. Mapa nie
  // schodzi poniżej strategii (SPEC, „Mapa dla wyniku”).
  const map = toMap(visitsMap(model, score), (value) => Math.max(value, least))
  return { score, kind: 'visits', best: best(aimAt(solution, score, score, DARTS), least), simple, map }
}

/** Czy pole daje „bust” przy tym wyniku. */
export const isBust = (segment: string, score: number) => {
  const left = score - segmentScore(segment)
  return left < 0 || left === 1 || (left === 0 && !segment.startsWith('D'))
}

export interface AimName {
  name: string
  /** Celowy „bust”: nazwa to prawdziwe pole, a droga na nim się kończy. */
  bust: boolean
}

/** Nazwa celu i celowy „bust” według SPEC, punkt „Droga i plan B”. */
export function nameAim(point: Point, score: number, shared: Profile, targets: Targets): AimName {
  let name = segmentAt(...point)
  if (name === 'DB' || name === 'SB') name = score === 50 ? 'DB' : 'SB'
  else if (Math.hypot(...point) > DOUBLE_NAME_MM) {
    const double = doubleOf(point)
    if (name === '0' || segmentScore(double) === score) name = double
  }
  if (!isBust(name, score)) return { name, bust: false }
  const at = Float64Array.from(point)
  const probabilities = segmentProbabilities(at, profilesAt(at, shared, targets))
  const fields = SEGMENTS.map((segment, i) => ({ segment, p: probabilities[i], bust: isBust(segment, score) }))
  if (fields.reduce((sum, { p, bust }) => sum + (bust ? p : 0), 0) >= DELIBERATE_BUST) return { name, bust: true }
  const allowed = fields.filter(({ segment, bust }) => !bust && segment !== '0')
  const most = Math.max(...allowed.map(({ p }) => p))
  const best = allowed
    .filter(({ p }) => p >= most - TIE_PROBABILITY)
    .reduce((a, b) => (segmentScore(b.segment) > segmentScore(a.segment) ? b : a))
  return { name: best.segment, bust: false }
}

/** Sama nazwa celu. */
export const aimName = (point: Point, score: number, shared: Profile, targets: Targets): string =>
  nameAim(point, score, shared, targets).name
