// Szansa na lega, droga i plan B: przypadki z shared/control/leg_chance.json i shared/phone_leg.json.

import control from '../../shared/control/leg_chance.json'
import file from '../../shared/phone_leg.json'
import type { Point } from './engine/board'
import { type LegPlayer, legPlayer, strategyAims } from './engine/legChance'
import type { Profile, Targets } from './engine/profile'
import { gridAims, groupedProbabilities, simpleAim, solve } from './engine/strategy'
import { CASES } from './phoneCases'
import { AUTHOR, MAPS } from './profileCases'

const toProfile = ([x, y, xx, xy, yy]: number[]): Profile => ({ shift: [x, y], cov: [xx, xy, yy] })

export type PlanBCase = [points: number, next: string][]

export const CONTROL = {
  tolerance: control.absolute_tolerance,
  players: Object.fromEntries(
    Object.entries(control.players).map(([name, { shift, sd, corr }]) => [
      name,
      toProfile([...shift, sd[0] ** 2, corr * sd[0] * sd[1], sd[1] ** 2]),
    ]),
  ),
  visits: control.visits,
  chances: control.chances,
  inVisit: control.in_visit,
  aims: control.aims,
  routes: control.routes.map((one) => ({ ...one, plan_b: one.plan_b as PlanBCase })),
}

const drift = CASES.find(({ name }) => name === '9x7_drift')!

/** Profile do wyboru celu, z których powstał phone_leg.json. Autor ma profil ostrożny. */
export const PLAYERS: Record<string, { shared: Profile; targets: Targets }> = {
  author: {
    shared: toProfile(AUTHOR.cautious),
    targets: Object.fromEntries(
      Object.entries(AUTHOR.targets).flatMap(([name, { n, profile }]) =>
        profile ? [[name, { n, profile: toProfile(profile) }]] : [],
      ),
    ),
  },
  '9x7_drift': { shared: drift.shared, targets: drift.targets },
}

/** Punkt o największych oczekiwanych punktach. Z tym samym celem mapę sprawdza aimMap.test.ts. */
export const ABOVE: Record<string, Point> = {
  author: AUTHOR.best.point as unknown as Point,
  '9x7_drift': MAPS['9x7_drift'].best.point as unknown as Point,
}

/** Gracz ze strategią na siatce 8 mm, takiej samej jak w silniku. */
export function gridPlayer(name: string): LegPlayer {
  const { shared, targets } = PLAYERS[name]
  return legPlayer(shared, targets, strategyAims(solve(gridAims(8), shared, targets), ABOVE[name], shared, targets))
}

/** Gracz z prostą zasadą: wiersz celu zależy tylko od obecnego wyniku. */
export function simplePlayer(shared: Profile): LegPlayer {
  const points = Float64Array.from(Array.from({ length: 500 }, (_, i) => simpleAim(i + 2)).flat())
  const grouped = groupedProbabilities(points, shared, {})
  return legPlayer(shared, {}, { points, grouped, rowOf: (_, remaining) => remaining - 2 })
}

export interface RouteCase {
  route: string[]
  points: number[][]
  leaves: number | null
  ends_in_bust: boolean
  plan_b: PlanBCase
}

export interface StateCase extends RouteCase {
  /** Początek podejścia, obecny wynik, lotki w ręce. */
  state: [number, number, number]
  rival_score: number
  chance: number
  finish: number
}

/** Cel wybrany zamiast strategii. own to cel strategii, a obok szansy na lega jest szansa na zejście. */
export interface AimCase {
  players: [string, string]
  state: [number, number, number]
  rival_score: number
  own: [chance: number, finish: number]
  fields: Record<string, [chance: number, finish: number]>
  routes: Record<string, RouteCase>
}

export const GRID = {
  visits: file.visits as Record<string, Record<string, number[]>>,
  pairs: file.pairs as unknown as { players: [string, string]; states: StateCase[] }[],
  aims: file.aims as unknown as AimCase[],
}

/** Autor z autorem na siatce silnika zagęszczanej do 1 mm. */
export const REFERENCE = file.reference
