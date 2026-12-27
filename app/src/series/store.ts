// Serie w IndexedDB. Każda zmiana to jedna transakcja, która czyta aktualny stan i go poprawia, więc
// dwie otwarte karty nie nadpisują sobie lotek.

import { run } from '../database'
import type { Series, Throw } from '../engine/throws'
import { type ImportPlan, planImport, type StoredSeries, withoutLast, withThrow } from './series'

/** Serię usunięto w międzyczasie, np. w drugiej karcie. */
export class SeriesGoneError extends Error {}

export const readSeries = () =>
  run<StoredSeries[]>('series', 'readonly', ({ store, read }, done) => read(store('series').getAll(), done))

/** Dopisuje lotkę. Nową serię zakłada tylko wtedy, gdy isNew, żeby usunięta nie wróciła. */
export const saveThrow = ({ id, target }: { id: string; target: string }, one: Throw, isNew: boolean) =>
  run<StoredSeries>('series', 'readwrite', ({ store, read }, done) =>
    read<StoredSeries | undefined>(store('series').get(id), (stored) => {
      if (!stored && !isNew) throw new SeriesGoneError()
      const series = withThrow(stored ?? { id, target }, one)
      store('series').put(series)
      done(series)
    }),
  )

/** Cofa ostatnią lotkę, jeśli to ta, którą widać. Zwraca serię w aktualnym stanie. */
export const undoThrow = (id: string, seen: Throw) =>
  run<StoredSeries>('series', 'readwrite', ({ store, read }, done) =>
    read<StoredSeries | undefined>(store('series').get(id), (stored) => {
      if (!stored) throw new SeriesGoneError()
      const series = withoutLast(stored, seen, new Date())
      if (series !== stored) store('series').put(series)
      done(series)
    }),
  )

export const deleteSeries = (id: string) =>
  run<void>('series', 'readwrite', ({ store }) => {
    store('series').delete(id)
  })

/** Łączy serie z pliku z zapisanymi. Wszystko albo nic. */
export const importSeries = (file: readonly Series[]) =>
  run<ImportPlan>('series', 'readwrite', ({ store, read }, done) =>
    read<StoredSeries[]>(store('series').getAll(), (stored) => {
      const plan = planImport(stored, file)
      for (const series of plan.changed) store('series').put(series)
      done(plan)
    }),
  )
