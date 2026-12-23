import { useCallback, useState } from 'react'
import { Board, type Held } from '../board/Board'
import type { Camera } from '../board/camera'
import { Loupe } from '../board/Loupe'
import type { Point } from '../engine/board'
import { type Mark, markAt, segmentName } from './marks'

// Mniejsza skala niż na starcie, żeby na telefonie zmieściła się tarcza do krawędzi 225,5 mm.
const CAMERA: Camera = { center: [0, 0], scale: 0.86 }
const SIZE = { width: 390, height: 400 }

interface MarkBoardProps {
  label: string
  aim: Point
  /** Trafienia z bieżącego podejścia i starsze. */
  hits: readonly Point[]
  olderHits: readonly Point[]
  onMark: (mark: Mark) => void
}

/** Tarcza do zaznaczania lotek: przytrzymanie pokazuje lupę, a puszczenie zapisuje pokazany punkt. */
export function MarkBoard({ label, aim, hits, olderHits, onMark }: MarkBoardProps) {
  const [held, setHeld] = useState<Held | null>(null)
  const mark = held && markAt(held.point)
  const place = useCallback(
    (point: Point) => {
      const placed = markAt(point)
      if (placed) onMark(placed)
    },
    [onMark],
  )
  return (
    <>
      <Board
        label={label}
        size={SIZE}
        camera={CAMERA}
        rim="edge"
        aim={aim}
        hits={hits}
        olderHits={olderHits}
        onPoint={place}
        onHold={setHeld}
      />
      {held && (
        <Loupe
          point={mark ? [mark.x!, mark.y!] : held.point}
          clientX={held.clientX}
          clientY={held.clientY}
          name={mark ? segmentName(mark.segment) : 'anuluj'}
        />
      )}
    </>
  )
}
