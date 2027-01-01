import { useMemo } from 'react'
import { Board } from '../board/Board'
import type { Camera } from '../board/camera'
import { useMarking } from '../board/useMarking'
import type { Point } from '../engine/board'
import { nearestField } from '../engine/mapGrid'
import { spreadAt } from '../engine/profile'
import type { Mark } from '../series/marks'
import { profileOf } from './game'
import type { StoredLeg } from './legs'
import type { ShownVisit } from './turns'
import { throwsWords } from './words'

const SIZE = { width: 390, height: 352 }
const WHOLE: Camera = { center: [0, 0], scale: 0.77 }
/** W zbliżeniu środek widoku leży trochę bliżej środka tarczy niż cel, żeby było widać numery. */
const closeTo = ([x, y]: Point): Camera => ({ center: [0.96 * x, 0.96 * y], scale: 1.6 })

interface LegBoardProps {
  leg: StoredLeg
  visit: ShownVisit
  /** Gracz wybrał całą tarczę. W podejściu rywala widać ją zawsze. */
  whole: boolean
  onMark: ((mark: Mark) => void) | null
  /** Trwa zmiana celu: widać całą tarczę, a dotknięcie wybiera pole zamiast zapisać lotkę. */
  onChoose: ((name: string) => void) | null
}

/** Tarcza lega: cel, rozrzut i trafienia tego, kto rzuca. */
export function LegBoard({ leg, visit: { side, darts, view }, whole, onMark, onChoose }: LegBoardProps) {
  const { loupe, ...marking } = useMarking(onChoose ? null : onMark)
  const chooseAt = (point: Point) => {
    const name = nearestField(point)
    if (name) onChoose?.(name)
  }
  const touch = onChoose ? { onPoint: chooseAt } : marking
  const rival = side === 'rival'
  const [target, next] = view?.route ?? []
  const aim = target?.point
  const spread = useMemo(() => {
    if (!aim) return undefined
    const { shared, targets } = profileOf(leg, side)
    return spreadAt(aim, shared, targets)
  }, [leg, side, aim])
  // Zanim policzy się cel, widok zostaje przy poprzednim z tego podejścia.
  const last = darts.at(-1)?.aim
  const focus = aim ?? (last && ([last.x, last.y] as const))
  const hits = darts.flatMap(({ x, y }) => (x === null || y === null ? [] : [[x, y] as const]))
  const goal = target ? `, cel ${target.name}` : ''
  const label = rival
    ? `Tarcza. ${throwsWords(leg.rival)}${goal}.`
    : onChoose
      ? `Tarcza${goal}. Dotknij pola, w które celujesz.`
      : `Tarcza${goal}. Przytrzymaj palec, żeby zobaczyć lupę. Lotka zapisze się, gdy puścisz.`
  return (
    <>
      <Board
        label={label}
        size={SIZE}
        camera={rival || whole || onChoose || !focus ? WHOLE : closeTo(focus)}
        rim="edge"
        aim={aim}
        spread={spread}
        next={rival ? undefined : next?.point}
        rival={rival}
        hits={hits}
        {...touch}
      />
      {loupe}
    </>
  )
}
