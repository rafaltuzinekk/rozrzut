// Droga i plan B: nazwy celów dla strategii gracza, jak w engine/src/rozrzut/route.py. Reguły są
// w docs/SPEC.md, punkt „Droga i plan B”.

import { nameAim, TIE_PROBABILITY } from './aimMap'
import { type Point, segmentScore } from './board'
import { checkState, type LegPlayer, type State } from './legChance'
import { COLUMNS, DART_SCORES, MIN_SCORE, TOP_FINISH, WIDTH } from './strategy'

const PLAN_B_OPTIONS = 2

export interface NamedAim {
  name: string
  /** Punkt celowania w mm. */
  point: Point
}

export interface PlanB {
  /** Punkty z następnej lotki i cel po niej. */
  points: number
  next: NamedAim
}

export interface Route {
  /** Cele kolejnych lotek: pierwszy to następny cel. Powyżej 170 tylko on. */
  route: NamedAim[]
  /** Wynik po drodze: 0 to zejście, null powyżej 170. */
  leaves: number | null
  /** Droga kończy się celowym „bust”, a leaves to wynik z początku podejścia. */
  endsInBust: boolean
  /** Najwyżej 2, od najbardziej prawdopodobnego. */
  planB: PlanB[]
}

function aimIn({ aims, shared, targets }: LegPlayer, state: State): { aim: NamedAim; bust: boolean } {
  const row = aims.rowOf(...state)
  const point: Point = [aims.points[2 * row], aims.points[2 * row + 1]]
  const { name, bust } = nameAim(point, state[1], shared, targets)
  return { aim: { name, point }, bust }
}

function planBFor(player: LegPlayer, [start, remaining, darts]: State, planned: number): PlanB[] {
  const row = player.aims.rowOf(start, remaining, darts) * WIDTH
  // Bez „bust”, zakończenia lega i wyniku planowanego. Kolumny to już sumy pól za tyle samo punktów.
  let left = Array.from({ length: COLUMNS }, (_, j) => ({ points: DART_SCORES[j], p: player.aims.grouped[row + j] })).filter(
    ({ points }) => remaining - points >= MIN_SCORE && points !== planned,
  )
  const options: PlanB[] = []
  while (left.length && options.length < PLAN_B_OPTIONS) {
    const most = Math.max(...left.map(({ p }) => p))
    const points = Math.max(...left.filter(({ p }) => p >= most - TIE_PROBABILITY).map((one) => one.points))
    left = left.filter((one) => one.points !== points)
    options.push({ points, next: aimIn(player, [start, remaining - points, (darts - 1) as 1 | 2]).aim })
  }
  return options
}

/** Cele kolejnych lotek, jeśli każda trafi w nazwane pole, i co po innym wyniku następnej. */
export function findRoute(player: LegPlayer, state: State): Route {
  checkState(state)
  const [start, remaining, inHand] = state
  let { aim, bust } = aimIn(player, state)
  const route = [aim]
  if (remaining > TOP_FINISH) return { route, leaves: null, endsInBust: false, planB: [] }
  const planB = bust || inHand === 1 ? [] : planBFor(player, state, segmentScore(aim.name))
  let left = remaining
  let darts: number = inHand
  while (!bust) {
    left -= segmentScore(aim.name)
    darts -= 1
    if (!left || !darts) return { route, leaves: left, endsInBust: false, planB }
    ;({ aim, bust } = aimIn(player, [start, left, darts as 1 | 2]))
    route.push(aim)
  }
  return { route, leaves: start, endsInBust: true, planB }
}
