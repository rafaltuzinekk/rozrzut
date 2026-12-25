// Największa wiarygodność z pudłami bez pozycji (r > 225,5 mm), jak censored_ml w
// engine/src/rozrzut/profile.py: ta sama funkcja, parametry, ograniczenia i starty.
//
// Silnik szuka maksimum metodą L-BFGS-B, a tu jest metoda Newtona: gradient liczymy wprost, a drugie
// pochodne z różnic gradientu. Dopasowań jest tyle co podejść, więc liczy się czas jednego.

import { type Point, R_BOARD_EDGE } from './board'
import { type Directions, makeDirections, panelsFor } from './fields'
import type { Cov, Profile } from './profile'

export const MIN_POSITIONED_WITH_MISSES = 3

const MIN_SD_MM = 2
const MAX_SD_MM = 300
const MAX_ABS_CORR = 0.9
const WIDE_START_SD_MM = 60
// Przesunięcie w jednostkach 10 mm, żeby krzywizna po nim była podobna do krzywizny po log σ.
const SHIFT_SCALE_MM = 10
const MAX_SHIFT = R_BOARD_EDGE / SHIFT_SCALE_MM
const HIGH = [MAX_SHIFT, MAX_SHIFT, Math.log(MAX_SD_MM), Math.log(MAX_SD_MM), Math.atanh(MAX_ABS_CORR)]
const LOW = [-MAX_SHIFT, -MAX_SHIFT, Math.log(MIN_SD_MM), Math.log(MIN_SD_MM), -Math.atanh(MAX_ABS_CORR)]
const NODES = 10
// Kierunek, na którym gęstość jest exp(35) razy mniejsza niż na najbliższym, nic nie zmienia.
const NEGLIGIBLE = 70
const SMALLEST_PROBABILITY = 1e-300
const SQRT_2PI = Math.sqrt(2 * Math.PI)

const MAX_ITERATIONS = 200
const GRADIENT_DONE = 1e-8
// Gdy zaokrąglenia nie pozwalają już poprawić wyniku, taki gradient wystarcza.
const GRADIENT_ACCEPTED = 1e-4
const DIFFERENCE = 1e-5
const MAX_STEP = 1

/** Φ(−t) z małym błędem względnym także daleko w ogonie: tu liczy się logarytm. */
export function normalTail(t: number): number {
  const x = Math.abs(t)
  const density = Math.exp((-x * x) / 2) / SQRT_2PI
  let tail: number
  if (x < 3) {
    let term = x
    let sum = x
    for (let k = 3; term > sum * 1e-17; k += 2) sum += term *= (x * x) / k
    tail = 0.5 - density * sum
  } else {
    let fraction = x
    for (let k = 80; k > 0; k--) fraction = x + k / fraction
    tail = density / fraction
  }
  return t < 0 ? 1 - tail : tail
}

// Φ(−t) / φ(t) dla t ≥ 0 z tablicy, z interpolacją Hermite'a (pochodna to t · wartość − 1). Błąd
// względny ok. 1e-11, a to najczęściej liczona rzecz w całej całce.
const RATIO_STEPS = 128
const RATIO_END = 40
const RATIO = Float64Array.from({ length: RATIO_END * RATIO_STEPS + 2 }, (_, i) => {
  const t = i / RATIO_STEPS
  return t < 30 ? normalTail(t) * SQRT_2PI * Math.exp((t * t) / 2) : farRatio(t)
})

function farRatio(t: number): number {
  let fraction = t
  for (let k = 20; k > 0; k--) fraction = t + k / fraction
  return 1 / fraction
}

function tailRatio(t: number): number {
  const position = t * RATIO_STEPS
  if (!(position < RATIO_END * RATIO_STEPS)) return farRatio(t)
  const k = position | 0
  const u = position - k
  const v = 1 - u
  const [left, right] = [RATIO[k], RATIO[k + 1]]
  const [slopeLeft, slopeRight] = [(k / RATIO_STEPS) * left - 1, ((k + 1) / RATIO_STEPS) * right - 1]
  return (
    v * v * (1 + 2 * u) * left + u * u * (3 - 2 * u) * right + ((u * v) / RATIO_STEPS) * (v * slopeLeft - u * slopeRight)
  )
}

interface Outside {
  probability: number
  /** Średnia i drugie momenty położenia lotki poza tarczą, względem środka rozkładu. */
  mean: Point
  second: Cov
}

const directions = new Map<number, Directions>()
// Kwadrat odległości Mahalanobisa do najbliższego punktu promienia za krawędzią tarczy.
let distances = new Float64Array(0)

/** Lotka poza tarczą przy rozkładzie normalnym o środku (mx, my): szansa i momenty. */
function outside(mx: number, my: number, [xx, xy, yy]: Cov): Outside {
  const panels = panelsFor(mx, my, xx, xy, yy)
  let angles = directions.get(panels)
  if (!angles) directions.set(panels, (angles = makeDirections(panels, NODES)))
  const { x, y, weight } = angles
  const count = weight.length
  if (distances.length < count) distances = new Float64Array(count)
  const det = xx * yy - xy * xy
  const p00 = yy / det
  const p01 = -xy / det
  const p11 = xx / det
  const pmx = p00 * mx + p01 * my
  const pmy = p01 * mx + p11 * my
  const c = mx * pmx + my * pmy
  const R = R_BOARD_EDGE
  let nearest = Infinity
  for (let i = 0; i < count; i++) {
    const a = p00 * x[i] * x[i] + 2 * p01 * x[i] * y[i] + p11 * y[i] * y[i]
    const b = pmx * x[i] + pmy * y[i]
    const distance = b > a * R ? Math.max(c - (b * b) / a, 0) : a * R * R - 2 * b * R + c
    distances[i] = distance
    if (distance < nearest) nearest = distance
  }
  const limit = nearest + NEGLIGIBLE
  let mass = 0
  let sumX = 0
  let sumY = 0
  let sumXX = 0
  let sumXY = 0
  let sumYY = 0
  for (let i = 0; i < count; i++) {
    if (distances[i] > limit) continue
    const ux = x[i]
    const uy = y[i]
    const a = p00 * ux * ux + 2 * p01 * ux * uy + p11 * uy * uy
    const b = pmx * ux + pmy * uy
    const m = b / a
    const variance = 1 / a
    const sd = Math.sqrt(variance)
    const edge = Math.exp(-(a * R * R - 2 * b * R + c) / 2)
    const t = (R - m) / sd
    const peak = t < 0 ? Math.exp(-Math.max(c - b * m, 0) / 2) * SQRT_2PI : 0
    // Całki od krawędzi tarczy z r^k razy gęstość wzdłuż promienia, k od 0 do 3.
    const i0 = sd * (t < 0 ? peak - edge * tailRatio(-t) : edge * tailRatio(t))
    const i1 = m * i0 + variance * edge
    const i2 = m * i1 + variance * (R * edge + i0)
    const i3 = m * i2 + variance * (R * R * edge + 2 * i1)
    const w = weight[i]
    mass += w * i1
    sumX += w * i2 * ux
    sumY += w * i2 * uy
    sumXX += w * i3 * ux * ux
    sumXY += w * i3 * ux * uy
    sumYY += w * i3 * uy * uy
  }
  const probability = mass / (2 * Math.PI * Math.sqrt(det))
  if (!(probability > SMALLEST_PROBABILITY)) return { probability: 0, mean: [0, 0], second: [0, 0, 0] }
  const ex = sumX / mass
  const ey = sumY / mass
  return {
    probability: Math.min(probability, 1),
    mean: [ex - mx, ey - my],
    second: [
      sumXX / mass - 2 * ex * mx + mx * mx,
      sumXY / mass - ex * my - ey * mx + mx * my,
      sumYY / mass - 2 * ey * my + my * my,
    ],
  }
}

function toProfile(p: ArrayLike<number>): Profile & { cov: Cov } {
  const [sx, sy, corr] = [Math.exp(p[2]), Math.exp(p[3]), Math.tanh(p[4])]
  return { shift: [p[0] * SHIFT_SCALE_MM, p[1] * SHIFT_SCALE_MM], cov: [sx * sx, corr * sx * sy, sy * sy] }
}

function toParameters({ shift, cov: [xx, xy, yy] }: Profile & { cov: Cov }): number[] {
  const [sx, sy] = [Math.max(Math.sqrt(xx), 0.1), Math.max(Math.sqrt(yy), 0.1)]
  const corr = xx > 0 && yy > 0 ? Math.min(Math.max(xy / (sx * sy), -0.99), 0.99) : 0
  return clipped([shift[0] / SHIFT_SCALE_MM, shift[1] / SHIFT_SCALE_MM, Math.log(sx), Math.log(sy), Math.atanh(corr)])
}

const clipped = (p: number[]) => p.map((v, i) => Math.min(Math.max(v, LOW[i]), HIGH[i]))

interface Evaluation {
  value: number
  gradient: number[]
}
type Likelihood = (parameters: ArrayLike<number>) => Evaluation

/** −log wiarygodności i jej gradient po (przesunięcie / 10, log σx, log σy, atanh ρ). */
export function likelihood(center: Point, points: readonly (readonly number[])[], misses: number): Likelihood {
  const n = points.length
  const [meanX, meanY] = [0, 1].map((axis) => points.reduce((sum, p) => sum + p[axis] - center[axis], 0) / n)
  let [scatterXX, scatterXY, scatterYY] = [0, 0, 0]
  for (const p of points) {
    const [dx, dy] = [p[0] - center[0] - meanX, p[1] - center[1] - meanY]
    scatterXX += dx * dx
    scatterXY += dx * dy
    scatterYY += dy * dy
  }
  return (parameters) => {
    const { shift, cov } = toProfile(parameters)
    const [xx, xy, yy] = cov
    const det = xx * yy - xy * xy
    const [p00, p01, p11] = [yy / det, -xy / det, xx / det]
    const [dx, dy] = [meanX - shift[0], meanY - shift[1]]
    // Suma odchyleń i drugich momentów względem środka rozkładu; pudła wchodzą przez wartości oczekiwane.
    let [sx, sy] = [n * dx, n * dy]
    let [mxx, mxy, myy] = [scatterXX + n * dx * dx, scatterXY + n * dx * dy, scatterYY + n * dy * dy]
    let count = n
    let value = (p00 * mxx + 2 * p01 * mxy + p11 * myy) / 2 + n * (Math.log(2 * Math.PI) + Math.log(det) / 2)
    if (misses) {
      const { probability, mean, second } = outside(center[0] + shift[0], center[1] + shift[1], cov)
      value -= misses * Math.log(Math.max(probability, SMALLEST_PROBABILITY))
      if (probability > 0) {
        count += misses
        sx += misses * mean[0]
        sy += misses * mean[1]
        mxx += misses * second[0]
        mxy += misses * second[1]
        myy += misses * second[2]
      }
    }
    // Pochodna po macierzy kowariancji: (count · Σ⁻¹ − Σ⁻¹ M Σ⁻¹) / 2.
    const [ax, ay] = [p00 * mxx + p01 * mxy, p00 * mxy + p01 * myy]
    const [bx, by] = [p01 * mxx + p11 * mxy, p01 * mxy + p11 * myy]
    const gxx = (count * p00 - (ax * p00 + ay * p01)) / 2
    const gxy = (count * p01 - (ax * p01 + ay * p11)) / 2
    const gyy = (count * p11 - (bx * p01 + by * p11)) / 2
    const product = Math.sqrt(xx * yy)
    return {
      value,
      gradient: [
        -(p00 * sx + p01 * sy) * SHIFT_SCALE_MM,
        -(p01 * sx + p11 * sy) * SHIFT_SCALE_MM,
        2 * (gxx * xx + gxy * xy),
        2 * (gyy * yy + gxy * xy),
        2 * gxy * product * (1 - (xy / product) ** 2),
      ],
    }
  }
}

/** Wartości i wektory własne (w kolumnach) macierzy symetrycznej, metodą obrotów Jacobiego. */
function eigen(matrix: readonly (readonly number[])[]): { values: number[]; vectors: number[][] } {
  const size = matrix.length
  const a = matrix.map((row) => [...row])
  const vectors = a.map((_, i) => a.map((_, j) => (i === j ? 1 : 0)))
  // Zbiega się kwadratowo: dla 5 × 5 wystarcza kilka przejść.
  for (let sweep = 0; sweep < 30; sweep++) {
    let turned = false
    for (let p = 0; p < size; p++) {
      for (let q = p + 1; q < size; q++) {
        if (!(Math.abs(a[p][q]) > 1e-16 * Math.sqrt(Math.abs(a[p][p] * a[q][q])))) continue
        turned = true
        const ratio = (a[q][q] - a[p][p]) / (2 * a[p][q])
        const t = (ratio < 0 ? -1 : 1) / (Math.abs(ratio) + Math.hypot(ratio, 1))
        const cos = 1 / Math.hypot(t, 1)
        const sin = t * cos
        for (const row of [...a, ...vectors]) {
          ;[row[p], row[q]] = [cos * row[p] - sin * row[q], sin * row[p] + cos * row[q]]
        }
        for (let k = 0; k < size; k++) {
          ;[a[p][k], a[q][k]] = [cos * a[p][k] - sin * a[q][k], sin * a[p][k] + cos * a[q][k]]
        }
        a[p][q] = a[q][p] = 0
      }
    }
    if (!turned) break
  }
  return { values: a.map((row, i) => row[i]), vectors }
}

/**
 * Krok Newtona z wielkością krzywizny osobno w każdym kierunku własnym, więc zawsze w dół.
 *
 * Przy lotkach prawie w jednej linii krzywizny różnią się tysiące razy, a najmniejsza bywa ujemna.
 * Jedno tłumienie dla wszystkich kierunków dawało wtedy tak krótkie kroki, że szukanie się nie kończyło.
 */
function newtonStep(hessian: number[][], gradient: number[]): number[] {
  const { values, vectors } = eigen(hessian)
  const smallest = 1e-12 * Math.max(1, ...values.map(Math.abs))
  const lengths = values.map(
    (value, k) => -vectors.reduce((sum, row, i) => sum + row[k] * gradient[i], 0) / Math.max(Math.abs(value), smallest),
  )
  return vectors.map((row) => row.reduce((sum, v, k) => sum + v * lengths[k], 0))
}

/** Minimum lokalne w granicach LOW i HIGH albo null, gdy szukanie się nie zbiegło. */
function minimize(f: Likelihood, start: number[]): { at: number[]; value: number } | null {
  let at = start
  let now = f(at)
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    const { value, gradient } = now
    // Parametr na ograniczeniu, którego wartość chciałaby wyjść poza nie, stoi w miejscu.
    const free = at.flatMap((v, i) => ((v <= LOW[i] && gradient[i] > 0) || (v >= HIGH[i] && gradient[i] < 0) ? [] : [i]))
    const steepest = Math.max(0, ...free.map((i) => Math.abs(gradient[i])))
    if (steepest <= GRADIENT_DONE) return { at, value }

    const columns = free.map((i) => {
      const moved = f(at.map((v, j) => (j === i ? v + DIFFERENCE : v))).gradient
      return free.map((j) => (moved[j] - gradient[j]) / DIFFERENCE)
    })
    const hessian = free.map((_, i) => free.map((_, j) => (columns[i][j] + columns[j][i]) / 2))
    const step = newtonStep(hessian, free.map((i) => gradient[i]))
    const longest = Math.max(...step.map(Math.abs))
    let length = Math.min(1, MAX_STEP / longest)
    let accepted: number[] | null = null
    for (let halving = 0; halving < 40 && !accepted; halving++, length /= 2) {
      const next = [...at]
      free.forEach((i, j) => (next[i] += length * step[j]))
      const tried = clipped(next)
      const found = f(tried)
      const expected = tried.reduce((sum, v, i) => sum + gradient[i] * (v - at[i]), 0)
      // Przy samym minimum różnice wartości giną w zaokrągleniach, a gradient jest nadal dokładny.
      const flat = Math.abs(found.value - value) <= 1e-13 * Math.abs(value) && expected <= 0
      if (found.value <= value + 1e-4 * expected || (flat && halving === 0)) {
        accepted = tried
        now = found
      }
    }
    if (!accepted) return steepest <= GRADIENT_ACCEPTED ? { at, value } : null
    at = accepted
  }
  return null
}

export type BoundedParameter = 'shiftX' | 'shiftY' | 'sdX' | 'sdY' | 'corr'
const PARAMETERS: readonly BoundedParameter[] = ['shiftX', 'shiftY', 'sdX', 'sdY', 'corr']

export interface CensoredFit {
  profile: Profile & { cov: Cov }
  /** Parametry na ograniczeniu: to granica szacowania, a nie pomiar. */
  bounds: BoundedParameter[]
}

/**
 * Czysta największa wiarygodność, bez poprawki n / (n − 1).
 *
 * Starty: momenty lotek z pozycją i te same przesunięcia z rozrzutem 60 mm, bo przy ciasnej grupie
 * szansa pudła jest równa 0 i pierwszy start nie widzi pudeł. Podany start zastępuje oba, a gdy
 * szukanie się z niego nie zbiegnie, wracamy do tych dwóch.
 */
export function censoredFit(
  center: Point,
  points: readonly (readonly number[])[],
  misses: number,
  start?: Profile & { cov: Cov },
): CensoredFit {
  if (points.length < MIN_POSITIONED_WITH_MISSES) throw new Error('przy pudłach poza tarczą potrzebne są 3 lotki z pozycją')
  const f = likelihood(center, points, misses)
  let starts: number[][]
  if (start) starts = [toParameters(start)]
  else {
    const n = points.length
    const mean = [0, 1].map((axis) => points.reduce((sum, p) => sum + p[axis], 0) / n)
    const moment = (i: number, j: number) => points.reduce((sum, p) => sum + (p[i] - mean[i]) * (p[j] - mean[j]), 0) / (n - 1)
    const shift: Point = [mean[0] - center[0], mean[1] - center[1]]
    const wide = WIDE_START_SD_MM ** 2
    starts = [
      toParameters({ shift, cov: [moment(0, 0), moment(0, 1), moment(1, 1)] }),
      toParameters({ shift, cov: [wide, 0, wide] }),
    ]
  }
  const found = starts.map((one) => minimize(f, one)).filter((one) => one !== null)
  if (!found.length && start) return censoredFit(center, points, misses)
  if (!found.length) throw new Error('szacowanie największej wiarygodności nie zbiegło się')
  const { at } = found.reduce((best, one) => (one.value < best.value ? one : best))
  const near = (v: number, limit: number) => Math.abs(v - limit) <= 1e-4 * Math.max(1, Math.abs(limit))
  return { profile: toProfile(at), bounds: PARAMETERS.filter((_, i) => near(at[i], LOW[i]) || near(at[i], HIGH[i])) }
}
