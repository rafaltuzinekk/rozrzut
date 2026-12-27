import { Board } from '../board/Board'
import type { Camera } from '../board/camera'
import { useMarking } from '../board/useMarking'
import type { Point } from '../engine/board'
import type { Mark } from './marks'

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

/** Tarcza serii do zaznaczania lotek. */
export function MarkBoard({ onMark, ...board }: MarkBoardProps) {
  const { loupe, ...touch } = useMarking(onMark)
  return (
    <>
      <Board size={SIZE} camera={CAMERA} rim="edge" {...board} {...touch} />
      {loupe}
    </>
  )
}
