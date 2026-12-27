// Legi w IndexedDB. Każda lotka to jedna transakcja, która czyta aktualny stan i go poprawia. Reguły są
// w docs/SPEC.md, sekcja „Gra”.

import { run } from '../database'
import { type LegDart, type StoredLeg, withDart, withoutLastDart } from './legs'

/** Lega usunięto, np. w drugiej karcie zaczął się nowy. */
export class LegGoneError extends Error {}

/** Trwa inny leg niż ten, na którego usunięcie zgodził się gracz. */
export class LegOpenError extends Error {}

const otherTabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('rozrzut-legi')

/** Mówi innym kartom, że legi się zmieniły. */
export const announceLegs = () => otherTabs?.postMessage('zmiana')

/** Woła listener po zmianie legów w innej karcie i po powrocie do aplikacji. Zwraca funkcję, która to kończy. */
export function watchLegs(listener: () => void): () => void {
  const onReturn = () => {
    if (document.visibilityState === 'visible') listener()
  }
  otherTabs?.addEventListener('message', listener)
  document.addEventListener('visibilitychange', onReturn)
  return () => {
    otherTabs?.removeEventListener('message', listener)
    document.removeEventListener('visibilitychange', onReturn)
  }
}

async function change<T>(action: Promise<T>): Promise<T> {
  const result = await action
  announceLegs()
  return result
}

export const readLegs = () => run<StoredLeg[]>('legs', 'readonly', ({ store, read }, done) => read(store('legs').getAll(), done))

export const readLeg = (id: string) =>
  run<StoredLeg | undefined>('legs', 'readonly', ({ store, read }, done) => read(store('legs').get(id), done))

export const readOpenLeg = () =>
  run<StoredLeg | undefined>('legs', 'readonly', ({ store, read }, done) => read(store('legs').index('open').get(1), done))

/** Zapisuje nowy leg i usuwa niedokończony, ale tylko ten o identyfikatorze replaces. */
export const startLeg = (leg: StoredLeg, replaces: string | null) =>
  change(
    run<StoredLeg>('legs', 'readwrite', ({ store, read }, done) =>
      read<StoredLeg | undefined>(store('legs').index('open').get(1), (unfinished) => {
        // Ten sam leg to druga próba po zerwanym połączeniu.
        if (unfinished?.id === leg.id) return done(unfinished)
        if (unfinished && unfinished.id !== replaces) throw new LegOpenError()
        if (unfinished) store('legs').delete(unfinished.id)
        store('legs').put(leg)
        done(leg)
      }),
    ),
  )

/** Dopisuje lotkę na miejscu index, od 0, do lega z chwili zmiany seen. Zwraca leg w aktualnym stanie. */
export const saveDart = (id: string, index: number, dart: LegDart, seen: string) =>
  change(
    run<StoredLeg>('legs', 'readwrite', ({ store, read }, done) =>
      read<StoredLeg | undefined>(store('legs').get(id), (stored) => {
        if (!stored) throw new LegGoneError()
        const leg = withDart(stored, index, dart, seen)
        if (leg !== stored) store('legs').put(leg)
        done(leg)
      }),
    ),
  )

/** Cofa ostatnią lotkę gracza, jeśli to seen na miejscu index. Zwraca leg w aktualnym stanie. */
export const undoDart = (id: string, index: number, seen: LegDart) =>
  change(
    run<StoredLeg>('legs', 'readwrite', ({ store, read }, done) =>
      read<StoredLeg | undefined>(store('legs').get(id), (stored) => {
        if (!stored) throw new LegGoneError()
        const leg = withoutLastDart(stored, index, seen, new Date())
        if (leg === stored) return done(stored)
        // Cofnięty leg znów trwa, a trwać może tylko jeden.
        read<StoredLeg | undefined>(store('legs').index('open').get(1), (unfinished) => {
          if (unfinished && unfinished.id !== id) throw new LegOpenError()
          store('legs').put(leg)
          done(leg)
        })
      }),
    ),
  )
