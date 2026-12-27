// Zasady lega 501: start bez podwójnej, koniec na podwójnej albo DB. Reguły są w docs/SPEC.md, sekcja „Gra”.
//
// Leg to lista trafień i to, kto zaczynał. Kolejność rzucających, wyniki, „bust” i zwycięzca wynikają
// z tej listy, więc nigdzie ich nie zapisujemy.

import { isBust } from '../engine/aimMap'
import { segmentScore } from '../engine/board'
import { START_SCORE } from '../engine/strategy'

export type Side = 'player' | 'rival'
export type DartsInHand = 1 | 2 | 3

export const otherSide = (side: Side): Side => (side === 'player' ? 'rival' : 'player')

/** Jedna rzucona lotka. */
export interface Step {
  side: Side
  /** Numer podejścia tej strony i lotki w podejściu, od 1. */
  visit: number
  dart: number
  /** Wynik rzucającego. Po „bust” wraca ten z początku podejścia. */
  before: number
  after: number
  bust: boolean
}

export interface Course {
  steps: Step[]
  /** Czyja jest następna lotka, a po końcu lega: kto rzucił ostatnią. */
  side: Side
  /** Numer podejścia tej strony, od 1. */
  visit: number
  /** Lotki w ręce, a po końcu lega: ile ich było przed ostatnią. */
  darts: DartsInHand
  /** Wyniki na początku tego podejścia, a po wygranej 0. */
  scores: Readonly<Record<Side, number>>
  /** Obecny wynik rzucającego. */
  remaining: number
  winner: Side | null
}

/** Wynik po lotce. start to wynik z początku podejścia. */
export function dartResult(start: number, remaining: number, segment: string): { after: number; bust: boolean } {
  return isBust(segment, remaining) ? { after: start, bust: true } : { after: remaining - segmentScore(segment), bust: false }
}

/** Przebieg lega z trafionych pól, od pierwszej lotki. Lotki po wygranej pomija. */
export function followToWin(starts: Side, segments: readonly string[]): Course {
  const steps: Step[] = []
  const scores = { player: START_SCORE, rival: START_SCORE }
  const visits = { player: 1, rival: 1 }
  let side = starts
  let remaining = START_SCORE
  let darts: number = 3
  let winner: Side | null = null
  for (const segment of segments) {
    if (winner) break
    const { after, bust } = dartResult(scores[side], remaining, segment)
    steps.push({ side, visit: visits[side], dart: 4 - darts, before: remaining, after, bust })
    remaining = after
    if (!after) {
      winner = side
      scores[side] = 0
    } else if (bust || darts === 1) {
      scores[side] = after
      visits[side] += 1
      side = otherSide(side)
      remaining = scores[side]
      darts = 3
    } else darts -= 1
  }
  return { steps, side, visit: visits[side], darts: darts as DartsInHand, scores, remaining, winner }
}

/** To samo, ale lotka po wygranej to błąd. */
export function followLeg(starts: Side, segments: readonly string[]): Course {
  const course = followToWin(starts, segments)
  if (course.steps.length < segments.length) throw new Error('lotka po wygranej')
  return course
}

/** Numer lotki, od 0, do której sięga „Cofnij”: znika ona i wszystkie po niej. null, gdy gracz nie rzucał. */
export function lastPlayerDart({ steps }: Course): number | null {
  const index = steps.findLastIndex(({ side }) => side === 'player')
  return index < 0 ? null : index
}
