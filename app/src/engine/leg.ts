// Strona głównego wątku dla obliczeń lega. Worker jest osobny od mapy, bo tamten kończy się po
// zmianie rzutów, a przygotowani gracze mają zostać do końca lega.

import type { LegReply, LegRequest, LegState, LegView, Players, Prepared } from './legEngine'

export type LegWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>

export interface Leg {
  /** Przygotowuje obu graczy przed legiem. null, gdy zastąpiło je następne albo leg zamknięto. */
  prepare(players: Players): Promise<Prepared | null>
  /** Szanse, droga i plan B dla stanu. null, gdy w międzyczasie padło następne pytanie. */
  view(state: LegState): Promise<LegView | null>
  /** Kończy Workera i zwalnia jego pamięć. */
  dispose(): void
}

interface Pending<T> {
  id: number
  resolve(value: T | null): void
  reject(error: Error): void
}

const startWorker = (): LegWorker => new Worker(new URL('./leg.worker.ts', import.meta.url), { type: 'module' })

export function createLeg(start = startWorker): Leg {
  let worker: LegWorker | null = null
  let id = 0
  let preparing: Pending<Prepared> | null = null
  let viewing: Pending<LegView> | null = null

  function dropWorker(): void {
    if (worker) worker.onmessage = worker.onerror = null
    worker?.terminate()
    worker = null
  }

  /** Kończy oba czekające pytania: bez błędu dostają null. */
  function settle(error?: Error): void {
    const waiting = [preparing, viewing]
    preparing = viewing = null
    for (const one of waiting) {
      if (error) one?.reject(error)
      else one?.resolve(null)
    }
  }

  function receive(reply: LegReply): void {
    // Odpowiedź na pytanie, które zastąpiło następne, nie pasuje do żadnego.
    if (preparing?.id === reply.id) {
      const { resolve, reject } = preparing
      preparing = null
      if (reply.type === 'prepared') resolve({ profiles: reply.profiles, milliseconds: reply.milliseconds })
      else if (reply.type === 'error') reject(new Error(reply.message))
    } else if (viewing?.id === reply.id) {
      const { resolve, reject } = viewing
      viewing = null
      if (reply.type === 'view') resolve(reply.view)
      else if (reply.type === 'error') reject(new Error(reply.message))
    }
  }

  function send(message: LegRequest): void {
    if (!worker) {
      worker = start()
      worker.onmessage = ({ data }: MessageEvent<LegReply>) => receive(data)
      worker.onerror = (event) => {
        dropWorker()
        settle(new Error((event as ErrorEvent).message || 'Worker nie wystartował'))
      }
    }
    worker.postMessage(message)
  }

  return {
    prepare(players) {
      // Zajęty Worker nie odbiera wiadomości, więc zamiast czekać, zaczynamy w nowym.
      if (preparing) dropWorker()
      settle()
      return new Promise((resolve, reject) => {
        id += 1
        preparing = { id, resolve, reject }
        send({ type: 'prepare', id, players })
      })
    },
    view(state) {
      if (!worker) return Promise.reject(new Error('leg nie jest przygotowany'))
      viewing?.resolve(null)
      return new Promise((resolve, reject) => {
        id += 1
        viewing = { id, resolve, reject }
        send({ type: 'view', id, state })
      })
    },
    dispose() {
      dropWorker()
      settle()
    },
  }
}
