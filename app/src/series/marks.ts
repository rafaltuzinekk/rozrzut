// Zaznaczanie lotek na tarczy.

import { type Point, R_BOARD_EDGE, segmentAt } from '../engine/board'
import type { Throw } from '../engine/throws'

/** Lotka bez czasu zapisu. */
export type Mark = Omit<Throw, 'time'>

export const BOUNCE: Mark = { x: null, y: null, segment: 'X' }
export const OFF_BOARD: Mark = { x: null, y: null, segment: '0' }

// + 0 zamienia −0 na 0.
const tenth = (value: number) => Math.round(value * 10) / 10 + 0

/**
 * Lotka w punkcie tarczy albo null za jej krawędzią.
 *
 * Najpierw zaokrąglamy do 0,1 mm, a dopiero potem wyznaczamy pole. Inaczej punkt przy drucie miałby
 * w pliku pole, które nie zgadza się z jego współrzędnymi.
 */
export function markAt(point: Point): Mark | null {
  const [x, y] = point.map(tenth)
  return Math.hypot(x, y) <= R_BOARD_EDGE ? { x, y, segment: segmentAt(x, y) } : null
}

/** Nazwa pola na ekranie. */
export const segmentName = (segment: string) => ({ X: 'odbita', '0': 'pudło' })[segment] ?? segment
