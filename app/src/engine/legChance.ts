// Szansa na lega dwóch graczy, dokładnie, bez losowania, jak w engine/src/rozrzut/leg_chance.py.
// Reguły są w docs/SPEC.md, punkt „Szansa na lega”.
//
// Dla każdego gracza raz liczymy tablicę S[n][s]: szansę, że po n podejściach od wyniku s leg jeszcze
// trwa. Z niej P(N_s = n) = S[n − 1][s] − S[n][s], a szansa tego, kto zaczyna podejście, to
// Σ P(N_a = n) · S_b[n − 1][b]. Po lotce zostaje średnia po wynikach do końca podejścia.

import type { Point } from './board'
import type { Profile, Targets } from './profile'
import {
  canReach,
  COLUMNS,
  DART_SCORES,
  finishColumn,
  groupedProbabilities,
  MIN_SCORE,
  reachable,
  type Solution,
  START_SCORE,
  stateNumber,
  TOP_FINISH,
  WIDTH,
} from './strategy'

const DARTS = 3
const MAX_VISITS = 1000
// Sumy urywamy, gdy szansa, że leg jeszcze trwa, spada poniżej tej wartości dla każdego wyniku.
const UNFINISHED = 1e-6
// Najwięcej punktów w podejściu.
const MAX_VISIT = 180
const SIZE = START_SCORE + 1

/** Wynik na początku podejścia, obecny wynik i lotki w ręce. */
export type State = readonly [start: number, remaining: number, darts: 1 | 2 | 3]

/** Cele gracza. Wybór celu jest dowolny, byle zawsze taki sam dla tego samego stanu. */
export interface Aims {
  /** [x0, y0, x1, y1, …] w mm. */
  points: Float64Array
  /** WIDTH liczb na cel, jak w groupedProbabilities. */
  grouped: Float64Array
  /** Numer celu dla osiągalnego stanu. */
  rowOf(start: number, remaining: number, darts: number): number
}

/** Wszystko, co zależy od gracza, a nie od stanu lega. */
export interface LegPlayer {
  shared: Profile
  targets: Targets
  aims: Aims
  /** S[n][s], n od 0. */
  unfinished: readonly Float64Array[]
}

/** Cele telefonu: do 170 strategia, wyżej punkt above. */
export function strategyAims(solution: Solution, above: Point, shared: Profile, targets: Targets): Aims {
  const { index } = solution
  const size = solution.visits.length
  const count = solution.points.length / 2
  const points = new Float64Array(2 * count + 2)
  points.set(solution.points)
  points.set(above, 2 * count)
  const grouped = new Float64Array((count + 1) * WIDTH)
  grouped.set(solution.grouped)
  grouped.set(groupedProbabilities(Float64Array.from(above), shared, targets), count * WIDTH)
  return {
    points,
    grouped,
    rowOf(start, remaining, darts) {
      if (remaining > TOP_FINISH) return count
      // Od wyższego startu „bust” jest niemożliwy, więc cel zależy tylko od obecnego wyniku.
      return index[stateNumber(size, start < size ? start : remaining, remaining, darts)]
    },
  }
}

/** Przejścia T[s · (MAX_VISIT + 1) + s − s′] całego podejścia. „Bust” zostawia s, a wygrana odpada. */
function visitTransitions({ grouped, rowOf }: Aims): Float64Array {
  const width = MAX_VISIT + 1
  const out = new Float64Array(SIZE * width)
  for (let start = MIN_SCORE; start <= START_SCORE; start++) {
    // Szansa, że od startu ubyło tyle punktów.
    let weights = new Float64Array(width)
    weights[0] = 1
    let bust = 0
    for (let darts = DARTS; darts > 0; darts--) {
      const next = new Float64Array(width)
      for (let scored = 0; scored < width; scored++) {
        const weight = weights[scored]
        if (weight === 0) continue
        const remaining = start - scored
        const row = rowOf(start, remaining, darts) * WIDTH
        for (let j = 0; j < COLUMNS; j++) {
          const p = weight * grouped[row + j]
          if (remaining - DART_SCORES[j] >= MIN_SCORE) next[scored + DART_SCORES[j]] += p
          else bust += p
        }
        const finish = finishColumn(remaining)
        if (finish >= 0) bust -= weight * grouped[row + finish]
      }
      weights = next
    }
    weights[0] += bust
    out.set(weights, start * width)
  }
  return out
}

/** Przygotowuje gracza do lega. To jedyna droga część obliczeń, więc robimy ją raz. */
export function legPlayer(shared: Profile, targets: Targets, aims: Aims): LegPlayer {
  const transitions = visitTransitions(aims)
  const width = MAX_VISIT + 1
  const unfinished = [new Float64Array(SIZE).fill(1, MIN_SCORE)]
  let largest = 1
  while (largest >= UNFINISHED && unfinished.length <= MAX_VISITS) {
    const last = unfinished[unfinished.length - 1]
    const next = new Float64Array(SIZE)
    largest = 0
    for (let start = MIN_SCORE; start <= START_SCORE; start++) {
      let sum = 0
      const most = Math.min(MAX_VISIT, start - MIN_SCORE)
      for (let scored = 0; scored <= most; scored++) sum += transitions[start * width + scored] * last[start - scored]
      next[start] = sum
      if (sum > largest) largest = sum
    }
    unfinished.push(next)
  }
  return { shared, targets, aims, unfinished }
}

function checkScore(score: number): void {
  if (!(Number.isInteger(score) && score >= MIN_SCORE && score <= START_SCORE)) {
    throw new Error(`wynik ma być od 2 do 501: ${score}`)
  }
}

/** Błąd, gdy do stanu nie da się dojść. */
export function checkState([start, remaining, darts]: State): void {
  const known = Number.isInteger(start) && start >= MIN_SCORE && start <= START_SCORE && [1, 2, 3].includes(darts)
  if (!known || !canReach(start, remaining, darts)) {
    throw new Error(
      `do tego stanu nie da się dojść: początek podejścia ${start}, wynik ${remaining}, lotki w ręce ${darts}`,
    )
  }
}

/** Szanse, że od score gracz skończy dokładnie w podejściu 1, 2, 3, … */
export function visitChances({ unfinished }: LegPlayer, score: number): Float64Array {
  checkScore(score)
  return Float64Array.from({ length: unfinished.length - 1 }, (_, n) => unfinished[n][score] - unfinished[n + 1][score])
}

/** Średnia po wynikach kolejnych lotek: end(s′) to wartość po podejściu, a end(0) po wygranej. */
function visitValue({ aims }: LegPlayer, [start, remaining, darts]: State, end: (score: number) => number): number {
  const [bust, won] = [end(start), end(0)]
  /** null to wartości po ostatniej lotce. */
  let known: Map<number, number> | null = null
  const levels = [...reachable(start).slice(0, darts - 1), [remaining]]
  for (const [i, scores] of levels.entries()) {
    const values = new Map<number, number>()
    const ends = new Map<number, number>()
    for (const score of scores) {
      const row = aims.rowOf(start, score, i + 1) * WIDTH
      let sum = 0
      for (let j = 0; j < COLUMNS; j++) {
        const left = score - DART_SCORES[j]
        let value = bust
        if (left >= MIN_SCORE) {
          const from: Map<number, number> = known ?? ends
          if (!known && !ends.has(left)) ends.set(left, end(left))
          value = from.get(left)!
        }
        sum += aims.grouped[row + j] * value
      }
      const finish = finishColumn(score)
      if (finish >= 0) sum += aims.grouped[row + finish] * (won - bust)
      values.set(score, sum)
    }
    known = values
  }
  return known!.get(remaining)!
}

/** Σ P(N_a = n) · S_b[n − 1][b], do krótszego z rozkładów: szansa tego, kto zaczyna podejście. */
function starterChance(chances: Float64Array, { unfinished }: LegPlayer, score: number): number {
  const count = Math.min(chances.length, unfinished.length - 1)
  let sum = 0
  for (let n = 0; n < count; n++) sum += chances[n] * unfinished[n][score]
  return sum
}

/** Szansa na lega gracza, który jest w podejściu w stanie state, gdy rywal ma rivalScore. */
export function legChance(player: LegPlayer, state: State, rival: LegPlayer, rivalScore: number): number {
  checkState(state)
  checkScore(rivalScore)
  if (state[2] === DARTS) return starterChance(visitChances(player, state[0]), rival, rivalScore)
  // Po tym podejściu zaczyna rywal, a gracz wygrywa, gdy rywalowi się to nie uda.
  const chances = visitChances(rival, rivalScore)
  return visitValue(player, state, (score) => (score ? 1 - starterChance(chances, player, score) : 1))
}

/** Szansa na zejście, czyli na zakończenie lega w tym podejściu. */
export function finishChance(player: LegPlayer, state: State): number {
  checkState(state)
  return visitValue(player, state, (score) => (score ? 0 : 1))
}
