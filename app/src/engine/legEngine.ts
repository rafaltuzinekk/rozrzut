// Obliczenia lega dla ekranu gry: najpierw przygotowanie obu graczy, potem odpowiedź po każdej lotce.
// Działa w Web Workerze (leg.worker.ts), a stroną głównego wątku jest leg.ts.

import { prepareMap } from './aimMap'
import { estimateProfile, mapTargets, stageOf } from './estimate'
import { finishChance, legChance, type LegPlayer, legPlayer, strategyAims } from './legChance'
import type { Profile, Targets } from './profile'
import { findRoute, type Route } from './route'
import { bestStrategy } from './strategy'
import type { Series } from './throws'

/** Serie z telefonu albo gotowy profil. Z serii bierzemy profil ostrożny, jak na mapie. */
export type PlayerInput = { series: readonly Series[] } | { shared: Profile; targets: Targets }
export type Players = readonly [PlayerInput, PlayerInput]

/** Stan po lotce. Po trzeciej lotce albo „bust” to początek podejścia rywala. */
export interface LegState {
  thrower: 0 | 1
  /** Wyniki obu graczy na początku tego podejścia. */
  scores: readonly [number, number]
  /** Obecny wynik rzucającego. */
  remaining: number
  /** Lotki w ręce. */
  darts: 1 | 2 | 3
}

export interface LegView extends Route {
  /** Szanse obu graczy na lega. Suma to 1. */
  chances: readonly [number, number]
  /** Szansa rzucającego na zejście w tym podejściu. */
  finish: number
}

/** Czas przygotowania jednego gracza w ms. */
export interface PlayerTiming {
  strategy: number
  map: number
  visits: number
}

/** Po przygotowaniu: użyte profile, żeby leg mógł je zapamiętać, i czas. */
export interface Prepared {
  profiles: readonly [PlayerProfile, PlayerProfile]
  milliseconds: PlayerTiming[]
}

export type LegRequest = { type: 'prepare'; id: number; players: Players } | { type: 'view'; id: number; state: LegState }

export type LegReply =
  /** Jeden czas, gdy obaj gracze mają ten sam profil, a w innym przypadku dwa. */
  | ({ type: 'prepared'; id: number } & Prepared)
  | { type: 'view'; id: number; view: LegView }
  | { type: 'error'; id: number; message: string }

/** Profil do wyboru celu: wspólny i profile celów. */
export interface PlayerProfile {
  shared: Profile
  targets: Targets
}

function profileOf(input: PlayerInput, number: number): PlayerProfile {
  if (!('series' in input)) return input
  const estimate = estimateProfile(input.series)
  // Te same warunki co przy mapie: co najmniej 15 lotek i rozrzut.
  if (!stageOf(estimate.n) || !estimate.cautious) throw new Error(`gracz ${number} nie ma jeszcze profilu do gry`)
  return { shared: estimate.cautious, targets: mapTargets(estimate) }
}

/** Ten sam napis dla tych samych liczb, bez względu na kolejność celów. */
const profileKey = ({ shared, targets }: PlayerProfile) =>
  JSON.stringify([
    [shared.shift, shared.cov],
    Object.keys(targets).sort().map((name) => [name, targets[name].n, targets[name].profile.shift, targets[name].profile.cov]),
  ])

/** Strategia i rozkład podejść gracza, raz na leg. */
export function preparePlayer({ shared, targets }: PlayerProfile): { player: LegPlayer; timing: PlayerTiming } {
  const begin = performance.now()
  const solution = bestStrategy(shared, targets)
  const strategy = performance.now()
  // Z mapy potrzebny jest tylko cel powyżej 170, ten sam, który pokazuje ekran mapy.
  const above = prepareMap(shared, targets, solution).points.best
  const map = performance.now()
  const player = legPlayer(shared, targets, strategyAims(solution, above, shared, targets))
  return { player, timing: { strategy: strategy - begin, map: map - strategy, visits: performance.now() - map } }
}

function viewFor(players: readonly [LegPlayer, LegPlayer], { thrower, scores, remaining, darts }: LegState): LegView {
  if (thrower !== 0 && thrower !== 1) throw new Error(`rzuca gracz 0 albo 1, a nie ${String(thrower)}`)
  const other = thrower ? 0 : 1
  const [player, state] = [players[thrower], [scores[thrower], remaining, darts] as const]
  const chance = legChance(player, state, players[other], scores[other])
  return {
    chances: thrower ? [1 - chance, chance] : [chance, 1 - chance],
    finish: finishChance(player, state),
    ...findRoute(player, state),
  }
}

/** Odpowiada na wiadomości i trzyma obu przygotowanych graczy. */
export function createLegEngine(reply: (message: LegReply) => void): (request: LegRequest) => void {
  let players: readonly [LegPlayer, LegPlayer] | null = null

  function prepare(inputs: Players): Prepared {
    players = null
    const first = profileOf(inputs[0], 1)
    // Ten sam obiekt u obu graczy to duch: jego profilu nie liczymy drugi raz.
    const second = inputs[1] === inputs[0] ? first : profileOf(inputs[1], 2)
    const profiles = [first, second] as const
    const one = preparePlayer(first)
    if (profileKey(first) === profileKey(second)) {
      players = [one.player, one.player]
      return { profiles, milliseconds: [one.timing] }
    }
    const two = preparePlayer(second)
    players = [one.player, two.player]
    return { profiles, milliseconds: [one.timing, two.timing] }
  }

  return (request) => {
    const { id } = request
    try {
      if (request.type === 'prepare') reply({ type: 'prepared', id, ...prepare(request.players) })
      else if (!players) throw new Error('leg nie jest przygotowany')
      else reply({ type: 'view', id, view: viewFor(players, request.state) })
    } catch (error) {
      reply({ type: 'error', id, message: error instanceof Error ? error.message : String(error) })
    }
  }
}
