import { type PointerEvent, type ReactNode, useRef } from 'react'
import type { Point } from '../engine/board'
import type { Cov } from '../engine/profile'
import './board.css'
import { type Camera, cameraTransform, pointFromScreen, type Size } from './camera'
import { Face, type Rim } from './Face'
import { spreadEllipse } from './shapes'

/** Cała tarcza na ekranie startowym. */
export const WHOLE_BOARD: Camera = { center: [0, 0], scale: 0.9 }

// Wielkość znaczników w mm: na całej tarczy i w zbliżeniu.
const WHOLE_MARKS = { arm: 14, line: 4.4, outline: 9, ellipse: 2.4, dash: '6 5', opacity: 0.28 }
const CLOSE_MARKS = { arm: 11, line: 3.4, outline: 7, ellipse: 1.8, dash: '5 4', opacity: 0.2 }
// Trafienia w mm. W serii treningowej bieżące podejście wyróżnia się wśród starszych lotek.
const HIT = { r: 4.5, strokeWidth: 1.8 }
const CURRENT_HIT = { r: 6.25, strokeWidth: 2.5 }
const OLDER_HIT = { r: 4, strokeWidth: 1.6 }

/** Punkt tarczy pod palcem i jego miejsce na ekranie. */
export interface Held {
  point: Point
  clientX: number
  clientY: number
}

interface BoardProps {
  /** Opis dla czytnika ekranu. */
  label: string
  size: Size
  camera?: Camera
  rim?: Rim
  /** Własny rysunek tarczy zamiast pól. */
  face?: ReactNode
  /** Punkt celowania w mm. */
  aim?: Point
  /** Rozrzut wokół punktu celowania: przesunięcie w mm i kowariancja w mm². */
  spread?: { shift: Point; cov: Cov }
  hits?: readonly Point[]
  /** Seria treningowa: trafienia z wcześniejszych podejść, mniejsze niż hits. */
  olderHits?: readonly Point[]
  /** Dotknięty punkt tarczy w mm. */
  onPoint?: (point: Point) => void
  /**
   * Włącza przytrzymanie: punkt pod palcem po dotknięciu i przy każdym ruchu, a null po puszczeniu.
   * Puszczenie woła potem onPoint z ostatnim pokazanym punktem, a przerwanie gestu nie.
   */
  onHold?: (held: Held | null) => void
  /** Dodatkowe znaczniki w milimetrach, z y w dół. */
  children?: ReactNode
}

export function Board({
  label,
  size,
  camera = WHOLE_BOARD,
  rim = 'numbers',
  face = <Face rim={rim} />,
  aim,
  spread,
  hits = [],
  olderHits,
  onPoint,
  onHold,
  children,
}: BoardProps) {
  const group = useRef<SVGGElement>(null)
  const pressed = useRef<number | null>(null)
  const marks = camera.scale > 1 ? CLOSE_MARKS : WHOLE_MARKS

  const held = useRef<Point | null>(null)

  const pointAt = (event: PointerEvent<SVGSVGElement>) => {
    // Transformacja z chwili dotknięcia, a nie docelowa: w trakcie przejścia obraz jest między nimi.
    const matrix = new DOMMatrixReadOnly(getComputedStyle(group.current!).transform)
    const box = event.currentTarget.getBoundingClientRect()
    return pointFromScreen([event.clientX, event.clientY], box, size, matrix)
  }
  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (!onHold || pressed.current !== event.pointerId) return
    held.current = pointAt(event)
    onHold({ point: held.current, clientX: event.clientX, clientY: event.clientY })
  }
  const press = (event: PointerEvent<SVGSVGElement>) => {
    const first = event.isPrimary && event.button === 0
    if (!onHold) {
      pressed.current = first ? event.pointerId : null
      return
    }
    // Drugi palec nie przerywa przytrzymania pierwszego.
    if (!first) return
    pressed.current = event.pointerId
    event.currentTarget.setPointerCapture(event.pointerId)
    move(event)
  }
  const release = (event: PointerEvent<SVGSVGElement>) => {
    if (pressed.current !== event.pointerId) return
    pressed.current = null
    // Palec przy odrywaniu lekko się przesuwa, więc liczy się punkt, który było widać.
    const point = onHold ? held.current! : pointAt(event)
    onHold?.(null)
    onPoint?.(point)
  }
  const cancel = (event: PointerEvent) => {
    if (pressed.current !== event.pointerId) return
    pressed.current = null
    onHold?.(null)
  }

  return (
    <svg
      className={`board ${onHold ? 'board-hold' : onPoint ? 'board-touch' : ''}`}
      viewBox={`0 0 ${size.width} ${size.height}`}
      role="img"
      aria-label={label}
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={cancel}
      onContextMenu={onHold && ((event) => event.preventDefault())}
    >
      <g ref={group} className="board-camera" style={{ transform: cameraTransform(camera, size) }}>
        {face}
        {aim && spread && <Spread aim={aim} {...spread} marks={marks} />}
        {aim && <Cross at={aim} marks={marks} />}
        {olderHits?.map(([x, y], i) => (
          <circle key={i} className="hit hit-older" cx={x} cy={-y} {...OLDER_HIT} />
        ))}
        {hits.map(([x, y], i) => (
          <circle key={i} className="hit" cx={x} cy={-y} {...(olderHits ? CURRENT_HIT : HIT)} />
        ))}
        {children}
      </g>
    </svg>
  )
}

type Marks = typeof WHOLE_MARKS

function Spread({ aim, shift, cov, marks }: { aim: Point; shift: Point; cov: Cov; marks: Marks }) {
  const { rx, ry, degrees } = spreadEllipse(cov)
  return (
    <ellipse
      className="spread"
      rx={rx}
      ry={ry}
      transform={`translate(${aim[0] + shift[0]} ${-aim[1] - shift[1]}) rotate(${degrees})`}
      fillOpacity={marks.opacity}
      strokeWidth={marks.ellipse}
      strokeDasharray={marks.dash}
    />
  )
}

function Cross({ at: [x, y], marks }: { at: Point; marks: Marks }) {
  const path = `M${x - marks.arm} ${-y}h${2 * marks.arm}M${x} ${-y - marks.arm}v${2 * marks.arm}`
  return (
    <g className="cross">
      <path d={path} className="cross-outline" strokeWidth={marks.outline} />
      <path d={path} strokeWidth={marks.line} />
    </g>
  )
}
