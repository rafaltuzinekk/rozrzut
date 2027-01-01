import type { Point } from '../engine/board'
import { Face } from './Face'

/** Wielkość na ekranie, razem z nazwą pola. */
const WIDTH = 150
const HEIGHT = 174
/** Tyle milimetrów tarczy widać w lupie. */
const SPAN_MM = 48
const ARM_MM = 7
const MARGIN = 4
/** Tyle lupa może wystawać nad tarczę. */
const ABOVE = 100
/** Palec bliżej lupy niż tyle ją zasłania. */
const NEAR = 28

export type LoupeSide = 'left' | 'right'
export interface LoupePlace {
  side: LoupeSide
  left: number
  top: number
}

/**
 * Róg tarczy, w którym stoi lupa, gdy palec jest w (x, y). was to jej strona w tym przytrzymaniu, a null na początku.
 * Zmienia stronę tylko wtedy, gdy palec jest blisko niej, a z drugiej strony jest miejsce. Wymiary w pikselach ekranu.
 */
export function loupePlace(
  board: Pick<DOMRect, 'left' | 'right' | 'top'>,
  x: number,
  y: number,
  was: LoupeSide | null,
): LoupePlace {
  const top = Math.max(MARGIN, board.top - ABOVE)
  const lefts = { left: board.left + MARGIN, right: board.right - MARGIN - WIDTH }
  // Nad lupą też jest blisko, bo zasłania ją dłoń.
  const near = (side: LoupeSide) => x > lefts[side] - NEAR && x < lefts[side] + WIDTH + NEAR && y < top + HEIGHT + NEAR
  const now = was ?? 'left'
  const other = now === 'left' ? 'right' : 'left'
  const side = near(now) && !near(other) ? other : now
  return { side, left: lefts[side], top }
}

interface LoupeProps {
  point: Point
  place: LoupePlace
  /** Nazwa pola pod lupą. */
  name: string
}

export function Loupe({ point: [x, y], place: { left, top }, name }: LoupeProps) {
  const cross = `M${x - ARM_MM} ${-y}h${2 * ARM_MM}M${x} ${-y - ARM_MM}v${2 * ARM_MM}`
  return (
    <div className="loupe" style={{ left, top }} aria-hidden="true">
      <svg viewBox={`${x - SPAN_MM / 2} ${-y - SPAN_MM / 2} ${SPAN_MM} ${SPAN_MM}`}>
        <Face rim="edge" numbers={false} />
        <path d={cross} className="aim aim-outline" />
        <path d={cross} className="aim" />
      </svg>
      <div className="loupe-name">{name}</div>
    </div>
  )
}
