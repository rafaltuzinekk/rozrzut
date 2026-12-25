// Obliczenia ekranów profilu i mapy, w kolejności: profil, strategia, mapa. Działa w Web Workerze
// (aiming.worker.ts), a stroną głównego wątku jest aiming.ts.

import { type Advice, type Aim, adviceFor, type MapModel, placeName, prepareMap, valueAt } from './aimMap'
import type { Point } from './board'
import { type Estimate, estimateProfile, mapTargets } from './estimate'
import { bestStrategy, isTooNarrow, smallestSpread } from './strategy'
import type { Series } from './throws'

/** Od tylu lotek profil jest wstępny, podstawowy i dokładny. */
export const STAGES = { initial: 15, basic: 30, full: 99 } as const
export type Stage = keyof typeof STAGES

/** Czas części obliczeń w ms. */
export interface Timing {
  profile: number
  strategy: number
  map: number
}

/**
 * Wynik dla ekranu. Stany bez mapy sprawdzamy w tej kolejności (SPEC, „Czego brakuje do mapy”).
 *
 * estimate.n to lotki do profilu: bez odbitych i bez celów, które profilu nie mają.
 */
export type Outcome =
  /** Nie ma żadnej lotki do profilu. */
  | { status: 'empty'; estimate: Estimate }
  /** Mniej niż 15 lotek. missing to liczba brakujących. */
  | { status: 'few'; estimate: Estimate; missing: number }
  /** W żadnym celu nie ma 2 lotek z pozycją. */
  | { status: 'noSpread'; estimate: Estimate }
  /** Rozrzut za mały na mapę. smallest to najmniejszy w dowolnym kierunku, w mm. */
  | { status: 'narrow'; estimate: Estimate; stage: Stage; smallest: number }
  | { status: 'ready'; estimate: Estimate; stage: Stage; advice: Advice; milliseconds: Timing }

export type AimingRequest =
  | { type: 'series'; id: number; series: readonly Series[]; score: number }
  | { type: 'score'; id: number; score: number }
  | { type: 'place'; id: number; score: number; point: Point }

export type AimingReply =
  /** Profil przed mapą: jest po ułamku czasu całości. */
  | { type: 'estimate'; id: number; estimate: Estimate }
  | { type: 'outcome'; id: number; outcome: Outcome }
  | { type: 'advice'; id: number; advice: Advice }
  | { type: 'place'; id: number; place: Aim }
  | { type: 'error'; id: number; message: string }

export function stageOf(n: number): Stage | null {
  if (n >= STAGES.full) return 'full'
  if (n >= STAGES.basic) return 'basic'
  return n >= STAGES.initial ? 'initial' : null
}

/** Odpowiada na wiadomości i trzyma model ostatniego profilu, żeby zmiana wyniku była szybka. */
export function createEngine(reply: (message: AimingReply) => void): (request: AimingRequest) => void {
  let model: MapModel | null = null

  function compute(id: number, series: readonly Series[], score: number): Outcome {
    model = null
    const begin = performance.now()
    const estimate = estimateProfile(series)
    const profile = performance.now() - begin
    const { n, cautious } = estimate
    if (!n) return { status: 'empty', estimate }
    const stage = stageOf(n)
    if (!stage) return { status: 'few', estimate, missing: STAGES.initial - n }
    if (!cautious) return { status: 'noSpread', estimate }
    const targets = mapTargets(estimate)
    const smallest = smallestSpread(cautious, targets)
    if (isTooNarrow(smallest)) return { status: 'narrow', estimate, stage, smallest }

    reply({ type: 'estimate', id, estimate })
    const middle = performance.now()
    const solution = bestStrategy(cautious, targets)
    const strategy = performance.now() - middle
    model = prepareMap(cautious, targets, solution)
    const advice = adviceFor(model, score)
    const map = performance.now() - middle - strategy
    return { status: 'ready', estimate, stage, advice, milliseconds: { profile, strategy, map } }
  }

  function current(): MapModel {
    if (!model) throw new Error('nie ma jeszcze mapy')
    return model
  }

  return (request) => {
    const { id } = request
    try {
      if (request.type === 'series') {
        reply({ type: 'outcome', id, outcome: compute(id, request.series, request.score) })
      } else if (request.type === 'score') {
        reply({ type: 'advice', id, advice: adviceFor(current(), request.score) })
      } else {
        const { score, point } = request
        reply({ type: 'place', id, place: { point, name: placeName(point), value: valueAt(current(), score, point) } })
      }
    } catch (error) {
      reply({ type: 'error', id, message: error instanceof Error ? error.message : String(error) })
    }
  }
}
