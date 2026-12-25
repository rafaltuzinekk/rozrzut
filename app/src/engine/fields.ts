// Prawdopodobieństwa pól dla dwuwymiarowego rozkładu normalnego, jak w engine/src/rozrzut/fields.py:
// po promieniu postać zamknięta (exp i Φ), po kącie kwadratura Gaussa–Legendre'a z przedziałami nie
// szerszymi niż jedno „kątowe” odchylenie standardowe. Kąt rośnie zgodnie z ruchem wskazówek zegara
// od góry. Limit błędu na pole to 1e-9, jak w silniku.

import {
  R_DOUBLE_BULL,
  R_DOUBLE_INNER,
  R_DOUBLE_OUTER,
  R_SINGLE_BULL,
  R_TREBLE_INNER,
  R_TREBLE_OUTER,
  SECTORS,
  SEGMENTS,
} from './board'
import { PROFILE_SIZE, sdRange } from './profile'

const RADII = [R_DOUBLE_BULL, R_SINGLE_BULL, R_TREBLE_INNER, R_TREBLE_OUTER, R_DOUBLE_INNER, R_DOUBLE_OUTER]
const RING_NAMES = ['S', 'T', 'S', 'D']
const COUNT = SEGMENTS.length
const MISS = SEGMENTS.indexOf('0')
const SECTOR = (2 * Math.PI) / SECTORS.length
// Silnik podnosi mniejszy rozrzut do tej wartości. Aplikacja go nie używa, więc tu jest błędem.
const MIN_SD_MM = 0.1

// Kolumna wyniku dla [sektor, pierścień].
const COLUMNS = SECTORS.map((number) => [0, 1, ...RING_NAMES.map((ring) => SEGMENTS.indexOf(ring + number))])

export interface Precision {
  /** Węzły kwadratury na przedział kąta. */
  nodes: number
  /** Kierunki dalsze od środka rozkładu niż tyle odchyleń pomijamy. */
  cutoff: number
}

const DEFAULT_PRECISION: Precision = { nodes: 7, cutoff: 7 }

/** Węzły i wagi Gaussa–Legendre'a na [−1, 1], metodą Newtona. */
function gaussLegendre(n: number): { x: number; weight: number }[] {
  return Array.from({ length: n }, (_, i) => {
    let x = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5))
    for (;;) {
      let [previous, current] = [1, x]
      for (let k = 2; k <= n; k++) {
        ;[previous, current] = [current, ((2 * k - 1) * x * current - (k - 1) * previous) / k]
      }
      const slope = (n * (x * current - previous)) / (x * x - 1)
      const step = current / slope
      x -= step
      if (Math.abs(step) < 1e-14) return { x, weight: 2 / ((1 - x * x) * slope * slope) }
    }
  })
}

// Tablica exp(−t²/2) i ogona Φ(−t) dla t ≥ 0, z interpolacją Hermite'a trzeciego stopnia (pochodne
// są znane). Przy kroku 1/256 błąd to ok. 1e-12, a jest kilka razy szybsza niż exp i erfc.
const TABLE_STEPS = 256
const TABLE_END = 9
const TABLE_SIZE = TABLE_END * TABLE_STEPS
const BELL = new Float64Array(TABLE_SIZE + 2)
const TAIL = new Float64Array(TABLE_SIZE + 2)
const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI)
{
  const rule = gaussLegendre(8)
  const half = 0.5 / TABLE_STEPS
  for (let i = TABLE_SIZE; i >= 0; i--) {
    const t = i / TABLE_STEPS
    BELL[i] = Math.exp((-t * t) / 2)
    let area = 0
    for (const { x, weight } of rule) area += weight * Math.exp(-((t + half + half * x) ** 2) / 2)
    TAIL[i] = TAIL[i + 1] + area * half * INV_SQRT_2PI
  }
}

export interface Directions {
  x: Float64Array
  y: Float64Array
  weight: Float64Array
}

/** Liczba przedziałów kąta na sektor: żaden nie jest szerszy niż jedno „kątowe” odchylenie. */
export function panelsFor(mx: number, my: number, xx: number, xy: number, yy: number): number {
  const [sdMin, sdMax] = sdRange(xx, xy, yy)
  return Math.ceil((SECTOR * Math.max(Math.hypot(mx, my), sdMax)) / sdMin)
}

/** Kierunki i wagi kąta przy danej liczbie przedziałów na sektor, sektor po sektorze. */
export function makeDirections(panels: number, nodes: number): Directions {
  const rule = gaussLegendre(nodes)
  const half = SECTOR / panels / 2
  const size = SECTORS.length * panels * nodes
  const out = { x: new Float64Array(size), y: new Float64Array(size), weight: new Float64Array(size) }
  let i = 0
  for (let sector = 0; sector < SECTORS.length; sector++) {
    for (let panel = 0; panel < panels; panel++) {
      const middle = sector * SECTOR - SECTOR / 2 + (2 * panel + 1) * half
      for (const { x, weight } of rule) {
        out.x[i] = Math.sin(middle + half * x)
        out.y[i] = Math.cos(middle + half * x)
        out.weight[i++] = half * weight
      }
    }
  }
  return out
}

/**
 * Prawdopodobieństwa pól w kolejności SEGMENTS, 63 na punkt.
 *
 * aims to [x0, y0, x1, y1, …], a profiles wynik profilesAt dla tych punktów.
 */
export function segmentProbabilities(
  aims: Float64Array,
  profiles: Float64Array,
  { nodes, cutoff }: Precision = DEFAULT_PRECISION,
): Float64Array {
  const count = aims.length / 2
  const out = new Float64Array(count * COUNT)
  const cache = new Map<number, Directions>()
  const limit = cutoff * cutoff
  for (let i = 0; i < count; i++) {
    const row = i * PROFILE_SIZE
    const mx = aims[2 * i] + profiles[row]
    const my = aims[2 * i + 1] + profiles[row + 1]
    const xx = profiles[row + 2]
    const xy = profiles[row + 3]
    const yy = profiles[row + 4]
    const [sdMin, sdMax] = sdRange(xx, xy, yy)
    if (!(sdMin >= MIN_SD_MM && Number.isFinite(sdMax + mx + my))) {
      throw new Error('rozrzut w każdym kierunku musi mieć co najmniej 0,1 mm')
    }
    const panels = panelsFor(mx, my, xx, xy, yy)
    let directions = cache.get(panels)
    if (!directions) cache.set(panels, (directions = makeDirections(panels, nodes)))
    addPoint(out, i * COUNT, mx, my, xx, xy, yy, directions, panels * nodes, limit)
  }
  return out
}

function addPoint(
  out: Float64Array,
  offset: number,
  mx: number,
  my: number,
  xx: number,
  xy: number,
  yy: number,
  { x, y, weight }: Directions,
  perSector: number,
  limit: number,
): void {
  const det = xx * yy - xy * xy
  const p00 = yy / det
  const p11 = xx / det
  const p01 = -xy / det
  const pmx = p00 * mx + p01 * my
  const pmy = p01 * mx + p11 * my
  const c = mx * pmx + my * pmy
  const norm = 1 / (2 * Math.PI * Math.sqrt(det))
  const start = Math.exp(-c / 2)
  let total = 0
  for (let sector = 0; sector < COLUMNS.length; sector++) {
    const columns = COLUMNS[sector]
    const end = (sector + 1) * perSector
    for (let j = sector * perSector; j < end; j++) {
      const ux = x[j]
      const uy = y[j]
      const a = p00 * ux * ux + 2 * p01 * ux * uy + p11 * uy * uy
      const b = pmx * ux + pmy * uy
      const m = b / a
      // Kwadrat odległości Mahalanobisa: κ do całej prostej, a za środkiem tarczy c do środka tarczy.
      const kappa = Math.max(c - b * m, 0)
      if ((m > 0 ? kappa : c) > limit) continue
      const root = Math.sqrt(a)
      const peak = Math.exp(-kappa / 2)
      const w = weight[j] * norm
      const bellFactor = w / a
      const tailFactor = (w * peak * m * Math.sqrt(2 * Math.PI)) / root
      // Wzdłuż promienia: gęstość na początku przedziału i Φ(t), liczone od bliższego końca.
      let low = start
      let tLow = -m * root
      let tailLow = 0
      {
        const position = Math.abs(tLow) * TABLE_STEPS
        if (position < TABLE_SIZE) {
          const k = position | 0
          const u = position - k
          const v = 1 - u
          const s = (u * v) / TABLE_STEPS
          tailLow =
            v * v * (1 + 2 * u) * TAIL[k] + u * u * (3 - 2 * u) * TAIL[k + 1] -
            INV_SQRT_2PI * s * (v * BELL[k] - u * BELL[k + 1])
        }
      }
      for (let ring = 0; ring < RADII.length; ring++) {
        const t = (RADII[ring] - m) * root
        let high = 0
        let tail = 0
        const position = Math.abs(t) * TABLE_STEPS
        if (position < TABLE_SIZE) {
          const k = position | 0
          const u = position - k
          const v = 1 - u
          const s = (u * v) / TABLE_STEPS
          const left = v * v * (1 + 2 * u)
          const right = u * u * (3 - 2 * u)
          const slopeLeft = v * BELL[k]
          const slopeRight = u * BELL[k + 1]
          tail = left * TAIL[k] + right * TAIL[k + 1] - INV_SQRT_2PI * s * (slopeLeft - slopeRight)
          high =
            peak *
            (left * BELL[k] + right * BELL[k + 1] - (s * (k * slopeLeft - (k + 1) * slopeRight)) / TABLE_STEPS)
        }
        const area = tLow > 0 ? tailLow - tail : t > 0 ? 1 - tail - tailLow : tail - tailLow
        const mass = bellFactor * (low - high) + tailFactor * area
        out[offset + columns[ring]] += mass
        total += mass
        low = high
        tLow = t
        tailLow = tail
      }
    }
  }
  for (let j = offset; j < offset + MISS; j++) if (out[j] < 0) out[j] = 0
  out[offset + MISS] = Math.max(1 - total, 0)
}
