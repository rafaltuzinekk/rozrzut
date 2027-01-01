// Strona głównego wątku dla obliczeń lega. Worker jest osobny od mapy, bo tamten kończy się po
// zmianie rzutów, a przygotowani gracze mają zostać do końca lega.
//
// Leg i wybór rywala korzystają z jednego Workera, ale każdy ma swój dostęp i pyta zawsze o swoją parę.
// Naraz liczy się jeden gracz i nic go nie przerywa, bo z Workerem zginęliby też gracze już policzeni.

import type { AimChoice, ChosenAim, LegReply, LegRequest, LegState, LegView, PlayerProfile, Players, PlayerTiming } from './legEngine'

export type LegWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>

/** Obaj gracze gotowi: użyte profile, żeby leg mógł je zapamiętać, i czas tych, których trzeba było policzyć. */
export interface Prepared {
  profiles: readonly [PlayerProfile, PlayerProfile]
  milliseconds: PlayerTiming[]
}

export interface Leg {
  /** Przygotowuje obu graczy przed legiem. null, gdy zastąpiło je następne z tego dostępu albo go zamknięto. */
  prepare(players: Players): Promise<Prepared | null>
  /** Szanse, droga i plan B dla stanu, także od wybranego celu. null, gdy w międzyczasie padło następne pytanie. */
  view(state: LegState, aim?: ChosenAim): Promise<LegView | null>
  /** Pola do zmiany celu w tym stanie. null, gdy w międzyczasie padło następne pytanie o listę. */
  choices(state: LegState): Promise<AimChoice[] | null>
  /** Zwalnia graczy. Worker kończy się, gdy żaden dostęp ich nie potrzebuje. */
  dispose(): void
}

interface Pending<T> {
  resolve(value: T | null): void
  reject(error: Error): void
}

type PreparedPlayer = Extract<LegReply, { type: 'prepared' }>

interface Preparing extends Pending<Prepared> {
  players: Players
  /** Gotowi gracze, po kolei. */
  done: PreparedPlayer[]
}

type Question = Pick<Extract<LegRequest, { type: 'view' }>, 'type' | 'state' | 'aim'> | Pick<Extract<LegRequest, { type: 'choices' }>, 'type' | 'state'>

interface Asking<T> extends Pending<T> {
  question: Question
  /** 0, dopóki pytanie czeka na przygotowanie graczy. */
  id: number
}

/** Co zostało do zrobienia dla lega albo dla wyboru rywala. */
interface Access {
  pair: readonly [number, number] | null
  preparing: Preparing | null
  viewing: Asking<LegView> | null
  choosing: Asking<AimChoice[]> | null
  /** Gracze, których Worker ma pamiętać: obecna para, a w trakcie zmiany także następna. */
  pinned: Set<number>
}

/** Tylu ostatnio używanych graczy Worker pamięta poza parami. */
const REMEMBERED = 2

const startWorker = (): LegWorker => new Worker(new URL('./leg.worker.ts', import.meta.url), { type: 'module' })
const notPrepared = () => new Error('leg nie jest przygotowany')

/** Dwa dostępy do jednego Workera. W kolejce pierwszeństwo ma leg. */
export function createLegs(start = startWorker): { game: Leg; lineup: Leg } {
  let worker: LegWorker | null = null
  let id = 0
  const accesses: Access[] = []
  /** Gracz, który się teraz liczy. */
  let busy: { id: number; access: Access; preparing: Preparing } | null = null
  /** Gracze w pamięci Workera, od najdawniej używanego. */
  const known = new Set<number>()

  function dropWorker(): void {
    if (worker) worker.onmessage = worker.onerror = null
    worker?.terminate()
    worker = busy = null
    known.clear()
  }

  /** Kończy wszystkie czekające pytania: bez błędu dostają null. */
  function settle(access: Access, error?: Error): void {
    const waiting = [access.preparing, access.viewing, access.choosing]
    access.pair = access.preparing = access.viewing = access.choosing = null
    for (const one of waiting) {
      if (error) one?.reject(error)
      else one?.resolve(null)
    }
  }

  function send(message: LegRequest): void {
    if (!worker) {
      worker = start()
      worker.onmessage = ({ data }: MessageEvent<LegReply>) => receive(data)
      worker.onerror = (event) => {
        dropWorker()
        const error = new Error((event as ErrorEvent).message || 'Worker nie wystartował')
        for (const access of accesses) {
          access.pinned.clear()
          settle(access, error)
        }
      }
    }
    worker.postMessage(message)
  }

  /** Zaczyna liczyć następnego gracza, jeśli żaden się teraz nie liczy. */
  function next(): void {
    const access = busy ? undefined : accesses.find(({ preparing }) => preparing)
    if (!access?.preparing) return
    const { preparing } = access
    id += 1
    busy = { id, access, preparing }
    send({ type: 'prepare', id, player: preparing.players[preparing.done.length] })
  }

  /** Pytanie zadane w trakcie przygotowania czeka na parę. */
  function ask<T>({ pair }: Access, asking: Asking<T> | null): void {
    if (!pair || !asking) return
    id += 1
    asking.id = id
    send({ ...asking.question, id, players: pair })
  }

  /** Gdy pytanie o gracza jest w drodze, Worker nie może go zapomnieć, więc wtedy czekamy na odpowiedź. */
  function forgetOld(): void {
    if (busy) return
    const free = [...known].filter((number) => !accesses.some(({ pinned }) => pinned.has(number)))
    const old = free.slice(0, -REMEMBERED)
    if (!old.length) return
    for (const number of old) known.delete(number)
    send({ type: 'forget', players: old })
  }

  function finishPlayer(access: Access, preparing: Preparing, reply: LegReply): void {
    if (reply.type === 'error') {
      access.preparing = null
      access.pinned.clear()
      preparing.reject(new Error(reply.message))
      access.viewing?.reject(notPrepared())
      access.choosing?.reject(notPrepared())
      access.viewing = access.choosing = null
    } else if (reply.type === 'prepared') {
      const { players, done } = preparing
      done.push(reply)
      access.pinned.add(reply.player)
      if (players.length > done.length && players[0] !== players[1]) return
      // Ten sam obiekt u obu graczy to duch, więc drugi raz o niego nie pytamy.
      const [first, second = first] = done
      access.pair = [first.player, second.player]
      access.pinned = new Set(access.pair)
      access.preparing = null
      preparing.resolve({
        profiles: [first.profile, second.profile],
        milliseconds: done.flatMap(({ timing }) => timing ?? []),
      })
      ask(access, access.viewing)
      ask(access, access.choosing)
    }
  }

  function receive(reply: LegReply): void {
    if (busy?.id === reply.id) {
      const { access, preparing } = busy
      busy = null
      if (reply.type === 'prepared') {
        known.delete(reply.player)
        known.add(reply.player)
      }
      // Wynik dla wyboru, który już się zmienił, zostaje tylko w pamięci Workera.
      if (access.preparing === preparing) finishPlayer(access, preparing, reply)
      forgetOld()
      next()
      return
    }
    // Odpowiedź na pytanie, które zastąpiło następne, nie pasuje do żadnego.
    for (const access of accesses) {
      const { viewing, choosing } = access
      if (viewing?.id === reply.id) {
        access.viewing = null
        if (reply.type === 'view') viewing.resolve(reply.view)
        else if (reply.type === 'error') viewing.reject(new Error(reply.message))
      } else if (choosing?.id === reply.id) {
        access.choosing = null
        if (reply.type === 'choices') choosing.resolve(reply.choices)
        else if (reply.type === 'error') choosing.reject(new Error(reply.message))
      }
    }
  }

  function open(): Leg {
    const access: Access = { pair: null, preparing: null, viewing: null, choosing: null, pinned: new Set() }
    accesses.push(access)
    return {
      prepare(players) {
        settle(access)
        return new Promise((resolve, reject) => {
          access.preparing = { players, done: [], resolve, reject }
          next()
        })
      },
      view(state, aim) {
        if (!access.pair && !access.preparing) return Promise.reject(notPrepared())
        access.viewing?.resolve(null)
        return new Promise((resolve, reject) => {
          access.viewing = { question: { type: 'view', state, aim }, id: 0, resolve, reject }
          ask(access, access.viewing)
        })
      },
      choices(state) {
        if (!access.pair && !access.preparing) return Promise.reject(notPrepared())
        access.choosing?.resolve(null)
        return new Promise((resolve, reject) => {
          access.choosing = { question: { type: 'choices', state }, id: 0, resolve, reject }
          ask(access, access.choosing)
        })
      },
      dispose() {
        settle(access)
        access.pinned.clear()
        if (accesses.some(({ pair, preparing }) => pair ?? preparing)) forgetOld()
        else dropWorker()
      },
    }
  }
  return { game: open(), lineup: open() }
}

/** Jeden dostęp z własnym Workerem. */
export const createLeg = (start = startWorker): Leg => createLegs(start).game
