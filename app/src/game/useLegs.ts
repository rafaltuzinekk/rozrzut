// Legi z bazy dla ekranów: przerwany leg, bilans i kto zaczyna. Lotka ich nie odświeża, bo trwającego lega
// prowadzi gra, a te liczby zmieniają się dopiero po jego końcu albo cofnięciu.

import { useSyncExternalStore } from 'react'
import type { StoredLeg } from './legs'
import { readLegs, watchLegs } from './store'

export interface Legs {
  /** null, zanim baza odpowie. */
  all: readonly StoredLeg[] | null
  /** Błąd ostatniego odczytu. */
  error: unknown
}

const UNREAD: Legs = { all: null, error: null }

let snapshot = UNREAD
const listeners = new Set<() => void>()
let stopWatching: (() => void) | null = null

function publish(next: Legs): void {
  snapshot = next
  for (const listener of listeners) listener()
}

export async function reloadLegs(): Promise<void> {
  try {
    publish({ all: await readLegs(), error: null })
  } catch (error) {
    publish({ all: snapshot.all, error })
  }
}

/** Po wyjściu z gry stare legi są nieaktualne, więc następny ekran czeka na odczyt. */
export const forgetLegs = () => publish(UNREAD)

function subscribe(listener: () => void): () => void {
  if (!listeners.size) {
    stopWatching = watchLegs(() => void reloadLegs())
    void reloadLegs()
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) stopWatching?.()
  }
}

export const useLegs = () => useSyncExternalStore(subscribe, () => snapshot)
