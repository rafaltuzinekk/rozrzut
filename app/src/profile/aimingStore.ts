// Jedne obliczenia dla obu ekranów, profilu i mapy, gracza i przykładu. Żyją poza Reactem, więc przejście
// między ekranami ani powrót niczego nie liczy od nowa.

import { useLayoutEffect, useSyncExternalStore } from 'react'
import { type AimingState, createAiming } from '../engine/aiming'
import type { Point } from '../engine/board'
import type { Series } from '../engine/throws'
import { onSaved } from '../series/useSeries'

const IDLE: AimingState = { status: 'computing', estimate: null }

let state: AimingState = IDLE
let shown = false
const listeners = new Set<() => void>()

function publish(next: AimingState): void {
  state = next
  for (const listener of listeners) listener()
}

const aiming = createAiming(publish)

export const aimingState = () => state

/** Liczy dla tych rzutów. Te same rzuty co ostatnio to tylko zmiana wyniku. */
export function showAiming(series: readonly Series[], score: number): void {
  shown = true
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
})

export const placeAt = (point: Point) => aiming.placeAt(point)

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Stan obliczeń dla tych rzutów. null, dopóki rzuty się nie wczytają. */
export function useAiming(series: readonly Series[] | null, score: number): AimingState {
  // Przed narysowaniem ekranu, żeby ani przez chwilę nie było widać liczb z innych rzutów.
  useLayoutEffect(() => {
    if (series) showAiming(series, score)
  }, [series, score])
  useLayoutEffect(() => leaveAiming, [])
  return useSyncExternalStore(subscribe, aimingState)
}
