// Geometria tarczy, jak w engine/src/rozrzut/board.py: milimetry, środek w (0, 0), y w górę.

export type Point = readonly [x: number, y: number]

export const R_DOUBLE_BULL = 6.35
export const R_SINGLE_BULL = 15.9
export const R_TREBLE_INNER = 99
export const R_TREBLE_OUTER = 107
export const R_DOUBLE_INNER = 162
export const R_DOUBLE_OUTER = 170
export const R_BOARD_EDGE = 225.5

const R_BY_RING = { s: 57.5, T: 103, S: 134.5, D: 166 } as const

// Od góry, zgodnie z ruchem wskazówek zegara.
export const SECTORS: readonly number[] = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]
const SECTOR_DEG = 18

const NUMBERS = Array.from({ length: 20 }, (_, i) => i + 1)

/** Cele serii treningowych. Pojedyncze pola to cele tylko w grze. */
export const TARGETS: readonly string[] = ['BULL', ...['T', 'D'].flatMap((ring) => NUMBERS.map((n) => ring + n))]

/** Kolejność pól w tablicach prawdopodobieństw. „0” to wszystko dalej niż 170 mm. */
export const SEGMENTS: readonly string[] = [
  'DB',
  'SB',
  ...['S', 'D', 'T'].flatMap((ring) => NUMBERS.map((n) => ring + n)),
  '0',
]

// Zaokrąglenie przed porównaniem z granicą, żeby szum zmiennoprzecinkowy nie przesuwał punktów
// leżących dokładnie na granicy, np. r = 6,35 albo (20, 20).
const rounded = (value: number) => Math.round(value * 1e9) / 1e9

export function segmentAt(x: number, y: number): string {
  const r = rounded(Math.hypot(x, y))
  if (Number.isNaN(r)) throw new Error(`współrzędne muszą być liczbami: (${x}, ${y})`)
  if (r <= R_DOUBLE_BULL) return 'DB'
  if (r <= R_SINGLE_BULL) return 'SB'
  if (r > R_DOUBLE_OUTER) return '0'
  const ring = r >= R_TREBLE_INNER && r <= R_TREBLE_OUTER ? 'T' : r >= R_DOUBLE_INNER ? 'D' : 'S'
  const clockwise = (Math.atan2(x, y) * 180) / Math.PI
  const shifted = rounded((clockwise + 360 + SECTOR_DEG / 2) % 360) % 360
  return ring + SECTORS[Math.floor(shifted / SECTOR_DEG)]
}

export function segmentScore(segment: string): number {
  if (segment === '0' || segment === 'X') return 0
  if (segment === 'SB') return 25
  if (segment === 'DB') return 50
  if (!SEGMENTS.includes(segment)) throw new Error(`nieznane pole: ${segment}`)
  return { S: 1, D: 2, T: 3 }[segment[0] as 'S' | 'D' | 'T'] * Number(segment.slice(1))
}

function sectorPoint(number: number, r: number): Point {
  const angle = (SECTORS.indexOf(number) * SECTOR_DEG * Math.PI) / 180
  return [r * Math.sin(angle), r * Math.cos(angle)]
}

/** Środek celu treningowego: BULL, T1–T20 albo D1–D20. */
export function targetCenter(target: string): Point {
  if (!TARGETS.includes(target)) throw new Error(`nieznany cel: ${target}`)
  if (target === 'BULL') return [0, 0]
  return sectorPoint(Number(target.slice(1)), R_BY_RING[target[0] as 'T' | 'D'])
}

/** 81 środków pól: T, D, S (część zewnętrzna), s (wewnętrzna) i BULL. */
export function namedAims(): Record<string, Point> {
  const aims: Record<string, Point> = { BULL: [0, 0] }
  for (const ring of ['T', 'D', 'S', 's'] as const) {
    for (const number of SECTORS) aims[ring + number] = sectorPoint(number, R_BY_RING[ring])
  }
  return aims
}
