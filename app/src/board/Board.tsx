import { type PointerEvent, type ReactNode, useRef, useState } from 'react'
import type { Point } from '../engine/board'
import type { Cov } from '../engine/profile'
import './board.css'
import { type Camera, cameraTransform, pointFromScreen, type Size } from './camera'
import { Face, type Rim } from './Face'
import { spreadEllipse } from './shapes'

/** Cała tarcza na ekranie startowym. */
export const WHOLE_BOARD: Camera = { center: [0, 0], scale: 0.9 }

// Wielkość znaczników w mm: na całej tarczy i w zbliżeniu.
const WHOLE_MARKS = { arm: 14, line: 4.4, outline: 9, ellipse: 2.4, dash: '6 5', opacity: 0.28, hit: 6 }
const CLOSE_MARKS = { arm: 11, line: 3.4, outline: 7, ellipse: 1.8, dash: '5 4', opacity: 0.2, hit: 4.5 }
// Trafienia w mm. W serii treningowej bieżące podejście wyróżnia się wśród starszych lotek.
const HIT_LINE = 1.8
const CURRENT_HIT = { r: 6.25, strokeWidth: 2.5 }
const OLDER_HIT = { r: 4, strokeWidth: 1.6 }

/** Punkt tarczy pod palcem i jego miejsce na ekranie. */
export interface Held {
  point: Point
  clientX: number
  clientY: number
  /** Rysunek tarczy na ekranie. */
  board: DOMRect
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
  /** Następny cel na drodze, w mm. */
  next?: Point
  /** Podejście rywala: jego cel i trafienia są kremowe, bo żółty należy do gracza. */
  rival?: boolean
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
  next,
  rival = false,
  hits = [],
  olderHits,
  onPoint,
  onHold,
  children,
}: BoardProps) {
  const group = useRef<SVGGElement>(null)
  /** Palec na tarczy. onHold jest z chwili dotknięcia, bo w trakcie tarcza może przestać przyjmować lotki. */
  const pressed = useRef<{ id: number; onHold: BoardProps['onHold'] } | null>(null)
  const held = useRef<Point | null>(null)
  /** Widok pod palcem stoi, nawet gdy cel już się zmienił albo trwa przejazd. */
  const [frozen, setFrozen] = useState<{ transform: string; marks: Marks } | null>(null)
  const marks = frozen?.marks ?? (camera.scale > 1 ? CLOSE_MARKS : WHOLE_MARKS)

  // Transformacja, którą widać, a nie docelowa: w trakcie przejazdu obraz jest między nimi.
  const seen = () => getComputedStyle(group.current!).transform
  const pointAt = (event: PointerEvent<SVGSVGElement>, board = event.currentTarget.getBoundingClientRect()) =>
    pointFromScreen([event.clientX, event.clientY], board, size, new DOMMatrixReadOnly(seen()))
  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (pressed.current?.id !== event.pointerId || !pressed.current.onHold) return
    const board = event.currentTarget.getBoundingClientRect()
    held.current = pointAt(event, board)
    pressed.current.onHold({ point: held.current, clientX: event.clientX, clientY: event.clientY, board })
  }
  const press = (event: PointerEvent<SVGSVGElement>) => {
    const first = event.isPrimary && event.button === 0
    if (!onHold) {
      // Dotknięcie zaczęte, gdy tarcza nie przyjmuje lotek, nie liczy się także po zmianie kolejki.
      pressed.current = first && onPoint ? { id: event.pointerId, onHold } : null
      return
    }
    // Drugi palec nie przerywa przytrzymania pierwszego.
    if (!first) return
    pressed.current = { id: event.pointerId, onHold }
    event.currentTarget.setPointerCapture(event.pointerId)
    setFrozen({ transform: seen(), marks })
    move(event)
  }
  /** Kończy dotknięcie i zwraca punkt, który było widać. null, gdy to inny palec. */
  const lift = (event: PointerEvent<SVGSVGElement>): Point | null => {
    if (pressed.current?.id !== event.pointerId) return null
    const { onHold: started } = pressed.current
    pressed.current = null
    // Palec przy odrywaniu lekko się przesuwa, więc liczy się ostatni pokazany punkt.
    const point = started ? held.current! : pointAt(event)
    setFrozen(null)
    started?.(null)
    return point
  }
  const release = (event: PointerEvent<SVGSVGElement>) => {
    // Gdy pod palcem zapis lotek zmienił się w wybór celu albo odwrotnie, dotknięcie nic nie znaczy.
    const holding = Boolean(pressed.current?.onHold)
    const point = lift(event)
    if (point && holding === Boolean(onHold)) onPoint?.(point)
  }

  return (
    <svg
      className={`board ${onHold ? 'board-hold' : onPoint ? 'board-touch' : ''} ${rival ? 'board-rival' : ''}`}
      viewBox={`0 0 ${size.width} ${size.height}`}
      role="img"
      aria-label={label}
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={lift}
      onContextMenu={onHold && ((event) => event.preventDefault())}
    >
      <g
        ref={group}
        className="board-camera"
        style={frozen ? { transform: frozen.transform, transition: 'none' } : { transform: cameraTransform(camera, size) }}
      >
        {face}
        {aim && spread && <Spread aim={aim} {...spread} marks={marks} />}
        {next && <circle className="next-aim" cx={next[0]} cy={-next[1]} r={4.5} strokeWidth={2} />}
        {aim && <Cross at={aim} marks={marks} />}
        {olderHits?.map(([x, y], i) => (
          <circle key={i} className="hit hit-older" cx={x} cy={-y} {...OLDER_HIT} />
        ))}
        {hits.map(([x, y], i) => (
          <circle key={i} className="hit" cx={x} cy={-y} {...(olderHits ? CURRENT_HIT : { r: marks.hit, strokeWidth: HIT_LINE })} />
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
