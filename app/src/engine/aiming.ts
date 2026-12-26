// Strona głównego wątku dla obliczeń profilu i mapy.
//
// Worker powstaje dopiero przy request, czyli gdy ekran profilu albo mapy czegoś potrzebuje. Samo
// zapisywanie lotek niczego nie liczy, żeby nie zużywać baterii.

import type { Advice, Aim } from './aimMap'
import type { AimingReply, AimingRequest, Outcome } from './aimingEngine'
import type { Point } from './board'
import type { Estimate } from './estimate'
import type { Series } from './throws'

export type AimingState =
  /** Trwa liczenie. estimate jest, gdy sam profil jest już gotowy. */
  | { status: 'computing'; estimate: Estimate | null }
  | Outcome
  /** estimate jest, gdy profil był już policzony. */
  | { status: 'error'; message: string; estimate?: Estimate }

export type AimingWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>

export interface Aiming {
  /** Liczy dla tych serii. Te same serie co ostatnio to tylko zmiana wyniku. */
  request(series: readonly Series[], score: number): void
  /** Zmienia wynik na początku podejścia. W trakcie liczenia czeka, a liczy się ostatni. */
  setScore(score: number): void
  /** Wartość w dotkniętym miejscu albo null, gdy mapa się w międzyczasie zmieniła. */
  placeAt(point: Point): Promise<Aim | null>
  /** Ekran znika. Przerywa liczenie, a gotowy wynik zostaje na powrót. */
  stop(): void
  /** Kończy Workera i zwalnia jego pamięć. */
  dispose(): void
}

const startWorker = (): AimingWorker =>
  new Worker(new URL('./aiming.worker.ts', import.meta.url), { type: 'module' })

/** Zmienia się po każdej zmianie serii, a nie po samym odczycie z bazy. */
export const contentKey = (series: readonly Series[]) =>
  JSON.stringify(series.map(({ id, target, updated, throws }) => [id, target, updated, throws.length]))

export function createAiming(onState: (state: AimingState) => void, start = startWorker): Aiming {
  let worker: AimingWorker | null = null
  let id = 0
  let key: string | null = null
  let score = 0
  /** Na co czeka Worker: obliczenia od nowa, zmiana wyniku albo nic. */
  let waiting: 'series' | 'score' | null = null
  let ready: Extract<Outcome, { status: 'ready' }> | null = null
  /** Ostatni wynik bez mapy. */
  let withoutMap: Outcome | null = null
  let estimate: Estimate | null = null
  const places = new Map<number, (place: Aim | null) => void>()

  function dropPlaces(): void {
    for (const settle of places.values()) settle(null)
    places.clear()
  }

  function dropWorker(): void {
    if (worker) worker.onmessage = worker.onerror = null
    worker?.terminate()
    worker = waiting = ready = withoutMap = estimate = key = null
    dropPlaces()
  }

  function send(message: AimingRequest): void {
    if (!worker) {
      worker = start()
      worker.onmessage = ({ data }: MessageEvent<AimingReply>) => receive(data)
      worker.onerror = (event) => fail((event as ErrorEvent).message || 'Worker nie wystartował')
    }
    worker.postMessage(message)
  }

  function fail(message: string): void {
    const known = estimate
    dropWorker()
    onState(known ? { status: 'error', message, estimate: known } : { status: 'error', message })
  }

  function askForScore(): void {
    waiting = 'score'
    id += 1
    dropPlaces()
    send({ type: 'score', id, score })
  }

  /** Pokazuje wynik albo, gdy gracz w międzyczasie zmienił wynik, prosi o mapę dla nowego. */
  function show(outcome: Extract<Outcome, { status: 'ready' }>, advice: Advice): void {
    ready = { ...outcome, advice }
    if (advice.score === score) onState(ready)
    else askForScore()
  }

  function receive(reply: AimingReply): void {
    const settle = places.get(reply.id)
    if (settle) {
      places.delete(reply.id)
      return settle(reply.type === 'place' ? reply.place : null)
    }
    // Spóźniona odpowiedź na poprzednie pytanie.
    if (reply.id !== id || !waiting || reply.type === 'place') return
    if (reply.type === 'error') return fail(reply.message)
    if (reply.type === 'estimate') {
      estimate = reply.estimate
      return onState({ status: 'computing', estimate })
    }
    waiting = null
    if (reply.type === 'advice') return show(ready!, reply.advice)
    const { outcome } = reply
    estimate = outcome.estimate
    if (outcome.status === 'ready') return show(outcome, outcome.advice)
    withoutMap = outcome
    onState(outcome)
  }

  function setScore(next: number): void {
    score = next
    // Bez mapy albo w trakcie liczenia wystarczy zapamiętać wynik: sprawdzi go show.
    if (waiting || !ready) return
    if (ready.advice.score === score) onState(ready)
    else askForScore()
  }

  return {
    request(series, next) {
      const nextKey = contentKey(series)
      if (nextKey === key && withoutMap) return onState(withoutMap)
      if (nextKey === key && (waiting || ready)) return setScore(next)
      // Zajęty Worker nie odbiera wiadomości, więc zamiast czekać, zaczynamy w nowym.
      if (waiting) dropWorker()
      dropPlaces()
      key = nextKey
      score = next
      ready = withoutMap = estimate = null
      waiting = 'series'
      id += 1
      onState({ status: 'computing', estimate: null })
      send({ type: 'series', id, series, score })
    },
    setScore,
    placeAt(point) {
      if (!ready || waiting) return Promise.resolve(null)
      return new Promise((resolve) => {
        id += 1
        places.set(id, resolve)
        send({ type: 'place', id, score, point })
      })
    },
    stop() {
      // Zmiana wyniku trwa milisekundy, a przerwanie jej skasowałoby gotowy profil i mapę.
      if (waiting === 'series') dropWorker()
    },
    dispose: dropWorker,
  }
}
