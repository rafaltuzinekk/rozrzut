// Kolory mapy: skala i obraz 381 × 381, po jednym pikselu na milimetr.

import type { Advice } from '../engine/aimMap'
import type { Point } from '../engine/board'
import { MAP_RADIUS_MM, MAP_SIZE, mapIndex } from '../engine/mapGrid'

/** Od 171 najciemniej jest tyle punktów poniżej najlepszego celu. Bez tego środek tarczy byłby jednolity. */
const POINTS_RANGE = 12
/** Od najciemniejszej do najjaśniejszej. */
const RAMP = [
  [31, 5, 11],
  [90, 24, 38],
  [163, 90, 92],
  [220, 188, 174],
  [243, 230, 200],
]
const COLOURS = 256

/** Barwy skali jako gotowe piksele RGBA. */
const PALETTE = (() => {
  const bytes = new Uint8ClampedArray(4 * COLOURS)
  for (let i = 0; i < COLOURS; i++) {
    const at = (i / (COLOURS - 1)) * (RAMP.length - 1)
    const from = Math.min(Math.floor(at), RAMP.length - 2)
    for (let c = 0; c < 3; c++) bytes[4 * i + c] = RAMP[from][c] + (RAMP[from + 1][c] - RAMP[from][c]) * (at - from)
    bytes[4 * i + 3] = 255
  }
  return new Uint32Array(bytes.buffer)
})()

/** Miejsce mapy w kole najbliżej punktu. */
function nearest(x: number, y: number): number {
  const r = Math.hypot(x, y)
  const fit = r > MAP_RADIUS_MM ? MAP_RADIUS_MM / r : 1
  const [near, far] = [Math.round(x * fit), Math.round(y * fit)]
  // Zaokrąglenie na samym brzegu bywa już poza kołem, a obcięcie nigdy.
  if (Math.hypot(near, far) <= MAP_RADIUS_MM) return mapIndex(near, far)
  return mapIndex(Math.trunc(x * fit), Math.trunc(y * fit))
}

let pixelSources: Int32Array | null = null

/**
 * Miejsce mapy dla każdego piksela, wierszami od góry. Piksele za kołem biorą wartość z jego brzegu,
 * żeby po wygładzeniu brzeg nie ciemniał.
 */
function sources(): Int32Array {
  if (pixelSources) return pixelSources
  pixelSources = new Int32Array(MAP_SIZE * MAP_SIZE)
  for (let row = 0; row < MAP_SIZE; row++) {
    for (let column = 0; column < MAP_SIZE; column++) {
      pixelSources[row * MAP_SIZE + column] = nearest(column - MAP_RADIUS_MM, MAP_RADIUS_MM - row)
    }
  }
  return pixelSources
}

/** Wartości na końcach skali. */
export function heatRange({ kind, best, map }: Advice): { worst: number; best: number } {
  if (kind === 'points') return { worst: best.value - POINTS_RANGE, best: best.value }
  // Porównanie z NaN za kołem jest zawsze fałszywe, więc te miejsca się nie liczą.
  let worst = best.value
  for (const value of map) if (value > worst) worst = value
  return { worst, best: best.value }
}

/** Obraz mapy w RGBA, wierszami od góry. */
export function heatPixels(advice: Advice): Uint8ClampedArray<ArrayBuffer> {
  const { worst, best } = heatRange(advice)
  const range = best - worst
  const from = sources()
  const pixels = new Uint32Array(from.length)
  for (let i = 0; i < pixels.length; i++) {
    const share = range ? (advice.map[from[i]] - worst) / range : 1
    pixels[i] = PALETTE[Math.round(Math.min(Math.max(share, 0), 1) * (COLOURS - 1))]
  }
  return new Uint8ClampedArray(pixels.buffer)
}

/** Punkt w kole mapy: dalszy zatrzymuje się na jej brzegu. */
export function toMap([x, y]: Point): Point {
  const r = Math.hypot(x, y)
  return r > MAP_RADIUS_MM ? [(x * MAP_RADIUS_MM) / r, (y * MAP_RADIUS_MM) / r] : [x, y]
}

/** Wartość z mapy w najbliższym milimetrze. */
export const mapValue = (map: Float32Array, [x, y]: Point) => map[nearest(x, y)]
