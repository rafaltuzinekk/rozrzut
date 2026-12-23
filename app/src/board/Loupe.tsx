import type { Point } from '../engine/board'
import { Face } from './Face'

const SIZE = 150
/** Tyle milimetrów tarczy widać w lupie. */
const SPAN_MM = 48
const ARM_MM = 7
const MARGIN = 4

/** Lupa obok palca i nad nim, żeby jej nie zasłaniał. Wymiary w pikselach ekranu. */
export function loupePlace(x: number, y: number, screenWidth: number): { left: number; top: number } {
  const left = x > screenWidth / 2 ? x - 180 : x + 30
  return { left: Math.max(MARGIN, Math.min(screenWidth - SIZE - MARGIN, left)), top: Math.max(MARGIN, y - 190) }
}

interface LoupeProps {
  point: Point
  clientX: number
  clientY: number
  /** Nazwa pola pod lupą. */
  name: string
}

export function Loupe({ point: [x, y], clientX, clientY, name }: LoupeProps) {
  const cross = `M${x - ARM_MM} ${-y}h${2 * ARM_MM}M${x} ${-y - ARM_MM}v${2 * ARM_MM}`
  return (
    <div className="loupe" style={loupePlace(clientX, clientY, innerWidth)} aria-hidden="true">
      <svg viewBox={`${x - SPAN_MM / 2} ${-y - SPAN_MM / 2} ${SPAN_MM} ${SPAN_MM}`}>
        <Face rim="edge" numbers={false} />
        <path d={cross} className="aim aim-outline" />
        <path d={cross} className="aim" />
      </svg>
      <div className="loupe-name">{name}</div>
    </div>
  )
}
