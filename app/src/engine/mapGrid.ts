// Siatka mapy celowania i nazwy miejsc. Osobno, bo korzysta z nich też ekran, a obliczenia mapy
// zostają w Workerze.

import { namedAims, type Point, R_DOUBLE_OUTER, segmentAt } from './board'

export const MAP_RADIUS_MM = 190
/** Punktów co 1 mm w jednej osi mapy. */
export const MAP_SIZE = 2 * MAP_RADIUS_MM + 1

/** Miejsce w tablicy mapy dla punktu o całkowitych milimetrach. */
export const mapIndex = (x: number, y: number) => (x + MAP_RADIUS_MM) * MAP_SIZE + y + MAP_RADIUS_MM

/** Podwójna z sektora, w którym leży punkt. */
export function doubleOf([x, y]: Point): string {
  const scale = (R_DOUBLE_OUTER - 1) / Math.hypot(x, y)
  return segmentAt(x * scale, y * scale)
}

/** Nazwa dotkniętego miejsca: zwykłe pole, a za drutem podwójna ze swojego sektora. */
export function placeName(point: Point): string {
  const name = segmentAt(...point)
  return name === '0' ? doubleOf(point) : name
}

/** Pole, którego środek jest najbliżej dotkniętego miejsca, albo null dalej niż 190 mm. Środek tarczy to SB. */
export function nearestField([x, y]: Point): string | null {
  if (Math.hypot(x, y) > MAP_RADIUS_MM) return null
  const distance = ([cx, cy]: Point) => Math.hypot(cx - x, cy - y)
  const [name] = Object.entries(namedAims()).reduce((a, b) => (distance(b[1]) < distance(a[1]) ? b : a))
  return name === 'BULL' ? 'SB' : name.toUpperCase()
}
