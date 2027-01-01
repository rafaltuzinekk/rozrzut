// Do testów gry: baza w pamięci, Worker z prawdziwymi obliczeniami w tym samym wątku i granie lega.

import { expect } from 'vitest'
import type { LegWorker } from '../engine/leg'
import { createLegEngine, type LegReply, type LegRequest, type PlayerProfile, type PlayerTiming } from '../engine/legEngine'
import { PLAYERS } from '../legCases'
import { type Game, type GameStore, simulatedMark } from './game'
import { type LegDart, type Rival, type StoredLeg, withDart, withoutLastDart } from './legs'
import type { Side } from './rules'
import { LegGoneError, LegOpenError } from './store'

/** Baza w pamięci z tymi samymi regułami. gate pozwala zatrzymać zapis, a fail go popsuć. */
export class MemoryStore implements GameStore {
  legs = new Map<string, StoredLeg>()
  fail: Error | null = null
  gate: Promise<void> | null = null
  writes = 0
  private listeners = new Set<() => void>()

  private open = () => [...this.legs.values()].find(({ open }) => open)
  private async write<T>(work: () => T): Promise<T> {
    this.writes += 1
    await this.gate
    if (this.fail) throw this.fail
    return work()
  }
  private stored(id: string): StoredLeg {
    const leg = this.legs.get(id)
    if (!leg) throw new LegGoneError()
    return leg
  }
  readLeg = async (id: string) => this.legs.get(id)
  startLeg = (leg: StoredLeg, replaces: string | null) =>
    this.write(() => {
      const unfinished = this.open()
      if (unfinished && unfinished.id !== replaces) throw new LegOpenError()
      if (unfinished) this.legs.delete(unfinished.id)
      this.legs.set(leg.id, leg)
      return leg
    })
  saveDart = (id: string, index: number, dart: LegDart, seen: string) =>
    this.write(() => {
      const leg = withDart(this.stored(id), index, dart, seen)
      this.legs.set(id, leg)
      return leg
    })
  undoDart = (id: string, index: number, seen: LegDart) =>
    this.write(() => {
      const leg = withoutLastDart(this.stored(id), index, seen, new Date())
      const unfinished = this.open()
      if (unfinished && unfinished.id !== id) throw new LegOpenError()
      this.legs.set(id, leg)
      return leg
    })
  watchLegs = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  /** Zmiana z drugiej karty. */
  announce = () => this.listeners.forEach((listener) => listener())
  get watching() {
    return this.listeners.size
  }
}

// Ten sam gracz liczy się raz na cały plik testów, a każdy Worker i tak zachowuje się jak nowy.
const replies: LegReply[] = []
const engine = createLegEngine((message) => replies.push(message))
const timings = new Map<number, PlayerTiming>()

export class EngineWorker implements LegWorker {
  onmessage: LegWorker['onmessage'] = null
  onerror: LegWorker['onerror'] = null
  terminated = false
  /** Odpowiedzi zatrzymane przez test. */
  held: (() => void)[] | null
  asked: LegRequest[] = []
  /** Ilu graczy policzył, bez wziętych z pamięci. */
  computed = 0
  /** Numer gracza w tym Workerze i we wspólnych obliczeniach. */
  private numbers = new Map<number, number>()

  constructor(hold = false) {
    this.held = hold ? [] : null
  }

  private reply(request: Exclude<LegRequest, { type: 'forget' }>): LegReply {
    if (request.type !== 'prepare') {
      const [first, second] = request.players.map((number) => this.numbers.get(number) ?? 0)
      engine({ ...request, players: [first, second] })
      return replies.pop()!
    }
    engine(request)
    const reply = replies.pop()!
    if (reply.type !== 'prepared') return reply
    if (reply.timing) timings.set(reply.player, reply.timing)
    const known = [...this.numbers].find(([, shared]) => shared === reply.player)
    if (known) return { ...reply, player: known[0], timing: null }
    this.computed += 1
    this.numbers.set(this.computed, reply.player)
    return { ...reply, player: this.computed, timing: timings.get(reply.player)! }
  }

  postMessage(request: LegRequest) {
    this.asked.push(request)
    if (request.type === 'forget') return request.players.forEach((number) => this.numbers.delete(number))
    const data = this.reply(request)
    const send = () => {
      if (!this.terminated) this.onmessage?.call(this as unknown as Worker, { data } as MessageEvent)
    }
    if (this.held) this.held.push(send)
    else queueMicrotask(send)
  }
  terminate() {
    this.terminated = true
  }
  release() {
    const waiting = this.held ?? []
    this.held = null
    waiting.forEach((send) => send())
  }
  crash(message = 'awaria') {
    this.onerror!.call(this as unknown as Worker, { message } as ErrorEvent)
  }
}

/** Świeży leg autora z rywalem 20 mm, tak jakby właśnie wrócił po ponownym otwarciu aplikacji. */
export const savedLeg = ({
  starts = 'player' as Side,
  profile = PLAYERS.author as PlayerProfile,
  seed = 7,
  rival = { kind: 'level', sd: 20 } as Rival,
} = {}): StoredLeg => ({
  id: 'leg', start: '2026-12-27T17:00:00.000Z', updated: '2026-12-27T17:00:00.000Z', starts,
  rival, darts: [], play: { seed, profile }, open: 1,
})

/** Czeka, aż ekran ma komplet danych. */
export async function settled(game: Game): Promise<void> {
  for (let i = 0; i < 1000; i++) {
    const { status, view } = game.state()
    if (status === 'finished' || status === 'failed' || status === 'gone' || view) return
    await null
  }
  throw new Error('gra nie skończyła liczyć')
}

/** Jedna lotka tego, czyja jest kolej. Za gracza też rzuca symulacja, jak w pokazie. */
export async function step(game: Game): Promise<void> {
  await settled(game)
  const { leg, position, view } = game.state()
  const done = position!.side === 'player' ? await game.mark(simulatedMark(leg!, position!, view!)) : await game.throwRival()
  expect(done).toBe(true)
}
export async function play(game: Game, until = Infinity): Promise<void> {
  while (game.state().status !== 'finished' && game.state().leg!.darts.length < until) {
    await step(game)
    await settled(game)
  }
}
/** Lotki bez chwili zapisu. */
export const thrown = (game: Game) => game.state().leg!.darts.map(({ time: _, ...dart }) => dart)
/** Wszystko, co widać, bez chwil. */
export const seen = (game: Game) => {
  const { status, position, view, canUndo } = game.state()
  return { status, position, view, canUndo, darts: thrown(game) }
}
