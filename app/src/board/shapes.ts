// Kształty tarczy jako ścieżki SVG w milimetrach, z y w dół.

import {
  R_DOUBLE_INNER,
  R_DOUBLE_OUTER,
  R_SINGLE_BULL,
  R_TREBLE_INNER,
  R_TREBLE_OUTER,
  SECTORS,
} from '../engine/board'
import { type Cov, sdRange } from '../engine/profile'

const SECTOR_DEG = 360 / SECTORS.length
// Przesuwa środek cyfr o wysokości 28 mm na ich promień.
const NUMBER_DROP = 10
/** Elipsa o takich półosiach obejmuje dwie trzecie lotek. */
const ELLIPSE_SDS = 1.5

/** Punkt na rysunku: promień i kąt od góry, zgodnie z ruchem wskazówek zegara. */
function polar(r: number, degrees: number): [x: number, y: number] {
  const angle = (degrees * Math.PI) / 180
  return [r * Math.sin(angle), -r * Math.cos(angle)]
}

const at = (r: number, degrees: number) =>
  polar(r, degrees)
    .map((value) => value.toFixed(2))
    .join(' ')

function bed(inner: number, outer: number, sector: number): string {
  const from = (sector - 0.5) * SECTOR_DEG
  const to = from + SECTOR_DEG
  return (
    `M${at(inner, from)}L${at(outer, from)}A${outer} ${outer} 0 0 1 ${at(outer, to)}` +
    `L${at(inner, to)}A${inner} ${inner} 0 0 0 ${at(inner, from)}Z`
  )
}

const SINGLES = [[R_SINGLE_BULL, R_TREBLE_INNER], [R_TREBLE_OUTER, R_DOUBLE_INNER]]
const RINGS = [[R_TREBLE_INNER, R_TREBLE_OUTER], [R_DOUBLE_INNER, R_DOUBLE_OUTER]]

/** Pola co drugiego sektora: 0 zaczyna od 20, 1 od 1. */
const beds = (first: 0 | 1, rings: number[][]) =>
  SECTORS.flatMap((_, sector) =>
    sector % 2 === first ? rings.map(([inner, outer]) => bed(inner, outer, sector)) : [],
  ).join('')

// Ciemne pola to tło tarczy, więc rysujemy tylko jasne i kolorowe.
export const CREAM_BEDS = beds(1, SINGLES)
export const RED_BEDS = beds(0, RINGS)
export const GREEN_BEDS = beds(1, RINGS)

export const SECTOR_WIRES = SECTORS.map((_, sector) => {
  const edge = (sector + 0.5) * SECTOR_DEG
  return `M${at(R_SINGLE_BULL, edge)}L${at(R_DOUBLE_OUTER, edge)}`
}).join('')
export const RING_WIRES = [R_SINGLE_BULL, R_TREBLE_INNER, R_TREBLE_OUTER, R_DOUBLE_INNER, R_DOUBLE_OUTER]

/** Numery sektorów na podanym promieniu. */
const numbersAt = (radius: number) =>
  SECTORS.map((number, sector) => {
    const [x, y] = polar(radius, sector * SECTOR_DEG)
    return { number, x, y: y + NUMBER_DROP }
  })
export const NUMBERS = numbersAt(189)
/** Na mapie celowania, która sięga 190 mm, numery stoją dalej. */
export const MAP_NUMBERS = numbersAt(208)

/** Półosie w mm i obrót rysunku elipsy, która obejmuje dwie trzecie lotek. */
export function spreadEllipse([xx, xy, yy]: Cov): { rx: number; ry: number; degrees: number } {
  const [shortest, longest] = sdRange(xx, xy, yy)
  // Kąt dłuższej osi od osi x w tarczy, więc na rysunku z przeciwnym znakiem.
  const angle = Math.atan2(2 * xy, xx - yy) / 2
  return { rx: ELLIPSE_SDS * longest, ry: ELLIPSE_SDS * shortest, degrees: (-angle * 180) / Math.PI }
}
