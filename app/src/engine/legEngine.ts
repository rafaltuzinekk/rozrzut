// Obliczenia lega dla ekranu gry: najpierw przygotowanie graczy, potem odpowiedź po każdej lotce.
// Działa w Web Workerze (leg.worker.ts), a stroną głównego wątku jest leg.ts.

import { prepareMap } from './aimMap'
import { playerProfile, stageOf } from './estimate'
import { finishChance, legChance, type LegPlayer, legPlayer, strategyAims } from './legChance'
import type { Profile, Targets } from './profile'
import { type FieldAim, fieldAims, findRoute, type Route } from './route'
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

/** Pole wybrane zamiast celu programu. */
export interface ChosenAim {
  name: string
  /** Co polecał program w chwili zmiany. Gdy poleca już co innego, wybór przestaje obowiązywać. */
  instead?: string
}

/** Pole do wyboru i różnica szansy na lega względem celu programu. */
export interface AimChoice {
  name: string
  gain: number
}

/** Szanse są zawsze dla strategii programu, a droga i plan B dla celu, który obowiązuje. */
export interface LegView extends Route {
  /** Szanse obu graczy na lega. Suma to 1. */
  chances: readonly [number, number]
  /** Szansa rzucającego na zejście w tym podejściu. */
  finish: number
  /** Przy wybranym celu: pole programu i o ile zmienia się szansa na lega. null: obowiązuje cel programu. */
  instead: AimChoice | null
}

/** Czas przygotowania jednego gracza w ms. */
export interface PlayerTiming {
  strategy: number
  map: number
  visits: number
}

/** Gracze mają w Workerze numery, a każde pytanie o szansę mówi, o których dwóch chodzi. */
export type LegRequest =
  | { type: 'prepare'; id: number; player: PlayerInput }
  | { type: 'view'; id: number; players: readonly [number, number]; state: LegState; aim?: ChosenAim }
  /** Lista pól do zmiany celu. */
  | { type: 'choices'; id: number; players: readonly [number, number]; state: LegState }
  /** Tych graczy nikt już nie potrzebuje. Bez odpowiedzi. */
  | { type: 'forget'; players: readonly number[] }

export type LegReply =
  /** Ten sam profil to ten sam numer. Czasu nie ma, gdy gracz był już policzony. */
  | { type: 'prepared'; id: number; player: number; profile: PlayerProfile; timing: PlayerTiming | null }
  | { type: 'view'; id: number; view: LegView }
  /** Wszystkie pola oprócz pola programu, od największej szansy. */
  | { type: 'choices'; id: number; choices: AimChoice[] }
  | { type: 'error'; id: number; message: string }

/** Profil do wyboru celu: wspólny i profile celów. */
export interface PlayerProfile {
  shared: Profile
  targets: Targets
}

function profileOf(input: PlayerInput): PlayerProfile {
  if (!('series' in input)) return input
  const { n, cautious, targets } = playerProfile(input.series)
  // Te same warunki co przy mapie: co najmniej 15 lotek i rozrzut.
  if (!stageOf(n) || !cautious) throw new Error('gracz nie ma jeszcze profilu do gry')
  return { shared: cautious, targets }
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

type Pair = readonly [LegPlayer, LegPlayer]

/** Rzucający, jego stan, rywal i wynik rywala: tak pytają o nie funkcje z legChance i route. */
function seenBy(players: Pair, { thrower, scores, remaining, darts }: LegState) {
  if (thrower !== 0 && thrower !== 1) throw new Error(`rzuca gracz 0 albo 1, a nie ${String(thrower)}`)
  const other = thrower ? 0 : 1
  return [players[thrower], [scores[thrower], remaining, darts], players[other], scores[other]] as const
}

const BULL = ['SB', 'DB']
/** Środek tarczy to jedno pole, choć przy 50 nazywa się DB, a przy innych wynikach SB. */
const sameField = (a: string, b: string) => a === b || (BULL.includes(a) && BULL.includes(b))

/** Wybrane pole i różnica szansy. null, gdy to pole programu albo program poleca już co innego niż w chwili zmiany. */
function chosenField(players: Pair, state: LegState, { name, instead }: ChosenAim, own: string): { field: FieldAim; gain: number } | null {
  if (sameField(name, own) || (instead !== undefined && !sameField(instead, own))) return null
  const { own: chance, fields } = fieldAims(...seenBy(players, state))
  const field = fields.find((one) => sameField(one.name, name))
  if (!field) throw new Error(`nieznane pole: ${name}`)
  return { field, gain: field.chance - chance }
}

function viewFor(players: Pair, state: LegState, aim?: ChosenAim): LegView {
  const [player, own, rival, rivalScore] = seenBy(players, state)
  const chance = legChance(player, own, rival, rivalScore)
  const route = findRoute(player, own)
  const [{ name }] = route.route
  const chosen = aim ? chosenField(players, state, aim, name) : null
  return {
    chances: state.thrower ? [1 - chance, chance] : [chance, 1 - chance],
    finish: finishChance(player, own),
    ...(chosen ? findRoute(player, own, chosen.field) : route),
    instead: chosen && { name, gain: chosen.gain },
  }
}

function choicesFor(players: Pair, state: LegState): AimChoice[] {
  const seen = seenBy(players, state)
  const [{ name: own }] = findRoute(seen[0], seen[1]).route
  const { own: chance, fields } = fieldAims(...seen)
  return fields.filter(({ name }) => !sameField(name, own)).map((one) => ({ name: one.name, gain: one.chance - chance }))
}

/** Odpowiada na wiadomości i trzyma przygotowanych graczy, dopóki nie każą mu ich zapomnieć. */
export function createLegEngine(reply: (message: LegReply) => void): (request: LegRequest) => void {
  const players = new Map<number, LegPlayer>()
  /** Numery graczy według profilu. */
  const numbers = new Map<string, number>()
  let last = 0

  function prepare(id: number, input: PlayerInput): LegReply {
    const profile = profileOf(input)
    const key = profileKey(profile)
    const known = numbers.get(key)
    if (known !== undefined) return { type: 'prepared', id, player: known, profile, timing: null }
    const { player, timing } = preparePlayer(profile)
    last += 1
    players.set(last, player)
    numbers.set(key, last)
    return { type: 'prepared', id, player: last, profile, timing }
  }

  function find(number: number): LegPlayer {
    const player = players.get(number)
    if (!player) throw new Error('gracz nie jest przygotowany')
    return player
  }

  return (request) => {
    if (request.type === 'forget') {
      for (const number of request.players) players.delete(number)
      for (const [key, number] of numbers) if (!players.has(number)) numbers.delete(key)
      return
    }
    const { id } = request
    try {
      if (request.type === 'prepare') return reply(prepare(id, request.player))
      const pair = [find(request.players[0]), find(request.players[1])] as const
      if (request.type === 'choices') reply({ type: 'choices', id, choices: choicesFor(pair, request.state) })
      else reply({ type: 'view', id, view: viewFor(pair, request.state, request.aim) })
    } catch (error) {
      reply({ type: 'error', id, message: error instanceof Error ? error.message : String(error) })
    }
  }
}
