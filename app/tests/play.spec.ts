import { expect, type Page, test } from '@playwright/test'
import { segmentAt } from '../src/engine/board'
import { holdWorkers, type LegOptions, legWith, put, release, savedLegs, TODAY } from './legHelpers'
import { button, checkLayout, link, SCREENS } from './seriesHelpers'

/** Gracz liczy się do kilku sekund, a obok działają inne testy. */
const COMPUTING = { timeout: 40_000 }
test.setTimeout(90_000)

const counter = (page: Page) => page.locator('.counter-score')
const rivalScore = (page: Page) => page.locator('.rival-score')
const cells = (page: Page) => page.locator('.cell')
const thrown = (page: Page) => page.locator('.thrown li')
const heading = (page: Page, name: string) => page.getByRole('heading', { name })
const savedDarts = async (page: Page) => (await savedLegs(page))[0].darts
/** Zegar stoi, więc rywal rzuca dopiero wtedy, gdy test przesunie czas. */
async function stopClock(page: Page): Promise<void> {
  await page.clock.install({ time: new Date(TODAY) })
}
async function pause(page: Page): Promise<void> {
  await page.clock.pauseAt(new Date(Date.parse(TODAY) + 3_600_000))
}
/** Leg z bazy, z policzoną drogą i stojącym zegarem. */
async function open(page: Page, segments: string, options?: LegOptions): Promise<void> {
  await stopClock(page)
  await put(page, { legs: [legWith(segments, options)] }, '#leg/leg')
  await pause(page)
  await expect(cells(page).first()).toBeVisible(COMPUTING)
}
const settled = (page: Page) =>
  page.locator('.board-camera').evaluate((group) => Promise.all(group.getAnimations().map((a) => a.finished)))

/** Stuka w punkt tarczy podany w mm i zwraca punkt, który naprawdę wypadł pod pikselem. */
async function tap(page: Page, x: number, y: number): Promise<[number, number]> {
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

const T19 = [-31.8, -98] as const
const T20 = [0, 103] as const
const T18 = [60.5, 83.3] as const
const D18 = [97.6, 134.3] as const

test('cały leg od 501 do zera dotknięciami: w zbliżeniu i na całej tarczy', async ({ page }) => {
  await open(page, '')
  const touched: [number, number][] = []
  const visit = async (places: readonly (readonly [number, number])[], scores: number[]) => {
    for (const [i, [x, y]] of places.entries()) {
      await expect(button(page, 'Pudło')).toBeEnabled(COMPUTING)
      touched.push(await tap(page, x, y))
      await expect(counter(page)).toHaveText(String(scores[i]))
    }
    const own = (await savedDarts(page)).filter((_, i) => i % 6 < 3).slice(-3)
    for (const [i, dart] of own.entries()) {
      const [x, y] = touched[touched.length - 3 + i]
      expect(Math.hypot(dart.x! - x, dart.y! - y)).toBeLessThan(0.1)
      expect(dart.segment).toBe(segmentAt(...places[i]))
    }
  }
  const rival = async () => {
    await expect(button(page, 'Pomiń')).toBeVisible()
    await button(page, 'Pomiń').click()
    await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(0)
  }
  await expect(cells(page)).toHaveText(['S19'])
  await visit([T19, T19, T19], [444, 387, 330])
  await rival()
  await button(page, 'Cała tarcza').click()
  await expect(button(page, 'Zbliżenie')).toBeVisible()
  await visit([T20, T20, T20], [270, 210, 150])
  await rival()
  await visit([T20, T18, D18], [90, 36, 0])
  await expect(page.locator('.chances strong')).toHaveText('100%')
  const [leg] = await savedLegs(page)
  expect([leg.darts.length, leg.open]).toEqual([15, undefined])
  await expect(button(page, 'Pudło')).toBeDisabled()
  await button(page, 'Cofnij').click()
  await expect(counter(page)).toHaveText('36')
  expect((await savedLegs(page))[0].open).toBe(1)
})

test('podejście rywala: rzuca sam co 0,9 s, a potem wraca cel gracza', async ({ page }) => {
  await open(page, 'T20 S1 0')
  await expect(page.locator('.plan-b')).toHaveText('Rzuca Duch')
  await expect(page.locator('.rival-row')).toHaveClass(/rival-throws/)
  await expect(page.locator('.rival-row .pips .on')).toHaveCount(3)
  await expect(page.locator('.counter .last')).toHaveText('ostatnio 61')
  await expect(button(page, 'Pudło')).toBeDisabled()
  await expect(counter(page)).toHaveText('440')
  await expect(thrown(page)).toHaveText(['', '', ''])
  const top = (await counter(page).boundingBox())!.y
  for (const [i, delay] of [800, 900, 900].entries()) {
    await page.clock.runFor(delay - 1)
    await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(i)
    await page.clock.runFor(1)
    await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(i + 1)
    await expect(page.locator('.rival-row .pips .on')).toHaveCount(2 - i)
  }
  await expect(page.locator('.board-rival')).toBeVisible()
  await page.clock.runFor(900)
  await expect(button(page, 'Cała tarcza')).toBeVisible()
  await expect(thrown(page)).toHaveText(['', '', ''])
  await expect(page.locator('.rival-row .last')).toHaveText(/^ostatnio \d+$/)
  await expect(page.locator('.counter .pips .on')).toHaveCount(3)
  expect((await counter(page).boundingBox())!.y).toBe(top)
  const darts = await savedDarts(page)
  const left = 501 - darts.slice(3).reduce((sum, { segment }) => sum + points(segment), 0)
  await expect(rivalScore(page)).toHaveText(String(left))
})
const points = (segment: string) =>
  segment === '0' ? 0 : segment === 'DB' ? 50 : segment === 'SB' ? 25 : Number(segment.slice(1)) * { S: 1, D: 2, T: 3 }[segment[0]]!

test('„Cofnij” w podejściu rywala zatrzymuje go i zabiera jego lotki', async ({ page }) => {
  await open(page, 'T20 T20 S1')
  await page.clock.runFor(800)
  await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(1)
  await button(page, 'Cofnij').click()
  await expect(counter(page)).toHaveText('381')
  await expect(thrown(page)).toHaveText(['T20', 'T20', ''])
  await expect(rivalScore(page)).toHaveText('501')
  await page.clock.runFor(10_000)
  expect(await savedDarts(page)).toHaveLength(2)
  await button(page, 'Pudło').click()
  await expect(page.locator('.plan-b')).toHaveText('Rzuca Duch')
  expect((await savedDarts(page)).at(-1)).toMatchObject({ x: null, y: null, segment: '0' })
})

/** Psuje następny zapis do bazy. */
const failNextWrite = (page: Page) =>
  page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = () => {
      IDBObjectStore.prototype.put = put
      throw new DOMException('brak miejsca', 'QuotaExceededError')
    }
  })

test('nieudany zapis lotki rywala czeka na „Spróbuj ponownie”', async ({ page }) => {
  await open(page, 'T20 T20 S1')
  await failNextWrite(page)
  await page.clock.runFor(800)
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Lotka rywala nie została zapisana. W telefonie brakuje miejsca.')
  await page.clock.runFor(30_000)
  expect(await savedDarts(page)).toHaveLength(3)
  await button(page, 'Spróbuj ponownie').click()
  await expect(alert).toHaveCount(0)
  await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(1)
  await page.clock.runFor(900)
  await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(2)
})

test('nieudany zapis lotki gracza wygląda jak w serii', async ({ page }) => {
  await open(page, '')
  await failNextWrite(page)
  await tap(page, ...T19)
  await expect(page.getByRole('alert')).toContainText('Lotka nie została zapisana. Zaznacz ją jeszcze raz.')
  await expect(counter(page)).toHaveText('501')
  await button(page, 'Zamknij').click()
  await tap(page, ...T19)
  await expect(counter(page)).toHaveText('444')
})

test('wznowiony leg od razu pokazuje wynik, a po awarii Workera działa „Spróbuj ponownie”', async ({ page }) => {
  await holdWorkers(page)
  await put(page, { legs: [legWith('T20 T20 S1 0 0 0 S20')] }, '#leg/leg')
  await expect(counter(page)).toHaveText('360')
  await expect(thrown(page)).toHaveText(['S20', '', ''])
  await expect(page.locator('.way')).toHaveText('Liczymy szanse…')
  await expect(button(page, 'Pudło')).toBeDisabled()
  await expect(button(page, 'Cofnij')).toBeEnabled()
  await page.evaluate(() => window.workers.at(-1)!.dispatchEvent(new ErrorEvent('error', { message: 'awaria' })))
  await expect(page.getByRole('alert')).toContainText('Nie udało się policzyć szans.')
  await expect(counter(page)).toHaveText('360')
  await release(page)
  await button(page, 'Spróbuj ponownie').click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(cells(page).first()).toBeVisible(COMPUTING)
  await expect(button(page, 'Pudło')).toBeEnabled()
})

test('lega usuniętego w drugiej karcie i nieznanego już nie ma', async ({ page }) => {
  await open(page, 'T20')
  const other = await page.context().newPage()
  await other.goto('./')
  await other.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('rozrzut')
        open.onsuccess = () => {
          const transaction = open.result.transaction('legs', 'readwrite')
          transaction.objectStore('legs').clear()
          transaction.oncomplete = () => {
            new BroadcastChannel('rozrzut-legi').postMessage('zmiana')
            resolve()
          }
        }
      }),
  )
  await expect(heading(page, 'Tego lega już nie ma')).toBeVisible()
  await page.reload()
  await expect(heading(page, 'Tego lega już nie ma')).toBeVisible()
  await link(page, 'Zagraj lega').click()
  await expect(heading(page, 'Zagraj lega')).toBeVisible()
})

test('„Cała tarcza” zostaje po odświeżeniu, a start zna aktualny wynik', async ({ page }) => {
  await put(page, { legs: [legWith('T20')] })
  await link(page, 'Wróć do lega').click()
  await expect(cells(page).first()).toBeVisible(COMPUTING)
  const scale = () => page.locator('.board-camera').evaluate((group) => new DOMMatrixReadOnly(getComputedStyle(group).transform).a)
  await settled(page)
  expect(await scale()).toBeCloseTo(1.6, 2)
  await button(page, 'Cała tarcza').click()
  await settled(page)
  expect(await scale()).toBeCloseTo(0.77, 2)
  await page.reload()
  await expect(button(page, 'Zbliżenie')).toBeVisible()
  await expect(cells(page).first()).toBeVisible(COMPUTING)
  expect(await scale()).toBeCloseTo(0.77, 2)
  await button(page, 'Pudło').click()
  await expect(thrown(page)).toHaveText(['T20', 'pudło', ''])
  await tap(page, ...T20)
  await expect(counter(page)).toHaveText('381')
  await button(page, 'Wstecz').click()
  await expect(page.locator('.resume')).toHaveText('Leg z Duchem: ty 381, Duch 501')
  // Rywal nie rzuca, gdy nikt nie patrzy.
  await page.waitForTimeout(1200)
  expect(await savedDarts(page)).toHaveLength(3)
})

test('w trakcie lega ekran telefonu nie gaśnie', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { locks: 0 })
    const count = (change: number) => ((window as unknown as { locks: number }).locks += change)
    const request = async () => {
      count(1)
      return { release: async () => count(-1) }
    }
    Object.defineProperty(navigator, 'wakeLock', { value: { request } })
  })
  const locks = () => page.evaluate(() => (window as unknown as { locks: number }).locks)
  await put(page, { legs: [legWith('T20')] })
  expect(await locks()).toBe(0)
  await link(page, 'Wróć do lega').click()
  await expect(counter(page)).toHaveText('441')
  await expect.poll(locks).toBe(1)
  await button(page, 'Wstecz').click()
  await expect(heading(page, 'Rozrzut')).toBeVisible()
  await expect.poll(locks).toBe(0)
})

/** Każdy element ma swoje miejsce na ekranie tej wielkości. */
async function fits(page: Page, screen: (typeof SCREENS)[number]): Promise<void> {
  await page.setViewportSize(screen)
  await checkLayout(page)
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(screen.height)
  // Bez .cells, bo skośne pola zawsze trochę z niej wystają.
  const cut = await page.locator('.play *:not(.cells)').evaluateAll((all) =>
    all.filter((one) => one instanceof HTMLElement && one.scrollWidth > one.clientWidth + 1 && one.clientWidth > 0).map((one) => one.className),
  )
  expect(cut).toEqual([])
  expect(await counter(page).evaluate((one) => getComputedStyle(one).fontSize)).toBe('160px')
  const [me, score] = [(await page.locator('.counter-player').boundingBox())!, (await counter(page).boundingBox())!]
  expect(me.x + me.width).toBeLessThanOrEqual(score.x)
  const low = screen.height < 700 && screen.width < 900
  expect((await page.locator('.chances').boundingBox())!.height).toBe(low ? 44 : 118)
  const board = (await page.locator('.leg-board').boundingBox())!
  expect(board.height).toBeGreaterThan(200)
  if (screen.width >= 900) expect(score.x).toBeGreaterThan(board.x + board.width)
  else if (screen.height === 844) expect(board.height).toBe(352)
}

// Wszystkie rozmiary po jednym liczeniu, bo to ono trwa najdłużej.
test('leg mieści się na każdym ekranie, w podejściu rywala i gracza', async ({ page }) => {
  // Graczowi zostało 141 i rzuca słabo, więc droga ma trzy pola, a obok jest najdłuższy napis.
  await open(page, '0 0 0 T20 T20 T20 0 0 0 T20 T20 T20 0 0', { starts: 'rival', sd: 40 })
  await page.clock.runFor(900)
  await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(3)
  for (const screen of SCREENS) await test.step(`rywal, ${screen.width} × ${screen.height}`, () => fits(page, screen))
  await page.clock.runFor(900)
  await expect(cells(page)).toHaveCount(3)
  const words = page.locator('.way p')
  await expect(words).toHaveText(/^Ustawiasz \d+na następne podejście$/)
  for (const screen of SCREENS) {
    await test.step(`gracz, ${screen.width} × ${screen.height}`, async () => {
      await fits(page, screen)
      const edges = await words.evaluate((element) =>
        [...element.childNodes].map((node) => {
          const range = document.createRange()
          range.selectNodeContents(node)
          return range.getBoundingClientRect().left
        }),
      )
      // Skośne pole sięga najdalej u góry, a na wysokości dolnego napisu jest cofnięte o ponad 10 px.
      const cell = (await cells(page).last().boundingBox())!
      expect(edges[0] - (cell.x + cell.width), 'wartość obok drogi').toBeGreaterThan(4)
      expect(edges[1] - (cell.x + cell.width - 10), 'napis obok drogi').toBeGreaterThan(4)
    })
  }
})
