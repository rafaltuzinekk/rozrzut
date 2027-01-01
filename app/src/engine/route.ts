// Droga i plan B: nazwy celów dla strategii gracza, jak w engine/src/rozrzut/route.py. Reguły są
// w docs/SPEC.md, punkt „Droga i plan B”.

import { isBust, nameAim, TIE_PROBABILITY } from './aimMap'
import { namedAims, type Point, segmentScore } from './board'
import { aimChances, checkState, type LegPlayer, type State } from './legChance'
import { COLUMNS, DART_SCORES, MIN_SCORE, TOP_FINISH, WIDTH } from './strategy'

const PLAN_B_OPTIONS = 2

export interface NamedAim {
  name: string
  /** Punkt celowania w mm. */
  point: Point
}

/** Pole do wyboru zamiast celu strategii. */
export interface FieldAim extends NamedAim {
  /** Szansa na lega, gdy ta lotka leci tutaj. */
  chance: number
  /** Numer środka w LegPlayer.centers. */
  center: number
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

/** grouped i row to cel tej lotki: strategii albo wybrany. */
function planBFor(player: LegPlayer, [start, remaining, darts]: State, planned: number, grouped: Float64Array, row: number): PlanB[] {
  // Bez „bust”, zakończenia lega i wyniku planowanego. Kolumny to już sumy pól za tyle samo punktów.
  let left = Array.from({ length: COLUMNS }, (_, j) => ({ points: DART_SCORES[j], p: grouped[row * WIDTH + j] })).filter(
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

/**
 * Wszystkie pola do wyboru, od największej szansy na lega. Pojedyncze pole ma dwa środki i bierzemy ten
 * z większą szansą. own to szansa przy celu strategii, policzona tak samo.
 */
export function fieldAims(player: LegPlayer, state: State, rival: LegPlayer, rivalScore: number): { own: number; fields: FieldAim[] } {
  const { own, centers } = aimChances(player, state, rival, rivalScore)
  const fields = new Map<string, FieldAim>()
  for (const [center, [key, point]] of Object.entries(namedAims()).entries()) {
    const name = key === 'BULL' ? (state[1] === 50 ? 'DB' : 'SB') : key.toUpperCase()
    const chance = centers[center]
    const other = fields.get(name)
    if (!other || chance > other.chance) fields.set(name, { name, point, chance, center })
  }
  return { own, fields: [...fields.values()].sort((a, b) => b.chance - a.chance) }
}

/**
 * Cele kolejnych lotek, jeśli każda trafi w nazwane pole, i co po innym wyniku następnej. chosen zastępuje
 * cel tylko tej lotki. Wybrane pole zachowuje nazwę, także gdy daje „bust”.
 */
export function findRoute(player: LegPlayer, state: State, chosen?: FieldAim): Route {
  checkState(state)
  const [start, remaining, inHand] = state
  let { aim, bust } = chosen
    ? { aim: { name: chosen.name, point: chosen.point }, bust: isBust(chosen.name, remaining) }
    : aimIn(player, state)
  const route = [aim]
  if (remaining > TOP_FINISH) return { route, leaves: null, endsInBust: false, planB: [] }
  const [grouped, row] = chosen ? [player.centers, chosen.center] : [player.aims.grouped, player.aims.rowOf(...state)]
  const planB = bust || inHand === 1 ? [] : planBFor(player, state, segmentScore(aim.name), grouped, row)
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
