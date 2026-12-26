// Jedne obliczenia dla obu ekranów, profilu i mapy, gracza i przykładu. Żyją poza Reactem, więc przejście
// między ekranami ani powrót niczego nie liczy od nowa.

import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react'
import { type AimingState, contentKey, createAiming } from '../engine/aiming'
import type { Point } from '../engine/board'
import type { Series } from '../engine/throws'
import { onSaved } from '../series/useSeries'

const IDLE: AimingState = { status: 'computing', estimate: null }

let state: AimingState = IDLE
/** Rzuty, których dotyczy state, jako contentKey. */
let stateKey: string | null = null
let shown = false
const listeners = new Set<() => void>()

function publish(next: AimingState): void {
  state = next
  for (const listener of listeners) listener()
}

const aiming = createAiming(publish)

export const aimingState = () => state

const stateFor = (key: string | null) => (key === stateKey ? state : IDLE)

/** Stan dla tych rzutów. Wynik innych, np. z przykładu, wygląda jak brak wyniku. */
export const aimingStateFor = (series: readonly Series[] | null) => stateFor(series && contentKey(series))

/** Liczy dla tych rzutów. Te same rzuty co ostatnio to tylko zmiana wyniku. */
export function showAiming(series: readonly Series[], score: number): void {
  shown = true
  stateKey = contentKey(series)
  aiming.request(series, score)
}

/** Ekrany się zamknęły: przerywa liczenie, a gotowy wynik zostaje na powrót. */
export function leaveAiming(): void {
  shown = false
  aiming.stop()
}

// Po zmianie rzutów stary wynik jest nieaktualny. Rzucanie nie ma więc trzymać w pamięci Workera i mapy.
onSaved(() => {
  if (shown) return
  aiming.dispose()
  state = IDLE
  stateKey = null
})

export const placeAt = (point: Point) => aiming.placeAt(point)

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Stan obliczeń dla tych rzutów. null, dopóki rzuty się nie wczytają. */
export function useAiming(series: readonly Series[] | null, score: number): AimingState {
  const key = useMemo(() => series && contentKey(series), [series])
  // Przed narysowaniem ekranu, żeby gotowy wynik było widać od pierwszej klatki.
  useLayoutEffect(() => {
    if (series) showAiming(series, score)
  }, [series, score])
  useLayoutEffect(() => leaveAiming, [])
  return useSyncExternalStore(subscribe, () => stateFor(key))
}
