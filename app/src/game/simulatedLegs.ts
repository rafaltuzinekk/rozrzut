// Legi rozegrane samymi losowanymi lotkami, do testów symulacyjnych. Bez Workera, bazy i drogi.

import type { Point } from '../engine/board'
import { type LegPlayer, legChance } from '../engine/legChance'
import { START_SCORE } from '../engine/strategy'
import type { DartPlace } from './random'
import { dartResult, type DartsInHand, followLeg, otherSide, type Side } from './rules'
import { simulateDart } from './simulate'

/** Punkt celowania gracza w tym stanie. */
export function aimOf({ aims }: LegPlayer, start: number, remaining: number, darts: number): Point {
  const row = aims.rowOf(start, remaining, darts)
  return [aims.points[2 * row], aims.points[2 * row + 1]]
}

/** Podejścia gracza, który rzuca sam, od 501 do zera. */
export function soloVisits(player: LegPlayer, seed: number): number {
  let start = START_SCORE
  for (let visit = 1; ; visit++) {
    let remaining = start
    for (let dart = 1; dart <= 3; dart++) {
      const place: DartPlace = { seed, side: 'player', visit, dart }
      const { segment } = simulateDart(player, aimOf(player, start, remaining, 4 - dart), place)
      const { after, bust } = dartResult(start, remaining, segment)
      remaining = after
      if (!after) return visit
      if (bust) break
    }
    start = remaining
  }
}

export interface SimulatedLeg {
  winner: Side
  segments: string[]
  /** Szansa gracza przed pierwszą lotką i po każdej, a po ostatniej 1 albo 0. */
  chances: number[]
}

/** Leg dwóch graczy. Szanse tych samych stanów liczy raz, dla wszystkich legów z tej funkcji. */
export function legSimulator(players: Readonly<Record<Side, LegPlayer>>): (starts: Side, seed: number) => SimulatedLeg {
  const known = new Map<string, number>()
  function chance(side: Side, start: number, remaining: number, darts: DartsInHand, rivalScore: number): number {
    const key = [side, start, remaining, darts, rivalScore].join()
    let value = known.get(key)
    if (value === undefined) {
      value = legChance(players[side], [start, remaining, darts], players[otherSide(side)], rivalScore)
      known.set(key, value)
    }
    return side === 'player' ? value : 1 - value
  }
  return (starts, seed) => {
    const segments: string[] = []
    const chances: number[] = []
    for (;;) {
      const { side, visit, darts, scores, remaining, winner } = followLeg(starts, segments)
      if (winner) return { winner, segments, chances: [...chances, winner === 'player' ? 1 : 0] }
      const player = players[side]
      chances.push(chance(side, scores[side], remaining, darts, scores[otherSide(side)]))
      const aim = aimOf(player, scores[side], remaining, darts)
      segments.push(simulateDart(player, aim, { seed, side, visit, dart: 4 - darts }).segment)
    }
  }
}

const mean = (values: readonly number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

/** Średnia i jej błąd standardowy. */
export function meanWithError(values: readonly number[]): { mean: number; error: number } {
  const center = mean(values)
  const variance = values.reduce((sum, v) => sum + (v - center) ** 2, 0) / (values.length - 1)
  return { mean: center, error: Math.sqrt(variance / values.length) }
}

/** Wygrane gracza w 1000 legów o ziarnach od 1 do 1000 i szansa po lotce wobec wyniku lega. */
export function compareWithChance(players: Readonly<Record<Side, LegPlayer>>, legs = 1000) {
  const simulate = legSimulator(players)
  const all = Array.from({ length: legs }, (_, i) => simulate('player', i + 1))
  const chance = all[0].chances[0]
  const won = all.filter(({ winner }) => winner === 'player').length / legs
  // Lotki jednego lega mają wspólny wynik, więc jednostką jest leg. Suma, a nie średnia lega, bo tylko
  // ona ma wartość oczekiwaną 0: długość lega zależy od jego przebiegu.
  const gaps = meanWithError(all.map(({ chances }) => {
    const result = chances.at(-1)!
    return chances.slice(1).reduce((sum, after) => sum + after - result, 0)
  }))
  return {
    chance,
    won,
    wonErrors: (won - chance) / Math.sqrt((chance * (1 - chance)) / legs),
    gapErrors: gaps.mean / gaps.error,
    darts: mean(all.map(({ segments }) => segments.length)),
  }
}
