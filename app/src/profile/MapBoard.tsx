import { type ReactNode, useLayoutEffect, useMemo, useRef } from 'react'
import { Board, type Held } from '../board/Board'
import type { Camera } from '../board/camera'
import { MapFace } from '../board/Face'
import type { Advice } from '../engine/aimMap'
import type { Point } from '../engine/board'
import { MAP_RADIUS_MM, MAP_SIZE } from '../engine/mapGrid'
import { heatPixels } from './heat'

const SIZE = { width: 390, height: 396 }
const CAMERA: Camera = { center: [0, 0], scale: 0.86 }

interface MapBoardProps {
  /** null: jeszcze nie ma mapy, więc tarcza jest pusta. */
  advice: Advice | null
  /** Dotknięte miejsce. */
  place: Point | null
  onHold: (held: Held | null) => void
  onPoint: (point: Point) => void
}

/** Mapa celowania: kolory na canvasie, a nad nimi druty, numery i znaczniki w SVG, zawsze ostre. */
export function MapBoard({ advice, place, onHold, onPoint }: MapBoardProps) {
  let marks: ReactNode = null
  if (place) {
    const circle = { cx: place[0], cy: -place[1], r: 10 }
    marks = (
      <g className="place">
        <circle {...circle} className="place-outline" strokeWidth="7" />
        <circle {...circle} strokeWidth="3" />
      </g>
    )
  }
  return (
    <div className="map-board">
      {advice && <Heat advice={advice} />}
      <Board
        label={
          advice ? 'Mapa: im jaśniej, tym lepiej tam celować. Dotknij, żeby sprawdzić miejsce.' : 'Tarcza bez mapy'
        }
        size={SIZE}
        camera={CAMERA}
        face={<MapFace />}
        aim={advice?.best.point}
        onHold={advice ? onHold : undefined}
        onPoint={advice ? onPoint : undefined}
      >
        {marks}
      </Board>
    </div>
  )
}

/** Mapa po jednym pikselu na milimetr, zanim zostanie powiększona na ekran. */
let small: HTMLCanvasElement | null = null

function Heat({ advice }: { advice: Advice }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const pixels = useMemo(() => heatPixels(advice), [advice])
  // Przed pokazaniem klatki, żeby kolory zmieniały się razem z krzyżykiem i liczbami.
  useLayoutEffect(() => {
    const element = canvas.current!
    const draw = () => {
      const size = Math.round(element.clientWidth * devicePixelRatio)
      element.width = element.height = size
      small ??= document.createElement('canvas')
      small.width = small.height = MAP_SIZE
      small.getContext('2d')!.putImageData(new ImageData(pixels, MAP_SIZE), 0, 0)
      const context = element.getContext('2d')!
      context.arc(size / 2, size / 2, (MAP_RADIUS_MM / MAP_SIZE) * size, 0, 2 * Math.PI)
      context.clip()
      context.imageSmoothingQuality = 'high'
      context.drawImage(small, 0, 0, size, size)
    }
    draw()
    const observer = new ResizeObserver(() => {
      if (element.width !== Math.round(element.clientWidth * devicePixelRatio)) draw()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [pixels])
  return <canvas ref={canvas} />
}
