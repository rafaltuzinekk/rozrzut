import { expect, type Page, test } from '@playwright/test'
import { button, checkLayout, count, darts, link, saved, SCREENS, startSeries, store, throwAt, visit } from './seriesHelpers'

test('trzy trafienia, cofnięcie i odświeżenie', async ({ page }) => {
  await startSeries(page, 'T20')
  await expect(count(page)).toHaveText('0')
  await expect(button(page, 'Cofnij')).toBeDisabled()
  expect(await saved(page), 'sam wybór celu niczego nie zapisuje').toEqual([])

  await throwAt(page, 0, 103)
  await expect(page).toHaveURL(/#seria\/[^/]+$/)
  await throwAt(page, 40, 120)
  await throwAt(page, 0, -200)
  await expect(visit(page)).toHaveText(['T20', 'S1', 'pudło'])
  await expect(page.locator('.count')).toHaveText('3z 99 lotekod 15 profil wstępny')
  await expect(page.locator('.hit:not(.hit-older)')).toHaveCount(3)

  await button(page, 'Cofnij').click()
  await expect(count(page)).toHaveText('2')
  await expect(visit(page)).toHaveText(['T20', 'S1', ''])
  await page.reload()
  await expect(count(page)).toHaveText('2')
  await expect(page.getByRole('heading', { name: 'T20' })).toBeVisible()

  const [series, ...others] = await saved(page)
  expect(others).toEqual([])
  expect(series.target).toBe('T20')
  expect(series.throws.map(({ segment }) => segment)).toEqual(['T20', 'S1'])
  expect(Math.hypot(series.throws[1].x! - 40, series.throws[1].y! - 120)).toBeLessThan(1)
})

test('„Odbita” i „Poza tarczą” nie mają pozycji, a nowe podejście zmniejsza starsze trafienia', async ({ page }) => {
  await startSeries(page, 'Środek')
  await throwAt(page, 3, 3)
  await button(page, 'Odbita').click()
  await expect(count(page)).toHaveText('2')
  await button(page, 'Poza tarczą').click()
  await expect(visit(page)).toHaveText(['DB', 'odbita', 'pudło'])
  await throwAt(page, 70, 50)
  await expect(visit(page)).toHaveText(['S4', '', ''])
  await expect(page.locator('.hit-older')).toHaveCount(1)
  await expect(page.locator('.hit:not(.hit-older)')).toHaveCount(1)
  const [{ target, throws }] = await saved(page)
  expect(target).toBe('BULL')
  expect(throws.slice(1, 3).map(({ x, y, segment }) => [x, y, segment])).toEqual([
    [null, null, 'X'],
    [null, null, '0'],
  ])
})

test('po 99 lotkach można rzucać dalej', async ({ page }) => {
  const time = new Date().toISOString()
  await store(page, [{ id: 'a', target: 'T20', updated: time, throws: darts(98, time) }], '#seria/a')
  await expect(page.locator('.count')).toHaveText('98z 99 lotekdo dokładnego: 1')
  await throwAt(page, 0, 103)
  await expect(page.locator('.count')).toHaveText('99z 99 lotekseria gotowa')
  await throwAt(page, 0, 103)
  await expect(page.locator('.count')).toHaveText('100lotekseria gotowa')
  expect((await page.locator('.progress-bar i').boundingBox())!.width).toBe(
    (await page.locator('.progress-bar').boundingBox())!.width,
  )
})

test('etapy liczą cały profil, a znaczniki 15 i 30 są tylko przy jedynej serii', async ({ page }) => {
  const time = '2026-12-20T10:00:00.000Z'
  const bounced = { x: null, y: null, segment: 'X', time }
  const one = { id: 'a', target: 'T20', updated: time, throws: [...darts(14, time), bounced] }
  const marks = page.locator('.progress-marks span')
  await store(page, [one], '#seria/a')
  await expect(page.locator('.count')).toHaveText('15z 99 lotekod 15 profil wstępny')
  await expect(marks).toHaveText(['15', '30', '99'])
  await throwAt(page, 0, 103)
  await expect(page.locator('.count')).toHaveText('16z 99 lotekod 30 profil podstawowy')

  await store(page, [{ id: 'b', target: 'D16', updated: time, throws: darts(50, time) }], '#seria/a')
  await expect(page.locator('.count')).toHaveText('16z 99 lotekdo dokładnego: 34')
  await expect(marks).toHaveText(['99'])
  await store(page, [{ id: 'b', target: 'D16', updated: time, throws: darts(90, time) }], '#seria/a')
  await expect(page.locator('.count')).toHaveText('16z 99 lotekzostało 83')
})

test('zmiana celu wraca do niedokończonej serii z dzisiaj, a sama nie zostawia pustych serii', async ({ page }) => {
  const now = new Date().toISOString()
  const before = new Date(Date.now() - 48 * 3600e3).toISOString()
  await store(
    page,
    [
      { id: 'today', target: 'T19', updated: now, throws: darts(4, now) },
      { id: 'full', target: 'D20', updated: now, throws: darts(99, now) },
      { id: 'old', target: 'D16', updated: before, throws: darts(5, before) },
    ],
    '#seria/full',
  )
  const change = async (target: string) => {
    await link(page, 'Zmień cel').click()
    await button(page, target).first().click()
    await expect(page.getByRole('heading', { name: target })).toBeVisible()
  }
  await change('T19')
  await expect(count(page)).toHaveText('4')
  await change('D16')
  await expect(count(page), 'wczorajsza seria się nie miesza').toHaveText('0')
  await change('D20')
  await expect(count(page), 'pełna seria się nie miesza').toHaveText('0')
  expect(await saved(page)).toHaveLength(3)
  // „Nowa seria” zaczyna nową także wtedy, gdy dzisiejsza jest niedokończona.
  await startSeries(page, 'T19', '#nowa-seria')
  await expect(count(page)).toHaveText('0')
})

test('nieudany zapis widać od razu, a licznik pokazuje tylko zapisane lotki', async ({ page }) => {
  await startSeries(page, 'T20')
  await throwAt(page, 0, 103)
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = () => {
      IDBObjectStore.prototype.put = put
      throw new DOMException('brak miejsca', 'QuotaExceededError')
    }
  })
  await button(page, 'Odbita').click()
  await expect(page.getByRole('alert')).toHaveText(
    'Lotka nie została zapisana. Zaznacz ją jeszcze raz. W telefonie brakuje miejsca.Zamknij',
  )
  await expect(count(page)).toHaveText('1')
  expect((await saved(page))[0].throws).toHaveLength(1)
  await button(page, 'Odbita').click()
  await expect(count(page)).toHaveText('2')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

/** Transakcja w kolejce przed następnym zapisem trzyma bazę przez podany czas. */
const holdDatabase = (page: Page, ms: number) =>
  page.evaluate((ms) => {
    const open = indexedDB.open('rozrzut')
    return new Promise<void>((resolve) => {
      open.onsuccess = () => {
        const store = open.result.transaction('series', 'readwrite').objectStore('series')
        const until = Date.now() + ms
        const spin = () => {
          if (Date.now() < until) store.get('a').onsuccess = spin
        }
        spin()
        resolve()
      }
    })
  }, ms)

test('zapis, który skończył się po wyjściu z serii, nie cofa gracza do niej', async ({ page }) => {
  await startSeries(page, 'T20')
  await holdDatabase(page, 1000)
  await button(page, 'Odbita').click()
  await button(page, 'Wstecz').click()
  await expect(page.locator('.row')).toHaveText(/^T20.*1$/)
  await page.waitForTimeout(300)
  await expect(page).toHaveURL(/#serie$/)
})

/** Następny zapis w bazie się nie uda, a kolejne już tak. */
const failNextSave = (page: Page) =>
  page.evaluate(() => {
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = () => {
      IDBObjectStore.prototype.put = put
      throw new DOMException('brak miejsca', 'QuotaExceededError')
    }
  })

test('udany zapis nie zasłania błędu lotki, która zapisywała się obok', async ({ page }) => {
  await startSeries(page, 'T20')
  await throwAt(page, 0, 103)
  await failNextSave(page)
  await page.evaluate(() => {
    for (const button of document.querySelectorAll<HTMLButtonElement>('.series-actions button')) {
      if (button.textContent !== 'Cofnij') button.click()
    }
  })
  await expect(count(page)).toHaveText('2')
  await page.waitForTimeout(300)
  await expect(page.getByRole('alert')).toContainText('Lotka nie została zapisana.')
})

test('nieudany zapis widać także po wyjściu z serii', async ({ page }) => {
  await startSeries(page, 'T20')
  await throwAt(page, 0, 103)
  await holdDatabase(page, 1000)
  await failNextSave(page)
  await button(page, 'Odbita').click()
  await button(page, 'Wstecz').click()
  await expect(page.getByRole('alert')).toContainText('Lotka nie została zapisana.')
  await expect(page.locator('.row')).toHaveText(/^T20.*1$/)
  await button(page, 'Zamknij').click()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('gdy lotka się zapisze, a odczyt nie, ekran nie mówi o usuniętej serii', async ({ page }) => {
  await startSeries(page, 'T20')
  await page.evaluate(() => {
    IDBObjectStore.prototype.getAll = () => {
      throw new DOMException('brak dostępu', 'NotFoundError')
    }
  })
  await button(page, 'Odbita').click()
  await expect(page).toHaveURL(/#seria\/[^/]+$/)
  await expect(page.getByRole('alert')).toContainText('Przeglądarka nie daje dostępu do zapisanych danych.')
  await expect(page.getByRole('heading', { name: 'Tej serii już nie ma' })).toHaveCount(0)
  await page.reload()
  await expect(count(page)).toHaveText('1')
})

test('długi zapis wstrzymuje tarczę, żeby lotka nie zapisała się dwa razy', async ({ page }) => {
  await startSeries(page, 'T20')
  await throwAt(page, 0, 103)
  await holdDatabase(page, 3000)
  await button(page, 'Odbita').click()
  await expect(page.getByRole('alert')).toHaveText('Zapis jeszcze trwa. Nie zamykaj aplikacji.')
  await expect(button(page, 'Odbita')).toBeDisabled()
  await expect(count(page)).toHaveText('2')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(button(page, 'Odbita')).toBeEnabled()
})

test('gdy baza nie działa, ekran mówi o tym przed pierwszą lotką', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('zablokowane', 'SecurityError')
    }
  })
  await page.goto('./#cel')
  await expect(page.getByRole('alert')).toContainText('Przeglądarka nie daje dostępu do zapisanych danych.')
  await expect(button(page, 'T20').first()).toBeDisabled()
  // Komunikat zasłania nagłówek, ale strzałka zostaje nad nim, bo to jedyne wyjście z ekranu.
  for (const [hash, parent] of [['#seria/a', /#serie$/], ['#serie', /#$/]] as const) {
    await page.goto(`./${hash}`)
    await page.reload()
    await expect(page.getByRole('alert')).toBeVisible()
    await page.evaluate(() => history.replaceState(null, ''))
    await button(page, 'Wstecz').click()
    await expect(page).toHaveURL(parent)
  }
})

test('druga karta z tą samą serią od razu widzi nową lotkę, a usunięta seria nie wraca', async ({ page, context }) => {
  await startSeries(page, 'T20')
  await throwAt(page, 0, 103)
  const second = await context.newPage()
  await second.goto(page.url())
  await expect(count(second)).toHaveText('1')
  await throwAt(second, 10, 60)
  await expect(count(page)).toHaveText('2')
  await throwAt(page, -10, 60)
  await expect(count(second)).toHaveText('3')

  await second.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('rozrzut')
        open.onsuccess = () => {
          const transaction = open.result.transaction('series', 'readwrite')
          transaction.objectStore('series').clear()
          transaction.oncomplete = () => resolve()
        }
      }),
  )
  await button(page, 'Odbita').click()
  await expect(page.getByRole('heading', { name: 'Tej serii już nie ma' })).toBeVisible()
  expect(await saved(page)).toEqual([])
  await link(page, 'Wybierz cel').click()
  await expect(button(page, 'T20').first()).toBeEnabled()
})

test('„wstecz” z serii omija wybór celu', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByRole('slider')).toBeVisible()
  await startSeries(page, 'T20')
  await throwAt(page, 0, 103)
  await page.goBack()
  await expect(page.getByRole('slider')).toBeVisible()
})

for (const screen of SCREENS) {
  test(`seria i wybór celu mieszczą się na ekranie ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen)
    await page.goto('./#cel')
    await expect(button(page, 'D16').first()).toBeEnabled()
    await checkLayout(page)
    for (const target of ['T20', 'Środek']) {
      await startSeries(page, target)
      await checkLayout(page)
      // Wszystko naraz, bez przewijania: palec na tarczy ma przesuwać punkt, a nie stronę.
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(screen.height)
      const back = (await button(page, 'Wstecz').boundingBox())!
      const name = (await page.locator('.target').boundingBox())!
      const change = (await link(page, 'Zmień cel').boundingBox())!
      expect(name.x, 'nazwa celu nie zachodzi na strzałkę').toBeGreaterThan(back.x + back.width)
      expect(change.x, 'przycisk nie zachodzi na nazwę celu').toBeGreaterThan(name.x + name.width)
    }
    const board = (await page.locator('.board').boundingBox())!
    const chips = (await visit(page).first().boundingBox())!
    if (screen.width >= 900) expect(chips.x).toBeGreaterThan(board.x + board.width)
    else expect(chips.y).toBeGreaterThanOrEqual(board.y + board.height)
  })
}
