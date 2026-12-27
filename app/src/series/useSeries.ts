// Serie z bazy dla ekranów. Po każdej zmianie, także w innej karcie, ekrany dostają aktualny stan.

import { useSyncExternalStore } from 'react'
import type { Series, Throw } from '../engine/throws'
import type { StoredSeries } from './series'
import * as store from './store'

interface Snapshot {
  /** null, zanim baza odpowie. */
  all: readonly StoredSeries[] | null
  /** Błąd ostatniego odczytu. */
  error: unknown
}

let snapshot: Snapshot = { all: null, error: null }
const listeners = new Set<() => void>()
const savedListeners = new Set<() => void>()
const otherTabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('rozrzut')

function publish(next: Snapshot): void {
  snapshot = next
  for (const listener of listeners) listener()
}

async function reload(): Promise<void> {
  try {
    publish({ all: await store.readSeries(), error: null })
  } catch (error) {
    publish({ all: snapshot.all, error })
  }
}

function onReturn(): void {
  if (document.visibilityState === 'visible') void reload()
}

function subscribe(listener: () => void): () => void {
  if (!listeners.size) {
    otherTabs?.addEventListener('message', reload)
    document.addEventListener('visibilitychange', onReturn)
    void reload()
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    otherTabs?.removeEventListener('message', reload)
    document.removeEventListener('visibilitychange', onReturn)
  }
}

/** Wykonuje zmianę w bazie, a potem odświeża ekrany w tej i w innych kartach. */
export async function change<T>(action: Promise<T>): Promise<T> {
  try {
    const result = await action
    otherTabs?.postMessage('zmiana')
    for (const listener of savedListeners) listener()
    return result
  } finally {
    // Także po błędzie, bo jego przyczyną bywa zmiana w innej karcie.
    await reload()
  }
}

/** Woła listener po każdej zmianie zapisanych rzutów w tej karcie. */
export const onSaved = (listener: () => void) => void savedListeners.add(listener)

export const useSeries = () => useSyncExternalStore(subscribe, () => snapshot)

export const addThrow = (series: { id: string; target: string }, one: Throw, isNew: boolean) =>
  change(store.saveThrow(series, one, isNew))
export const undoThrow = (id: string, seen: Throw) => change(store.undoThrow(id, seen))
export const deleteSeries = (id: string) => change(store.deleteSeries(id))
export const importSeries = (file: readonly Series[]) => change(store.importSeries(file))
