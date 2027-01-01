import { type ReactNode, useCallback, useState } from 'react'
import type { Point } from '../engine/board'
import { type Mark, markAt, segmentName } from '../series/marks'
import type { Held } from './Board'
import { Loupe, type LoupePlace, loupePlace } from './Loupe'

interface Marking {
  /** Do tarczy. Bez onMark nie ma żadnego z nich, więc tarcza nie przyjmuje dotknięć. */
  onPoint?: (point: Point) => void
  onHold?: (held: Held | null) => void
  loupe: ReactNode
}

/** Zaznaczanie lotek: przytrzymanie pokazuje lupę, a puszczenie zapisuje pokazany punkt. */
export function useMarking(onMark: ((mark: Mark) => void) | null): Marking {
  /** Strona lupy znika razem z przytrzymaniem, także przerwanym, więc następne zaczyna od lewej. */
  const [held, setHeld] = useState<{ point: Point; place: LoupePlace } | null>(null)
  const hold = useCallback((now: Held | null) => {
    setHeld((last) => now && { point: now.point, place: loupePlace(now.board, now.clientX, now.clientY, last?.place.side ?? null) })
  }, [])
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
    onHold: hold,
    loupe: held && (
      <Loupe
        point={mark ? [mark.x!, mark.y!] : held.point}
        place={held.place}
        name={mark ? segmentName(mark.segment) : 'anuluj'}
      />
    ),
  }
}
