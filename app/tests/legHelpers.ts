import { expect, type Page } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'
import { segmentAt } from '../src/engine/board'
import { exampleLeg } from '../src/game/exampleLeg'
import type { LegDart, StoredLeg } from '../src/game/legs'
import type * as LegCases from '../src/legCases'
import { button, patterned, type Saved, seriesWith } from './seriesHelpers'

export const TODAY = '2026-12-27T17:00:00.000Z'
const EARLIER = '2026-12-20T10:00:00.000Z'

/** Serie, z których powstaje profil. sd ok. 25 mm, przesunięcie jak u autora. */
export const PLAYER: Saved[] = [
  seriesWith('p1', 'T20', patterned('T20', 45, [-8, 4, 24, 28], EARLIER)),
  seriesWith('p2', 'T19', patterned('T19', 54, [-8, 4, 24, 28], EARLIER)),
]

/** Środki pól, w które trafiają lotki z testów. */
const PLACES: Record<string, [number, number]> = {
  T20: [0, 103], T19: [-31.8, -98], T18: [60.5, 83.3], T16: [-83.3, -60.5], S20: [0, 130], S1: [40.2, 123.6], S19: [-40.2, -123.6],
  S16: [-105.2, -76.4], D16: [-134.3, -97.6], D18: [97.6, 134.3], D20: [0, 166], S5: [-40.2, 123.6], S7: [-76.4, -105.2], S3: [0, -130],
}

const dart = (segment: string, i: number): LegDart => {
  const [x, y] = PLACES[segment] ?? [null, null]
  if (x !== null) expect(segmentAt(x, y!)).toBe(segment)
  return {
    x, y, segment, time: new Date(Date.parse(TODAY) + 1000 * (i + 1)).toISOString(),
    aim: { name: 'T20', x: 0, y: 103 }, chance: 0.5, finish: 0,
  }
}

export type LegOptions = Partial<Pick<StoredLeg, 'id' | 'starts' | 'rival' | 'start' | 'updated'>> & { sd?: number; seed?: number; over?: boolean }

/** Leg z trafieniami podanymi po kolei. '0' to pudło. over: zakończony. */
export function legWith(segments: string, { sd = 25, seed = 7, over = false, ...rest }: LegOptions = {}): StoredLeg {
  const darts = segments.split(' ').filter(Boolean).map(dart)
  const leg: StoredLeg = {
    id: 'leg', start: TODAY, updated: darts.at(-1)?.time ?? TODAY, starts: 'player', rival: { kind: 'ghost' }, darts,
    play: { seed, profile: { shared: { shift: [0, 0], cov: [sd * sd, 0, sd * sd] }, targets: {} } },
    ...rest,
  }
  return over ? leg : { ...leg, open: 1 }
}

/** Leg z wzoru ekranów: ziarno 267 i profil autora, więc następne lotki Ducha są takie jak na wzorze. */
export async function authorLeg(page: Page, count: number): Promise<StoredLeg> {
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html`)
  const profile = await page.evaluate(async (path) => {
    const { PLAYERS }: typeof LegCases = await import(/* @vite-ignore */ path)
    return PLAYERS.author
  }, '/rozrzut/src/legCases.ts')
  return { ...exampleLeg(count, profile), id: 'leg' }
}

/** Wkłada serie i legi do bazy i otwiera ekran. */
export async function put(page: Page, { series = PLAYER, legs = [] as StoredLeg[] }, hash = ''): Promise<void> {
  // Ekran wyboru celu włącza przyciski dopiero po odczycie, więc baza już istnieje.
  await page.goto('./#cel')
  await expect(button(page, 'D16').first()).toBeEnabled()
  await page.evaluate(
    ({ series, legs }) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('rozrzut')
        open.onsuccess = () => {
          const transaction = open.result.transaction(['series', 'legs'], 'readwrite')
          transaction.objectStore('series').clear()
          transaction.objectStore('legs').clear()
          for (const one of series) transaction.objectStore('series').put(one)
          for (const one of legs) transaction.objectStore('legs').put(one)
          transaction.oncomplete = () => {
            open.result.close()
            resolve()
          }
        }
      }),
    { series, legs },
  )
  await page.goto(`./${hash}`)
  await page.reload()
}

/** Legi prosto z bazy. */
export const savedLegs = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<StoredLeg[]>((resolve) => {
        const open = indexedDB.open('rozrzut')
        open.onsuccess = () => {
          const all = open.result.transaction('legs').objectStore('legs').getAll()
          all.onsuccess = () => {
            open.result.close()
            resolve(all.result)
          }
        }
      }),
  )

declare global {
  interface Window {
    /** Zatrzymane odpowiedzi Workera. null: idą od razu. */
    held: (() => void)[] | null
    workers: Worker[]
  }
}

/** Odpowiedzi Workera czekają na release, więc test nie zależy od szybkości komputera. */
export async function holdWorkers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.held = []
    window.workers = []
    const Real = window.Worker
    window.Worker = class extends Real {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        window.workers.push(this)
        this.addEventListener('message', (event) => {
          if (!window.held) return
          event.stopImmediatePropagation()
          window.held.push(() => this.onmessage?.call(this, event))
        })
      }
    }
  })
}
export const release = (page: Page) =>
  page.evaluate(() => {
    const waiting = window.held ?? []
    window.held = null
    for (const send of waiting) send()
  })

/** Gracz liczy się do kilku sekund, a obok działają inne testy. */
export const COMPUTING = { timeout: 40_000 }

/** Zegar stoi, więc rywal rzuca dopiero wtedy, gdy test przesunie czas. */
export async function stopClock(page: Page): Promise<void> {
  await page.clock.install({ time: new Date(TODAY) })
}
export async function pause(page: Page): Promise<void> {
  await page.clock.pauseAt(new Date(Date.parse(TODAY) + 3_600_000))
}

export const settled = (page: Page) =>
  page.locator('.board-camera').evaluate((group) => Promise.all(group.getAnimations().map((a) => a.finished)))

/** Stuka w punkt tarczy podany w mm i zwraca punkt, który naprawdę wypadł pod pikselem. */
export async function tap(page: Page, x: number, y: number): Promise<[number, number]> {
  await settled(page)
  const { left, top, scale } = await page.locator('.leg-board .board').evaluate((svg) => {
    const { left, top, width, height } = svg.getBoundingClientRect()
    const { width: w, height: h } = (svg as unknown as SVGSVGElement).viewBox.baseVal
    const { a, e, f } = new DOMMatrixReadOnly(getComputedStyle(svg.querySelector('.board-camera')!).transform)
    const fit = Math.min(width / w, height / h)
    return { left: left + width / 2 + fit * (e - w / 2), top: top + height / 2 + fit * (f - h / 2), scale: a * fit }
  })
  const [px, py] = [Math.round(left + x * scale), Math.round(top - y * scale)]
  await page.mouse.click(px, py)
  return [(px - left) / scale, (top - py) / scale]
}

/** Psuje następny zapis do bazy. */
export const failNextWrite = (page: Page) =>
  page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = () => {
      IDBObjectStore.prototype.put = put
      throw new DOMException('brak miejsca', 'QuotaExceededError')
    }
  })
