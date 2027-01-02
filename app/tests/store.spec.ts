import { expect, type Page, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'
import type * as Backup from '../src/backup'
import type * as Store from '../src/series/store'

// Sam zapis w IndexedDB, bez ekranów. Moduły wczytuje strona z serwera deweloperskiego.
const ADDRESS = `http://localhost:${BOARD_PORT}/rozrzut/tests/board.html`
const MODULES = '/rozrzut/src/'

declare global {
  interface Window {
    store: typeof Store
    backup: typeof Backup
    dart: (n: number, x?: number) => { x: number; y: number; segment: string; time: string }
  }
}

async function open(page: Page): Promise<Page> {
  await page.goto(ADDRESS)
  await page.evaluate(async (modules) => {
    window.store = await import(/* @vite-ignore */ `${modules}series/store.ts`)
    window.backup = await import(/* @vite-ignore */ `${modules}backup.ts`)
    window.dart = (n, x = 0) => ({ x, y: 103, segment: 'T20', time: new Date(Date.UTC(2026, 11, 24, 10, 0, n)).toISOString() })
  }, MODULES)
  return page
}

const counts = (page: Page) =>
  page.evaluate(async () => (await window.store.readSeries()).map(({ id, throws }) => [id, throws.length]))

test.beforeEach(({ page }) => open(page).then(() => {}))

test('lotka zostaje po odświeżeniu, a pierwsza zakłada serię', async ({ page }) => {
  await page.evaluate(async () => {
    await window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(1), true)
    await window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(2), false)
  })
  await open(page)
  expect(await counts(page)).toEqual([['a', 2]])
})

test('dwie karty zapisują do jednej serii i żadna lotka nie ginie', async ({ page, context }) => {
  const second = await open(await context.newPage())
  await page.evaluate(() => window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(0), true))
  const burst = (tab: Page, x: number) =>
    tab.evaluate(async (x) => {
      await Promise.all(
        Array.from({ length: 20 }, (_, n) => window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(n, x), false)),
      )
    }, x)
  await Promise.all([burst(page, 1), burst(second, 2)])
  expect(await counts(page)).toEqual([['a', 41]])
})

test('„Cofnij” nie usuwa lotki dopisanej w drugiej karcie', async ({ page, context }) => {
  const second = await open(await context.newPage())
  await page.evaluate(() => window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(1), true))
  await second.evaluate(() => window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(2), false))
  const undo = (n: number) => page.evaluate(async (n) => (await window.store.undoThrow('a', window.dart(n))).throws.length, n)
  expect(await undo(1)).toBe(2)
  expect(await undo(2)).toBe(1)
})

test('usunięta seria nie wraca przy następnej lotce', async ({ page }) => {
  const result = await page.evaluate(async () => {
    await window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(1), true)
    await window.store.deleteSeries('a')
    return window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(2), false).then(
      () => 'zapisana',
      (error) => error instanceof window.store.SeriesGoneError,
    )
  })
  expect(result).toBe(true)
  expect(await counts(page)).toEqual([])
})

test('nieudane wczytanie pliku nie zmienia żadnej serii', async ({ page }) => {
  const outcome = await page.evaluate(async () => {
    await window.store.saveThrow({ id: 'b', target: 'T20' }, window.dart(1), true)
    const put = IDBObjectStore.prototype.put
    let calls = 0
    IDBObjectStore.prototype.put = function (...args) {
      if (++calls === 2) throw new DOMException('brak miejsca', 'QuotaExceededError')
      return put.apply(this, args)
    }
    const updated = '2026-12-25T10:00:00.000Z'
    const file = ['a', 'b'].map((id) => ({ id, target: 'T20', updated, throws: [window.dart(1), window.dart(2)] }))
    const failure = await window.backup.importBackup({ series: file, legs: null, names: {} }).then(() => 'udało się', (error) => error.name)
    IDBObjectStore.prototype.put = put
    return failure
  })
  expect(outcome).toBe('QuotaExceededError')
  expect(await counts(page)).toEqual([['b', 1]])
})

test('po zerwanym połączeniu zapisuje lotkę raz', async ({ page }) => {
  await page.evaluate(async () => {
    const save = (n: number, isNew: boolean) => window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(n), isNew)
    await save(1, true)
    const { transaction } = IDBDatabase.prototype
    // Pierwsza próba: zapis się udaje, ale telefon zgłasza zerwane połączenie.
    let calls = 0
    IDBDatabase.prototype.transaction = function (...args) {
      if (++calls === 1) {
        const real = transaction.apply(this, args)
        const broken = new Proxy(real, {
          get: (target, name) => {
            const value = Reflect.get(target, name)
            return typeof value === 'function' ? value.bind(target) : value
          },
          set: (target, name, value) => {
            if (name === 'oncomplete') target.oncomplete = () => failed?.()
            else if (name === 'onabort') failed = value
            return true
          },
        })
        let failed: (() => void) | undefined
        Object.defineProperty(real, 'error', { value: new DOMException('Connection lost', 'UnknownError') })
        return broken
      }
      return transaction.apply(this, args)
    }
    await save(2, false)
    IDBDatabase.prototype.transaction = transaction
    if (calls !== 2) throw new Error(`prób było ${calls}`)
  })
  expect(await counts(page)).toEqual([['a', 2]])
})

test('czyta bazę w wersji 1', async ({ page }) => {
  // Ten rekord to układ danych u graczy. Nowsze wersje muszą go dalej czytać, więc go nie zmieniamy.
  const saved = {
    id: 's1',
    target: 'BULL',
    updated: '2026-12-24T10:00:02.000Z',
    throws: [
      { x: -3.4, y: 12, segment: 'SB', time: '2026-12-24T10:00:01.000Z' },
      { x: null, y: null, segment: 'X', time: '2026-12-24T10:00:02.000Z' },
    ],
  }
  const read = await page.evaluate(async ({ saved, legStore }) => {
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('rozrzut', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('series', { keyPath: 'id' })
      request.onsuccess = () => resolve(request.result)
    })
    await new Promise((resolve) => {
      const transaction = database.transaction('series', 'readwrite')
      transaction.objectStore('series').put(saved)
      transaction.oncomplete = resolve
    })
    database.close()
    const series = await window.store.readSeries()
    // Nowa wersja dokłada legi, a serie dalej się zapisują.
    const legs = await (await import(legStore)).readLegs()
    await window.store.saveThrow({ id: 's1', target: 'BULL' }, window.dart(3), false)
    return { series, legs, darts: (await window.store.readSeries())[0].throws.length }
  }, { saved, legStore: '/rozrzut/src/game/store.ts' })
  expect(read).toEqual({ series: [saved], legs: [], darts: 3 })
})

test('stara karta puszcza bazę, gdy zmienia ją nowsza wersja, i zgłasza błąd zapisu', async ({ page, context }) => {
  await page.evaluate(() => window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(1), true))
  const newer = await open(await context.newPage())
  const kept = await newer.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('rozrzut', 3)
      request.onupgradeneeded = () => request.result.createObjectStore('nowszy')
      request.onsuccess = () => resolve(request.result)
    })
    return new Promise<number>((resolve) => {
      const request = database.transaction('series').objectStore('series').count()
      request.onsuccess = () => resolve(request.result)
    })
  })
  expect(kept).toBe(1)
  const failure = await page.evaluate(() =>
    window.store.saveThrow({ id: 'a', target: 'T20' }, window.dart(2), false).then(() => '', (error) => error.name),
  )
  expect(failure).toBe('VersionError')
})
