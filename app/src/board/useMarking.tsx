import { type ReactNode, useCallback, useState } from 'react'
import type { Point } from '../engine/board'
import { type Mark, markAt, segmentName } from '../series/marks'
import type { Held } from './Board'
import { Loupe } from './Loupe'

interface Marking {
  /** Do tarczy. Bez onMark nie ma żadnego z nich, więc tarcza nie przyjmuje dotknięć. */
  onPoint?: (point: Point) => void
  onHold?: (held: Held | null) => void
  loupe: ReactNode
}

/** Zaznaczanie lotek: przytrzymanie pokazuje lupę, a puszczenie zapisuje pokazany punkt. */
export function useMarking(onMark: ((mark: Mark) => void) | null): Marking {
  const [held, setHeld] = useState<Held | null>(null)
  const place = useCallback(
    (point: Point) => {
      const placed = markAt(point)
      if (placed) onMark?.(placed)
    },
    [onMark],
  )
  if (!onMark) return { loupe: null }
  const mark = held && markAt(held.point)
  return {
    onPoint: place,
    onHold: setHeld,
    loupe: held && (
      <Loupe
        point={mark ? [mark.x!, mark.y!] : held.point}
        clientX={held.clientX}
        clientY={held.clientY}
        name={mark ? segmentName(mark.segment) : 'anuluj'}
      />
    ),
  }
}
