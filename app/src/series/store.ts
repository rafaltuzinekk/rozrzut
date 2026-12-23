// Serie w IndexedDB. Każda zmiana to jedna transakcja, która czyta aktualny stan i go poprawia, więc
// dwie otwarte karty nie nadpisują sobie lotek.

import type { Series, Throw } from '../engine/throws'
import { type ImportPlan, planImport, type StoredSeries, withoutLast, withThrow } from './series'

const NAME = 'rozrzut'
const VERSION = 1
const SERIES = 'series'

/** Serię usunięto w międzyczasie, np. w drugiej karcie. */
export class SeriesGoneError extends Error {}

let connection: Promise<IDBDatabase> | null = null

function connect(): Promise<IDBDatabase> {
  if (connection) return connection
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION)
    // Kolejne wersje dopisują tu swoje kroki pod „if (oldVersion < 2)” i nie kasują zapisanych serii.
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) request.result.createObjectStore(SERIES, { keyPath: 'id' })
    }
    request.onsuccess = () => {
      const database = request.result
      const forget = () => {
        if (connection === opening) connection = null
      }
      database.onclose = forget
      // Nowsza wersja aplikacji w innej karcie zmienia bazę i czeka na zamknięcie tego połączenia.
      database.onversionchange = () => {
        database.close()
        forget()
      }
      resolve(database)
    }
    request.onerror = () => reject(request.error)
  })
  connection = opening
  opening.catch(() => {
    if (connection === opening) connection = null
  })
  return opening
}

/** Dostęp do serii w trakcie transakcji. then dostaje wynik odczytu, a jego wyjątek ją wycofuje. */
interface Access {
  store: IDBObjectStore
  read: <T>(request: IDBRequest<T>, then: (result: T) => void) => void
}

/** Kończy się dopiero po potwierdzeniu zapisu. Po błędzie w bazie nie zostaje żadna zmiana. */
async function transact<T>(mode: IDBTransactionMode, work: (access: Access, done: (result: T) => void) => void) {
  const database = await connect()
  return new Promise<T>((resolve, reject) => {
    const transaction = database.transaction(SERIES, mode, { durability: 'strict' })
    let result: T
    let failure: unknown
    const guarded = (action: () => void) => {
      try {
        action()
      } catch (error) {
        failure = error
        transaction.abort()
      }
    }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('zapis przerwany'))
    const read: Access['read'] = (request, then) => {
      request.onsuccess = () => guarded(() => then(request.result))
    }
    guarded(() => work({ store: transaction.objectStore(SERIES), read }, (value) => (result = value)))
  })
}

/** Safari potrafi zerwać połączenie z bazą, gdy aplikacja jest w tle. Wtedy otwieramy je raz jeszcze. */
async function run<T>(...args: Parameters<typeof transact<T>>): Promise<T> {
  try {
    return await transact(...args)
  } catch (error) {
    const lost = error instanceof DOMException && ['InvalidStateError', 'UnknownError'].includes(error.name)
    if (!lost) throw error
    connection = null
    return transact(...args)
  }
}

export const readSeries = () =>
  run<StoredSeries[]>('readonly', ({ store, read }, done) => read(store.getAll(), done))

/** Dopisuje lotkę. Nową serię zakłada tylko wtedy, gdy isNew, żeby usunięta nie wróciła. */
export const saveThrow = ({ id, target }: { id: string; target: string }, one: Throw, isNew: boolean) =>
  run<StoredSeries>('readwrite', ({ store, read }, done) =>
    read<StoredSeries | undefined>(store.get(id), (stored) => {
      if (!stored && !isNew) throw new SeriesGoneError()
      const series = withThrow(stored ?? { id, target }, one)
      store.put(series)
      done(series)
    }),
  )

/** Cofa ostatnią lotkę, jeśli to ta, którą widać. Zwraca serię w aktualnym stanie. */
export const undoThrow = (id: string, seen: Throw) =>
  run<StoredSeries>('readwrite', ({ store, read }, done) =>
    read<StoredSeries | undefined>(store.get(id), (stored) => {
      if (!stored) throw new SeriesGoneError()
      const series = withoutLast(stored, seen, new Date())
      if (series !== stored) store.put(series)
      done(series)
    }),
  )

export const deleteSeries = (id: string) =>
  run<void>('readwrite', ({ store }) => {
    store.delete(id)
  })

/** Łączy serie z pliku z zapisanymi. Wszystko albo nic. */
export const importSeries = (file: readonly Series[]) =>
  run<ImportPlan>('readwrite', ({ store, read }, done) =>
    read<StoredSeries[]>(store.getAll(), (stored) => {
      const plan = planImport(stored, file)
      for (const series of plan.changed) store.put(series)
      done(plan)
    }),
  )
