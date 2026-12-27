// Baza IndexedDB aplikacji: połączenie i transakcje. Co w niej zapisujemy, opisują store.ts w series i game.

const NAME = 'rozrzut'
const VERSION = 2

export type StoreName = 'series' | 'legs'

let connection: Promise<IDBDatabase> | null = null

function connect(): Promise<IDBDatabase> {
  if (connection) return connection
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION)
    // Kolejne wersje dopisują tu swoje kroki pod „if (oldVersion < 3)” i nie kasują zapisanych danych.
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) request.result.createObjectStore('series', { keyPath: 'id' })
      if (oldVersion < 2) {
        // Pole open ma tylko niedokończony leg, więc unikalny indeks dopuszcza najwyżej jeden taki.
        request.result.createObjectStore('legs', { keyPath: 'id' }).createIndex('open', 'open', { unique: true })
      }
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

/** Dostęp do danych w trakcie transakcji. then dostaje wynik odczytu, a jego wyjątek ją wycofuje. */
interface Access {
  store: (name: StoreName) => IDBObjectStore
  read: <T>(request: IDBRequest<T>, then: (result: T) => void) => void
}

/** Kończy się dopiero po potwierdzeniu zapisu. Po błędzie w bazie nie zostaje żadna zmiana. */
async function transact<T>(
  stores: StoreName | StoreName[],
  mode: IDBTransactionMode,
  work: (access: Access, done: (result: T) => void) => void,
) {
  const database = await connect()
  return new Promise<T>((resolve, reject) => {
    const transaction = database.transaction(stores, mode, { durability: 'strict' })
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
    guarded(() => work({ store: (name) => transaction.objectStore(name), read }, (value) => (result = value)))
  })
}

/**
 * Jedna transakcja: wszystko albo nic. Praca może się wykonać dwa razy, więc druga próba ma niczego nie psuć.
 *
 * Safari potrafi zerwać połączenie z bazą, gdy aplikacja jest w tle. Wtedy otwieramy je raz jeszcze.
 */
export async function run<T>(...args: Parameters<typeof transact<T>>): Promise<T> {
  try {
    return await transact(...args)
  } catch (error) {
    const lost = error instanceof DOMException && ['InvalidStateError', 'UnknownError'].includes(error.name)
    if (!lost) throw error
    connection = null
    return transact(...args)
  }
}
