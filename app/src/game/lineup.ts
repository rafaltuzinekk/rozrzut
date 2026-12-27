// Przygotowanie lega przed startem: liczy obu graczy w tle, podaje szansę gracza i zaczyna lega, gdy wszystko
// jest gotowe. Służy wyborowi rywala i rewanżowi. Reguły są w docs/SPEC.md, sekcja „Ekrany gry”.

import { contentKey } from '../engine/aiming'
import type { Point } from '../engine/board'
import type { Leg } from '../engine/leg'
import type { LegState, PlayerProfile } from '../engine/legEngine'
import { START_SCORE } from '../engine/strategy'
import type { Series } from '../engine/throws'
import type { Game } from './game'
import { type Rival, sameRival } from './legs'
import type { Side } from './rules'
import { playersOf } from './simulate'

export interface Choice {
  series: readonly Series[]
  rival: Rival
}

export interface LineupState {
  status: 'idle' | 'computing' | 'ready' | 'failed'
  /** Szansa gracza na lega, gdy zaczyna on albo rywal. null, dopóki się liczy. */
  chances: Readonly<Record<Side, number>> | null
  /** Gracz, a więc i Duch: najlepszy cel przy 501 i profil. */
  player: { aim: Point; profile: PlayerProfile } | null
  /** Start naciśnięty: leg zacznie się sam, gdy skończą się obliczenia. */
  starting: boolean
  /** Dlaczego status to failed. */
  error: unknown
}

export interface Lineup {
  state(): LineupState
  subscribe(listener: () => void): () => void
  /** Liczy dla tego wyboru. Ten sam co poprzednio niczego nie zmienia, a inny odwołuje czekający start. */
  choose(choice: Choice): void
  /**
   * Zaczyna lega z tym wyborem, a jeśli obliczenia jeszcze trwają, to po nich. false, gdy start odwołano albo
   * obliczenia zawiodły. Błąd zapisu odrzuca obietnicę.
   */
  start(starts: Side, replaces: string | null): Promise<boolean>
  /** Odwołuje czekający start. */
  cancel(): void
  /** Po awarii obliczeń. */
  retry(): void
  close(): void
}

const IDLE: LineupState = { status: 'idle', chances: null, player: null, starting: false, error: null }

const opening = (thrower: 0 | 1): LegState => ({
  thrower, scores: [START_SCORE, START_SCORE], remaining: START_SCORE, darts: 3,
})

export function createLineup(leg: Leg, game: Pick<Game, 'start'>): Lineup {
  let state = IDLE
  const listeners = new Set<() => void>()
  let choice: Choice | null = null
  /** Rośnie przy każdym wyborze i wyjściu. Wyniki poprzednich przepadają. */
  let session = 0
  /** Rośnie przy każdym starcie i odwołaniu. */
  let starts = 0
  /** Czy obliczenia obecnego wyboru się udały. Nigdy nie kończy się błędem. */
  let ready: Promise<boolean> = Promise.resolve(false)

  function publish(change: Partial<LineupState>): void {
    state = { ...state, ...change }
    for (const listener of listeners) listener()
  }

  async function compute({ series, rival }: Choice, mine: number): Promise<boolean> {
    try {
      const done = await leg.prepare(playersOf(series, rival))
      const player = done && (await leg.view(opening(0)))
      const other = player && (await leg.view(opening(1)))
      if (mine !== session || !done || !player || !other) return false
      publish({
        status: 'ready',
        chances: { player: player.chances[0], rival: other.chances[0] },
        player: { aim: player.route[0].point, profile: done.profiles[0] },
      })
      return true
    } catch (error) {
      if (mine === session) publish({ status: 'failed', error })
      return false
    }
  }

  function begin(next: Choice): void {
    choice = next
    session += 1
    starts += 1
    publish({ ...IDLE, status: 'computing' })
    ready = compute(next, session)
  }

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    choose(next) {
      const same = choice && sameRival(choice.rival, next.rival) && contentKey(choice.series) === contentKey(next.series)
      if (!same || state.status === 'failed') begin(next)
    },
    async start(side, replaces) {
      if (!choice || state.starting) return false
      const { series, rival } = choice
      starts += 1
      const mine = starts
      publish({ starting: true })
      try {
        if (!(await ready) || mine !== starts) return false
        return await game.start({ series, rival, starts: side, replaces })
      } finally {
        if (mine === starts) publish({ starting: false })
      }
    },
    cancel() {
      if (!state.starting) return
      starts += 1
      publish({ starting: false })
    },
    retry() {
      if (choice && state.status === 'failed') begin(choice)
    },
    close() {
      choice = null
      session += 1
      starts += 1
      leg.dispose()
      publish(IDLE)
    },
  }
}
