// Liczby o przebiegu lega: średnia z 3 lotek i podejścia.

import { START_SCORE } from '../engine/strategy'
import type { Course, Side } from './rules'

/** Wynik każdej strony w tej chwili, także w środku podejścia. */
export const currentScores = ({ side, scores, remaining }: Course): Record<Side, number> =>
  side === 'player' ? { player: remaining, rival: scores.rival } : { player: scores.player, rival: remaining }

/** Punkty zdobyte w legu na lotkę, razy 3. null, gdy ta strona jeszcze nie rzucała. */
export function average(course: Course, side: Side): number | null {
  const thrown = course.steps.filter((step) => step.side === side).length
  return thrown ? (3 * (START_SCORE - currentScores(course)[side])) / thrown : null
}

/** Punkty podejścia, po „bust” 0. */
function visitPoints({ steps }: Course, side: Side, visit: number): number {
  const own = steps.filter((step) => step.side === side && step.visit === visit)
  return own[0].before - own[own.length - 1].after
}

/** Najwięcej punktów w podejściu. null, gdy ta strona jeszcze nie rzucała. */
export function bestVisit(course: Course, side: Side): number | null {
  const visits = new Set(course.steps.filter((step) => step.side === side).map(({ visit }) => visit))
  return visits.size ? Math.max(...[...visits].map((visit) => visitPoints(course, side, visit))) : null
}

export interface LastVisit {
  /** Trafione pola, po „bust” czasem mniej niż trzy. */
  segments: string[]
  points: number | 'bust'
}

/** Ostatnie skończone podejście tej strony. null, gdy go nie ma. darts to wszystkie lotki lega. */
export function lastVisit(course: Course, darts: readonly { segment: string }[], side: Side): LastVisit | null {
  const running = course.side === side && !course.winner ? course.visit : null
  const last = course.steps.findLast((step) => step.side === side && step.visit !== running)
  if (!last) return null
  const own = darts.filter((_, i) => course.steps[i].side === side && course.steps[i].visit === last.visit)
  return { segments: own.map(({ segment }) => segment), points: last.bust ? 'bust' : visitPoints(course, side, last.visit) }
}
