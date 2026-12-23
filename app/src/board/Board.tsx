import { type PointerEvent, useRef } from 'react'
import { type Point, R_BOARD_EDGE, R_DOUBLE_BULL, R_DOUBLE_OUTER, R_SINGLE_BULL } from '../engine/board'
import type { Cov } from '../engine/profile'
import './board.css'
import { type Camera, cameraTransform, pointFromScreen, type Size } from './camera'
import {
  CREAM_BEDS,
  GREEN_BEDS,
  NUMBERS,
  RED_BEDS,
  RING_WIRES,
  SECTOR_WIRES,
  spreadEllipse,
} from './shapes'

/** Cała tarcza na ekranie startowym. */
export const WHOLE_BOARD: Camera = { center: [0, 0], scale: 0.9 }

// Promień ciemnego obrzeża na ekranie startowym. Tarcza kończy się dalej, na R_BOARD_EDGE.
const R_NUMBERS = 209

// Wielkość znaczników w mm: na całej tarczy i w zbliżeniu.
const WHOLE_MARKS = { arm: 14, line: 4.4, outline: 9, ellipse: 2.4, dash: '6 5', opacity: 0.28 }
const CLOSE_MARKS = { arm: 11, line: 3.4, outline: 7, ellipse: 1.8, dash: '5 4', opacity: 0.2 }
const HIT_RADIUS = 4.5

interface BoardProps {
  /** Opis dla czytnika ekranu. */
  label: string
  size: Size
  camera?: Camera
  /** Obrzeże: tylko pierścień z numerami albo tarcza do samej krawędzi. */
  rim?: 'numbers' | 'edge'
  /** Punkt celowania w mm. */
  aim?: Point
  /** Rozrzut wokół punktu celowania: przesunięcie w mm i kowariancja w mm². */
  spread?: { shift: Point; cov: Cov }
  hits?: readonly Point[]
  /** Dotknięty punkt tarczy w mm. */
  onPoint?: (point: Point) => void
}

export function Board({
  label,
  size,
  camera = WHOLE_BOARD,
  rim = 'numbers',
  aim,
  spread,
  hits = [],
  onPoint,
}: BoardProps) {
  const group = useRef<SVGGElement>(null)
  const pressed = useRef<number | null>(null)
  const marks = camera.scale > 1 ? CLOSE_MARKS : WHOLE_MARKS

  const press = (event: PointerEvent) => {
    pressed.current = event.isPrimary && event.button === 0 ? event.pointerId : null
  }
  const release = (event: PointerEvent<SVGSVGElement>) => {
    if (!onPoint || !group.current || pressed.current !== event.pointerId) return
    pressed.current = null
    // Transformacja z chwili dotknięcia, a nie docelowa: w trakcie przejścia obraz jest między nimi.
    const matrix = new DOMMatrixReadOnly(getComputedStyle(group.current).transform)
    const box = event.currentTarget.getBoundingClientRect()
    onPoint(pointFromScreen([event.clientX, event.clientY], box, size, matrix))
  }

  return (
    <svg
      className={onPoint ? 'board board-touch' : 'board'}
      viewBox={`0 0 ${size.width} ${size.height}`}
      role="img"
      aria-label={label}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={() => (pressed.current = null)}
    >
      <g ref={group} className="board-camera" style={{ transform: cameraTransform(camera, size) }}>
        {rim === 'edge' ? (
          <circle r={R_BOARD_EDGE} className="dark" />
        ) : (
          <>
            <circle r={R_NUMBERS} className="pit" />
            <circle r={R_DOUBLE_OUTER} className="dark" />
          </>
        )}
        <path d={CREAM_BEDS} className="cream" />
        <path d={RED_BEDS} className="red" />
        <path d={GREEN_BEDS} className="green" />
        <circle r={R_SINGLE_BULL} className="green" />
        <circle r={R_DOUBLE_BULL} className="red" />
        <g className="wires">
          <path d={SECTOR_WIRES} />
          {RING_WIRES.map((r) => (
            <circle key={r} r={r} />
          ))}
        </g>
        <g className="numbers">
          {NUMBERS.map(({ number, x, y }) => (
            <text key={number} x={x} y={y}>
              {number}
            </text>
          ))}
        </g>
        {aim && spread && <Spread aim={aim} {...spread} marks={marks} />}
        {aim && <Cross at={aim} marks={marks} />}
        {hits.map(([x, y], i) => (
          <circle key={i} className="hit" cx={x} cy={-y} r={HIT_RADIUS} />
        ))}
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
