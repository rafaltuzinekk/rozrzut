import { expect, type Page, test } from '@playwright/test'
import type { StoredLeg } from '../src/game/legs'
import { authorLeg, COMPUTING, holdWorkers, type LegOptions, legWith, pause, put, release, savedLegs, settled, stopClock, tap } from './legHelpers'
import { button, checkLayout } from './seriesHelpers'

// Zmiana celu w trakcie lega: lista pól, dotknięcie tarczy i układ ekranu.
test.setTimeout(90_000)
test.beforeEach(({ page }) => page.setViewportSize({ width: 393, height: 793 }))

const picker = (page: Page) => page.getByRole('region', { name: 'W co celujesz?' })
const tiles = (page: Page) => page.locator('.aim-tile')
const cells = (page: Page) => page.locator('.cell')
const words = (page: Page) => page.locator('.way p')
const tile = (page: Page, name: string) => tiles(page).filter({ has: page.getByText(name, { exact: true }) })
const savedDarts = async (page: Page) => (await savedLegs(page))[0].darts
const scale = async (page: Page) => {
  await settled(page)
  return page.locator('.board-camera').evaluate((group) => Number(new DOMMatrixReadOnly(getComputedStyle(group).transform).a.toFixed(2)))
}

async function openLeg(page: Page, leg: StoredLeg): Promise<void> {
  await stopClock(page)
  await put(page, { legs: [leg] }, '#leg/leg')
  await pause(page)
  await expect(cells(page).first()).toBeVisible(COMPUTING)
  await expect(button(page, 'Zmień cel')).toBeEnabled()
}
const open = (page: Page, segments: string, options?: LegOptions) => openLeg(page, legWith(segments, options))
/** Leg wzoru po 26 lotkach. Dwie ostatnie są zaznaczone dotknięciem. */
async function after26(page: Page): Promise<void> {
  await openLeg(page, await authorLeg(page, 24))
  for (const [i, [x, y]] of ([[-7.5, -52], [-44, -115]] as const).entries()) {
    await tap(page, x, y)
    await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(i + 1)
    await expect(button(page, 'Zmień cel')).toBeEnabled()
  }
}
async function change(page: Page): Promise<void> {
  await button(page, 'Zmień cel').click()
  await expect(picker(page)).toBeVisible()
}

test('wybór z listy po 26 lotkach wzoru: T20 zamiast T19', async ({ page }) => {
  await after26(page)
  const chart = await page.locator('.chances').innerHTML()
  await change(page)
  await expect(tiles(page)).toHaveText(['T19zalecany', 'T7−0,1 pp', 'T16−0,1 pp', 'T20−0,1 pp', 'T14−0,1 pp', 'T11−0,1 pp'])
  await expect(page.locator('.aim-tile[aria-pressed=true]')).toHaveText('T19zalecany')
  for (const gone of ['.chances', '.plan-b', '.leg-buttons', '.corner']) await expect(page.locator(gone)).toHaveCount(0)
  expect(await scale(page)).toBe(0.77)
  await tile(page, 'T20').click()
  await expect(picker(page)).toHaveCount(0)
  await expect(cells(page)).toHaveText(['T20'])
  await expect(words(page)).toHaveText('zamiast T19−0,1 pp szansy na lega')
  expect(await scale(page)).toBe(1.6)
  await expect(page.locator('.leg-board .board')).toHaveAccessibleName(/cel T20\./)
  const [x, y] = await page.locator('.cross path').last().evaluate((path) => path.getAttribute('d')!.match(/-?[\d.]+/g)!.map(Number))
  expect([x + 11, y]).toEqual([0, -103])
  // Wykres dotyczy dalej strategii programu, więc się nie zmienia.
  const same = (html: string) => html.replace(/_r_\w+_|«\w+»|:r\w+:/g, '')
  expect(same(await page.locator('.chances').innerHTML())).toBe(same(chart))
  expect(await savedDarts(page)).toHaveLength(26)

  await change(page)
  await expect(page.locator('.aim-tile[aria-pressed=true]')).toHaveText('T20−0,1 pp')
  await button(page, 'Anuluj').click()
  await button(page, 'Pudło').click()
  await expect(page.locator('.rival-throws')).toBeVisible()
  await expect(button(page, 'Zmień cel')).toBeDisabled()
  expect((await savedDarts(page)).at(-1)).toMatchObject({ segment: '0', aim: { name: 'T20', x: 0, y: 103 } })
})

test('wybór przy zejściu po 66 lotkach wzoru: S20, a dalej droga programu', async ({ page }) => {
  await openLeg(page, await authorLeg(page, 66))
  await change(page)
  await expect(tiles(page)).toHaveText(['S16zalecany', 'T16−0,1 pp', 'S20−0,2 pp', 'T20−0,3 pp', 'T1−0,5 pp', 'S1−0,6 pp'])
  await expect(page.locator('.next-aim')).toHaveCount(1)
  await tile(page, 'S20').click()
  await expect(cells(page)).toHaveText(['S20', 'D18'])
  await expect(words(page)).toHaveText('zamiast S16−0,2 pp szansy na lega')
  // Plan B też jest dla S20, tak jak w shared/phone_leg.json.
  await expect(page.locator('.plan-b')).toHaveText('Plan Bpo 5 S19po pudle S20')
  // Zalecane pole kasuje wybór.
  await change(page)
  await tile(page, 'S16').click()
  await expect(cells(page)).toHaveText(['S16', 'D20'])
  await expect(words(page)).toHaveText('6,3%szansa na zejście')
})

test('dotknięcie tarczy wybiera najbliższe pole, a lotki nie zapisuje', async ({ page }) => {
  await after26(page)
  await change(page)
  // Dalej niż 190 mm od środka nic się nie dzieje.
  await tap(page, 0, 196)
  await tap(page, 150, -130)
  await expect(picker(page)).toBeVisible()
  await settled(page)
  await page.mouse.move(196, 100)
  await page.mouse.down()
  await expect(page.locator('.loupe')).toHaveCount(0)
  await page.mouse.move(2, 2)
  await page.mouse.up()
  await expect(picker(page)).toBeVisible()
  // Cel spoza szóstki zajmuje potem ostatnie miejsce.
  await tap(page, 0, 182)
  await expect(picker(page)).toHaveCount(0)
  await expect(cells(page)).toHaveText(['D20'])
  await change(page)
  await expect(tiles(page).first()).toHaveText('T19zalecany')
  await expect(tiles(page).last()).toHaveText(/^D20−\d,\d pp$/)
  await expect(tiles(page).last()).toHaveAttribute('aria-pressed', 'true')
  await tap(page, 3, 2)
  await expect(cells(page)).toHaveText(['SB'])
  await expect(words(page)).toContainText('zamiast T19')
  expect(await savedDarts(page)).toHaveLength(26)
})

test('„Anuluj” niczego nie zmienia, a zbliżenie i cała tarcza wracają', async ({ page }) => {
  await open(page, 'S20')
  const before = await page.locator('.way').innerText()
  for (const [name, size] of [['Cała tarcza', 1.6], ['Zbliżenie', 0.77]] as const) {
    await expect(button(page, name)).toBeVisible()
    for (const close of ['Anuluj', 'T20'] as const) {
      await change(page)
      expect(await scale(page)).toBe(0.77)
      if (close === 'Anuluj') {
        await button(page, close).click()
        await expect(picker(page)).toHaveCount(0)
        if (size === 1.6) expect(await page.locator('.way').innerText()).toBe(before)
      } else await tap(page, 0, 103)
      await expect(button(page, name)).toBeVisible()
      expect(await scale(page)).toBe(size)
    }
    if (size === 1.6) await button(page, name).click()
  }
  await page.reload()
  await expect(button(page, 'Zbliżenie')).toBeVisible()
  await expect(cells(page).first()).toBeVisible(COMPUTING)
  expect(await page.locator('.way').innerText()).toBe(before)
  expect(await savedDarts(page)).toHaveLength(1)
})

test('palec trzymany przy otwieraniu i zamykaniu listy nie wybiera celu ani nie zapisuje lotki', async ({ page }) => {
  await open(page, 'S20')
  const before = await page.locator('.way').innerText()
  const press = (name: string) => button(page, name).evaluate((one: HTMLButtonElement) => one.click())
  const box = (await page.locator('.leg-board').boundingBox())!
  await settled(page)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await expect(page.locator('.loupe')).toBeVisible()
  await press('Zmień cel')
  await expect(page.locator('.loupe')).toHaveCount(0)
  await page.mouse.up()
  await expect(picker(page)).toBeVisible()
  await settled(page)
  await page.mouse.down()
  await press('Anuluj')
  await expect(picker(page)).toHaveCount(0)
  await page.mouse.up()
  await expect(page.locator('.loupe')).toHaveCount(0)
  await expect(page.locator('.way')).toHaveText(before.replace(/\n/g, ''))
  expect(await savedDarts(page)).toHaveLength(1)
  // Następne dotknięcie działa już jak zwykle.
  await settled(page)
  await page.mouse.down()
  await expect(page.locator('.loupe')).toBeVisible()
  await page.mouse.up()
  await expect.poll(async () => (await savedDarts(page)).length).toBe(2)
})

test('zmiana lega w drugiej karcie zamyka listę', async ({ page }) => {
  await open(page, 'S20 S20')
  await change(page)
  const other = await page.context().newPage()
  await other.goto('./#leg/leg')
  await expect(other.locator('.counter-score')).toHaveText('461')
  await button(other, 'Cofnij').click()
  await expect(page.locator('.counter-score')).toHaveText('481')
  await expect(picker(page)).toHaveCount(0)
  await expect(button(page, 'Pudło')).toBeEnabled()
})

test('przed odpowiedzią widać pole programu i działa tarcza, a awaria zamyka listę', async ({ page }) => {
  await holdWorkers(page)
  await put(page, { legs: [legWith('S20')] }, '#leg/leg')
  const hold = () => page.evaluate(() => void (window.held = []))
  await release(page)
  await expect(button(page, 'Zmień cel')).toBeEnabled(COMPUTING)
  const [own] = await cells(page).allTextContents()
  await hold()
  await change(page)
  await expect(tiles(page)).toHaveText([`${own}zalecany`, '', '', '', '', ''])
  await tap(page, 0, 103)
  await expect(picker(page)).toHaveCount(0)
  await expect(cells(page)).toHaveText([own])
  await release(page)
  await expect(cells(page)).toHaveText(['T20'])

  await hold()
  await change(page)
  await expect(tiles(page)).toHaveText([`${own}zalecany`, '', '', '', '', /^T20/])
  await page.evaluate(() => window.workers.at(-1)!.dispatchEvent(new ErrorEvent('error', { message: 'awaria' })))
  await expect(page.getByRole('alert')).toContainText('Nie udało się policzyć szans.')
  await expect(picker(page)).toHaveCount(0)
  await release(page)
  await button(page, 'Spróbuj ponownie').click()
  await expect(button(page, 'Zmień cel')).toBeEnabled(COMPUTING)
  await expect(picker(page)).toHaveCount(0)
  await expect(cells(page)).toHaveText([own])
})

/** Miejsce tarczy, drogi i paneli. */
const places = (page: Page) =>
  page.locator('.leg-board, .way, .leg-scores, .rival-row, .counter').evaluateAll((all) =>
    all.map((one) => {
      const { left, top, width, height } = one.getBoundingClientRect()
      return [one.className.split(' ')[0], left, top, width, height]
    }),
  )
/** Żadnego pisma poniżej 15 px. */
async function readable(page: Page): Promise<void> {
  const small = await page.locator('.aim-picker *, .way *').evaluateAll((all) =>
    all.filter((one) => one.textContent && parseFloat(getComputedStyle(one).fontSize) < 15).map((one) => one.textContent),
  )
  expect(small).toEqual([])
}

const SCREENS = [[360, 740], [390, 664], [393, 793], [1440, 900], [360, 640]] as const
test('wybór mieści się na każdym ekranie, a nad nim nic się nie przesuwa', async ({ page }) => {
  // Graczowi zostało 141 i rzuca słabo, więc droga ma trzy pola.
  await open(page, 'T20 T20 T20 0 0 0 T20 T20 T20 0 0 0', { sd: 40 })
  for (const [width, height] of SCREENS) {
    await test.step(`${width} × ${height}`, async () => {
      await page.setViewportSize({ width, height })
      await page.locator('.leg-scores').evaluate((scores) => Promise.all(scores.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => {}))
      const before = await places(page)
      const end = async (selector: string) => {
        const { y, height } = (await page.locator(selector).boundingBox())!
        return y + height
      }
      const bottom = await end('.leg-buttons')
      await change(page)
      await expect(tiles(page).last()).not.toBeEmpty()
      await checkLayout(page)
      await readable(page)
      expect(await places(page)).toEqual(before)
      const low = height < 700 && width < 900
      expect((await picker(page).boundingBox())!.height).toBe(low ? 158 : 232)
      expect(await end('.aim-picker')).toBe(bottom)
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height)
      for (const one of await tiles(page).all()) {
        const { box, name, note } = await one.evaluate((element) => {
          const edges = (part: Element) => {
            const range = document.createRange()
            range.selectNodeContents(part)
            const { left, right, top, bottom } = range.getBoundingClientRect()
            return { left, right, top, bottom }
          }
          const { left, right, height } = element.getBoundingClientRect()
          return { box: { left, right, height }, name: edges(element.querySelector('b')!), note: edges(element.querySelector('span')!) }
        })
        expect(box.height).toBe(low ? 44 : 74)
        if (low && width >= 390) expect(note.left - name.right, 'różnica obok nazwy').toBeGreaterThan(3)
        else expect((note.top + note.bottom) / 2, 'różnica pod nazwą').toBeGreaterThan((name.top + name.bottom) / 2 + 10)
        expect(Math.min(name.left, note.left) - box.left).toBeGreaterThanOrEqual(1)
        expect(box.right - Math.max(name.right, note.right)).toBeGreaterThanOrEqual(1)
      }
      await expect(tiles(page).first().locator('b')).toHaveCSS('font-size', low ? (width < 390 ? '22px' : '26px') : '30px')
      await expect(picker(page).getByText('Wybierz albo dotknij pola na tarczy')).toBeVisible({ visible: !low })

      await tap(page, 0, 103)
      await expect(cells(page).first()).toHaveText('T20')
      await expect(cells(page)).toHaveCount(3)
      expect(await places(page)).toEqual(before)
      await checkLayout(page)
      await readable(page)
      await expect(words(page)).toHaveText(/^zamiast [STD]\d+[−+]\d,\d pp szansy na lega$/)
      const { texts, rest } = await words(page).evaluate((element) => {
        const range = document.createRange()
        const rest = element.querySelector('.way-rest')!
        const shown = getComputedStyle(rest).clipPath === 'none'
        return {
          rest: shown,
          texts: [...element.childNodes].filter((node) => node !== rest || shown).map((node) => {
            range.selectNodeContents(node)
            const { left, top, height } = range.getBoundingClientRect()
            return { left, top, height }
          }),
        }
      })
      expect(rest, '„na lega”').toBe(width >= 390)
      const cell = (await cells(page).last().boundingBox())!
      expect(texts[0].left - (cell.x + cell.width), 'wartość obok drogi').toBeGreaterThan(4)
      expect(texts[1].left - (cell.x + cell.width - 10), 'różnica obok drogi').toBeGreaterThan(4)
      expect(texts[1].height, 'różnica w jednym wierszu').toBeLessThan(22)

      // Następny ekran zaczyna od celu programu.
      await change(page)
      await tiles(page).first().click()
      await expect(words(page)).not.toContainText('zamiast')
      expect(await places(page)).toEqual(before)
    })
  }
})
