import { expect, type Page, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'
import type * as Dart from '../src/game/dartCases'
import type { StoredLeg } from '../src/game/legs'
import type * as Samples from '../src/game/sampleLegs'
import type * as LegStore from '../src/game/store'

// Sam zapis legów w IndexedDB, bez ekranów. Moduły wczytuje strona z serwera deweloperskiego.
const ADDRESS = `http://localhost:${BOARD_PORT}/rozrzut/tests/board.html`
const MODULES = '/rozrzut/src/game/'

declare global {
  interface Window {
    legs: typeof LegStore
    /** Zakończony leg i ten sam leg po count lotkach, jeszcze otwarty. */
    whole: StoredLeg
    cut: (count: number, id?: string) => StoredLeg
    outcome: (action: Promise<unknown>) => Promise<string>
  }
}

async function open(page: Page): Promise<Page> {
  await page.goto(ADDRESS)
  await page.evaluate(async (modules) => {
    window.legs = await import(/* @vite-ignore */ `${modules}store.ts`)
    const { sampleLeg }: typeof Samples = await import(/* @vite-ignore */ `${modules}sampleLegs.ts`)
    window.whole = sampleLeg({ id: 'a' })
    window.cut = (count, id = 'a') => {
      const { darts, start } = window.whole
      return { ...window.whole, id, darts: darts.slice(0, count), updated: darts[count - 1]?.time ?? start, open: 1 }
    }
    window.outcome = (action) => action.then(() => 'zapisane', (error) => error.constructor.name)
  }, MODULES)
  return page
}

const saved = (page: Page) =>
  page.evaluate(async () => (await window.legs.readLegs()).map(({ id, darts, open }) => [id, darts.length, open ?? 0]))

test.beforeEach(({ page }) => open(page).then(() => {}))

test('leg zapisany lotka po lotce jest po odświeżeniu taki sam', async ({ page }) => {
  const total = await page.evaluate(async () => {
    let leg = await window.legs.startLeg(window.cut(0), null)
    for (const [i, dart] of window.whole.darts.entries()) leg = await window.legs.saveDart('a', i, dart, leg.updated)
    return window.whole.darts.length
  })
  await open(page)
  expect(await saved(page)).toEqual([['a', total, 0]])
  const [read, whole, unfinished] = await page.evaluate(async () => [
    (await window.legs.readLegs())[0], window.whole, (await window.legs.readOpenLeg()) ?? null,
  ])
  expect(read).toEqual(whole)
  expect(unfinished).toBeNull()
})

test('niedokończony leg jest najwyżej jeden, a nowy usuwa tylko ten, na który gracz się zgodził', async ({ page, context }) => {
  const second = await open(await context.newPage())
  await page.evaluate(() => window.legs.startLeg(window.cut(4), null))
  const start = (tab: Page, id: string, replaces: string | null) =>
    tab.evaluate(([id, replaces]) => window.outcome(window.legs.startLeg(window.cut(0, id!), replaces)), [id, replaces])
  expect(await start(second, 'b', null)).toBe('LegOpenError')
  expect(await start(second, 'b', 'inny')).toBe('LegOpenError')
  expect(await saved(page)).toEqual([['a', 4, 1]])
  expect(await start(second, 'b', 'a')).toBe('zapisane')
  expect(await saved(page)).toEqual([['b', 0, 1]])
  // Leg, którego już nie ma, nie wraca przy następnej lotce.
  expect(await page.evaluate(() => window.outcome(window.legs.saveDart('a', 4, window.whole.darts[4], window.cut(4).updated)))).toBe('LegGoneError')
  expect(await page.evaluate(() => window.outcome(window.legs.undoDart('a', 2, window.whole.darts[2])))).toBe('LegGoneError')
  expect(await saved(page)).toEqual([['b', 0, 1]])
  // Dwa nowe legi naraz: jeden musi przegrać.
  await second.evaluate(() => window.legs.startLeg(window.cut(0, 'c'), 'b'))
  const both = await Promise.all([start(page, 'd', 'c'), start(second, 'e', 'c')])
  expect(both.sort()).toEqual(['LegOpenError', 'zapisane'])
  expect(await saved(page)).toHaveLength(1)
})

test('dwie karty: ta sama lotka rywala zapisuje się raz, a lotka dla starego stanu jest odrzucana', async ({ page, context }) => {
  const second = await open(await context.newPage())
  // Zaczyna gracz, więc lotki 3–5 rzuca rywal.
  await page.evaluate(() => window.legs.startLeg(window.cut(3), null))
  const rival = (tab: Page, time: string) =>
    tab.evaluate(async (time) => {
      let { updated } = window.cut(3)
      for (const i of [3, 4, 5]) ({ updated } = await window.legs.saveDart('a', i, { ...window.whole.darts[i], time }, updated))
    }, time)
  await Promise.all([rival(page, '2026-12-27T20:00:00.000Z'), rival(second, '2026-12-27T20:00:01.000Z')])
  expect(await saved(page)).toEqual([['a', 6, 1]])
  // Obie karty zaznaczają pierwszą lotkę podejścia, każda swoją.
  const updated = await page.evaluate(async () => (await window.legs.readLeg('a'))!.updated)
  const mark = (tab: Page, x: number) =>
    tab.evaluate(([x, updated]) => window.outcome(window.legs.saveDart('a', 6, { ...window.whole.darts[6], x, y: 103, segment: 'T20' }, updated)), [x, updated] as const)
  expect((await Promise.all([mark(page, 0), mark(second, 1)])).sort()).toEqual(['LegChangedError', 'zapisane'])
  expect(await saved(second)).toEqual([['a', 7, 1]])
})

test('zakończony leg można cofnąć, dopóki nie trwa inny', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { whole, legs, cut, outcome } = window
    let leg = await legs.startLeg(cut(0), null)
    for (const [i, dart] of whole.darts.entries()) leg = await legs.saveDart('a', i, dart, leg.updated)
    const last = whole.darts.length - 1
    // Ostatnia lotka gracza: jego wygrana albo lotka przed podejściem rywala.
    let index = last
    while ((leg = await legs.undoDart('a', index, whole.darts[index])).darts.length > last) index -= 1
    const reopened = (await legs.readOpenLeg())!.darts.length === index
    for (let i = index; i <= last; i++) leg = await legs.saveDart('a', i, whole.darts[i], leg.updated)
    await legs.startLeg(cut(0, 'b'), null)
    return [reopened, await outcome(legs.undoDart('a', index, whole.darts[index]))]
  })
  expect(result).toEqual([true, 'LegOpenError'])
  expect((await saved(page)).map(([id, , open]) => [id, open])).toEqual([['a', 0], ['b', 1]])
})

test('brak miejsca nie zmienia lega, a nieudany start nie usuwa starego', async ({ page }) => {
  const outcomes = await page.evaluate(async () => {
    await window.legs.startLeg(window.cut(4), null)
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('brak miejsca', 'QuotaExceededError')
    }
    const name = (action: Promise<unknown>) => action.then(() => '', (error) => error.name)
    const found = [
      await name(window.legs.saveDart('a', 4, window.whole.darts[4], window.cut(4).updated)),
      await name(window.legs.undoDart('a', 2, window.whole.darts[2])),
      await name(window.legs.startLeg(window.cut(0, 'b'), 'a')),
    ]
    IDBObjectStore.prototype.put = put
    return found
  })
  expect(outcomes).toEqual(Array(3).fill('QuotaExceededError'))
  expect(await saved(page)).toEqual([['a', 4, 1]])
})

test('po zerwanym połączeniu start, lotka i cofnięcie dzieją się raz', async ({ page }) => {
  const after = await page.evaluate(async () => {
    const { transaction } = IDBDatabase.prototype
    const lengths: number[] = []
    // Zapis się udaje, ale telefon zgłasza zerwane połączenie, więc aplikacja próbuje jeszcze raz.
    async function lost(action: () => Promise<unknown>) {
      let calls = 0
      IDBDatabase.prototype.transaction = function (...args) {
        const real = transaction.apply(this, args)
        if (++calls > 1) return real
        let failed: (() => void) | undefined
        Object.defineProperty(real, 'error', { value: new DOMException('Connection lost', 'UnknownError') })
        return new Proxy(real, {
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
      }
      await action()
      IDBDatabase.prototype.transaction = transaction
      if (calls !== 2) throw new Error(`prób było ${calls}`)
      lengths.push((await window.legs.readOpenLeg())!.darts.length)
    }
    const { darts } = window.whole
    await lost(() => window.legs.startLeg(window.cut(1), null))
    await lost(() => window.legs.saveDart('a', 1, darts[1], window.cut(1).updated))
    await lost(() => window.legs.undoDart('a', 1, darts[1]))
    return lengths
  })
  expect(after).toEqual([1, 2, 1])
})

test('druga karta dostaje wiadomość o każdej zmianie', async ({ page, context }) => {
  const second = await open(await context.newPage())
  await second.evaluate(() => {
    document.title = '0'
    window.legs.watchLegs(() => (document.title = String(Number(document.title) + 1)))
  })
  await page.evaluate(async () => {
    const { updated } = await window.legs.startLeg(window.cut(0), null)
    await window.legs.saveDart('a', 0, window.whole.darts[0], updated)
    await window.legs.undoDart('a', 0, window.whole.darts[0])
  })
  await expect(second).toHaveTitle('3')
})

test('lotki z ziarna są takie same jak w Vitest', async ({ page }) => {
  const [hits, expected] = await page.evaluate(async (path) => {
    const { DART_CASES, hitsOf }: typeof Dart = await import(/* @vite-ignore */ path)
    return [hitsOf(), DART_CASES.map(({ hit }) => hit)]
  }, `${MODULES}dartCases.ts`)
  expect(expected.length).toBeGreaterThan(10)
  expect(hits).toEqual(expected)
})
