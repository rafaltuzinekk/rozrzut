import { expect, type Page, test } from '@playwright/test'
import type { StoredLeg } from '../src/game/legs'
import { COMPUTING, failNextWrite, holdWorkers, legWith, put, release, savedLegs, tap, TODAY } from './legHelpers'
import { button, checkLayout, link, SCREENS } from './seriesHelpers'

test.setTimeout(90_000)

/** Gracz wygrywa w 11 lotkach: 180, 180, 81 i 60. Rywal nie trafia ani razu. */
const WON = 'T20 T20 T20 0 0 0 T20 T20 T20 0 0 0 T20 S1 S20 0 0 0 S20 D20'
/** To samo, ale rzucał tak rywal. */
const LOST = `0 0 0 ${WON}`
const won = (options = {}) => legWith(WON, { over: true, ...options })

const heading = (page: Page, name: string) => page.getByRole('heading', { name })
const result = (page: Page) => page.locator('.end-balance')
const rows = (page: Page) => page.locator('.end-table tr')
const chart = (page: Page) => page.locator('.end-chart')
const counter = (page: Page) => page.locator('.counter-score')
const chance = (page: Page) => page.locator('.rival-chance strong')

/** Skończony leg na ekranie, godzinę po starcie. */
async function open(page: Page, legs: StoredLeg[] = [won()], rest = {}): Promise<void> {
  await page.clock.setFixedTime(new Date(Date.parse(TODAY) + 3_600_000))
  await put(page, { legs, ...rest }, '#leg/leg')
  await expect(page.locator('.end')).toBeVisible()
}
/** Rewanż się zaczął: adres nowego lega i on sam z bazy. */
async function rematch(page: Page): Promise<StoredLeg> {
  await expect(page).toHaveURL(/#leg\/[0-9a-f-]{36}$/, COMPUTING)
  await expect(counter(page)).toHaveText('501')
  return (await savedLegs(page)).find(({ id }) => page.url().endsWith(id))!
}
async function backInGame(page: Page): Promise<void> {
  await button(page, 'Cofnij').click()
  await expect(counter(page)).toHaveText('40')
  await expect(page.locator('.thrown li')).toHaveText(['S20', '', ''])
  await expect(page.locator('.cell').first()).toBeVisible(COMPUTING)
  await expect(button(page, 'Pudło')).toBeEnabled()
}

test('po wygranej: bilans, wykres z dołkiem, średnia i najlepsze podejście, także po odświeżeniu', async ({ page }) => {
  const leg = won()
  leg.darts[4].chance = 0.36
  const others = [legWith(LOST, { id: 'a', over: true }), won({ id: 'b', rival: { kind: 'level', sd: 20 } })]
  await open(page, [leg, ...others])
  for (const again of [false, true]) {
    if (again) await page.reload()
    await expect(heading(page, 'Wygrywasz')).toBeVisible()
    await expect(result(page)).toHaveText('Dziś z Duchem1 : 1')
    await expect(rows(page)).toHaveText(['TyDuch', '136,6Średnia0,0', '180Najlepsze podejście0'])
    await expect(chart(page)).toContainText('Start50%')
    await expect(chart(page)).toContainText('Dołek 36%')
    await expect(chart(page)).toContainText('D20100%')
  }
})

test('po przegranej: szczyt zamiast dołka, a przy dawnym legu data zamiast „Dziś”', async ({ page }) => {
  const leg = legWith(LOST, { over: true, start: '2026-12-20T17:00:00.000Z', rival: { kind: 'level', sd: 20 } })
  leg.darts[4].chance = 0.61
  await open(page, [leg])
  await expect(heading(page, 'Przegrywasz')).toBeVisible()
  await expect(result(page)).toHaveText('20 grudnia z rywalem0 : 1')
  await expect(rows(page)).toHaveText(['TyRywal', '0,0Średnia136,6', '0Najlepsze podejście180'])
  await expect(chart(page)).toContainText('Szczyt 61%')
  await expect(chart(page)).toContainText('D200%')
})

test('ostatnia lotka otwiera koniec lega, a rewanż zaczyna druga strona i strzałka nie wraca do poprzedniego', async ({ page }) => {
  await page.clock.setFixedTime(new Date(Date.parse(TODAY) + 3_600_000))
  await put(page, { legs: [won({ id: 'pierwszy' }), legWith(WON.slice(0, -4))] })
  await link(page, 'Wróć do lega').click()
  await button(page, 'Cała tarcza').click()
  await expect(button(page, 'Pudło')).toBeEnabled(COMPUTING)
  await tap(page, 0, 166)
  await expect(heading(page, 'Wygrywasz')).toBeVisible()
  await expect(result(page)).toHaveText('Dziś z Duchem2 : 0')
  await backInGame(page)
  await tap(page, 0, 166)
  await expect(result(page)).toHaveText('Dziś z Duchem2 : 0')

  await button(page, 'Rewanż').click()
  expect(await rematch(page)).toMatchObject({ starts: 'rival', rival: { kind: 'ghost' }, open: 1 })
  expect(await savedLegs(page)).toHaveLength(3)
  await expect(page.locator('.counter .won')).toHaveText('2')
  // Nowy leg zaczyna od zbliżenia, choć poprzedni kończył się na całej tarczy.
  await button(page, 'Pomiń').click()
  await expect(button(page, 'Cała tarcza')).toBeVisible(COMPUTING)
  await button(page, 'Wstecz').click()
  await expect(heading(page, 'Rozrzut')).toBeVisible()
})

test('rewanż w trakcie liczenia zaczyna się sam, a wyjście go odwołuje', async ({ page }) => {
  await holdWorkers(page)
  await open(page)
  await button(page, 'Rewanż').click()
  await expect(button(page, 'Zaczynamy…')).toBeVisible()
  // Na wyborze jest ten sam rywal, więc start odwołuje samo wyjście, a nie zmiana wyboru.
  await link(page, 'Zmień rywala').click()
  await expect(button(page, 'Zacznij lega')).toBeVisible()
  await button(page, 'Zacznij lega').click()
  await expect(button(page, 'Zaczynamy…')).toBeVisible()
  await button(page, 'Wstecz').click()
  await expect(button(page, 'Rewanż')).toBeVisible()
  await release(page)
  await backInGame(page)
  await expect(page).toHaveURL(/#leg\/leg$/)
  expect(await savedLegs(page)).toHaveLength(1)

  await button(page, 'Cała tarcza').click()
  await tap(page, 0, 166)
  await button(page, 'Rewanż').click()
  await rematch(page)
  expect(await savedLegs(page)).toHaveLength(2)
})

for (const next of ['Rewanż', 'Cofnij']) {
  test(`po nieudanym starcie rewanżu koniec lega zostaje, a „${next}” działa`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page)
    await failNextWrite(page)
    await button(page, 'Rewanż').click()
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('Rewanż się nie zaczął. W telefonie brakuje miejsca.', COMPUTING)
    await expect(heading(page, 'Wygrywasz')).toBeVisible()
    await expect(result(page)).toHaveText('Dziś z Duchem1 : 0')
    await expect(page).toHaveURL(/#leg\/leg$/)
    expect(await savedLegs(page)).toHaveLength(1)
    if (next === 'Cofnij') await backInGame(page)
    else {
      await button(page, 'Rewanż').click()
      await rematch(page)
      expect(await savedLegs(page)).toHaveLength(2)
    }
    await expect(alert).toHaveCount(0)
  })
}

test('„Zmień rywala”, inny rywal i strzałka: koniec lega jest ten sam, a „Cofnij” wraca do gry', async ({ page }) => {
  await open(page)
  await link(page, 'Zmień rywala').click()
  await expect(heading(page, 'Zagraj lega')).toBeVisible()
  await button(page, 'Poziom').click()
  await expect(chance(page)).toHaveText(/^\d+%$/, COMPUTING)
  await button(page, 'Wstecz').click()
  await expect(result(page)).toHaveText('Dziś z Duchem1 : 0')
  await backInGame(page)
  await expect(page.locator('.rival-row')).toContainText('Duch')
})

test('przy innym przerwanym legu rewanż pyta o zgodę, a cofnąć się nie da', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  await open(page, [won(), legWith('T20 T20 T20 T20 T20 T20 T20 T20 T20 T20 T20 T20 S20 S7 S1 T19 T16 0', { id: 'inny' })])
  await expect(button(page, 'Cofnij')).toBeDisabled()
  await button(page, 'Rewanż').click()
  await expect(page.getByText('Przerwany leg z Duchem, 113 do 36, zostanie usunięty.')).toBeVisible()
  await checkLayout(page)
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(664)
  await button(page, 'Wróć do lega').click()
  await expect(page).toHaveURL(/#leg\/inny$/)
  await expect(counter(page)).toHaveText('113')

  await page.goto('./#leg/leg')
  await button(page, 'Rewanż').click()
  await button(page, 'Usuń i zacznij').click()
  const { id } = await rematch(page)
  expect((await savedLegs(page)).map((leg) => leg.id).sort()).toEqual(['leg', id].sort())
})

test('leg bez żadnej lotki nie zatrzymuje rewanżu', async ({ page }) => {
  await open(page, [won(), legWith('', { id: 'pusty' })])
  await expect(button(page, 'Cofnij')).toBeDisabled()
  await button(page, 'Rewanż').click()
  const { id } = await rematch(page)
  expect((await savedLegs(page)).map((leg) => leg.id).sort()).toEqual(['leg', id].sort())
})

test('bez profilu rewanż jest nieaktywny, a „Zmień rywala” mówi, czego brakuje', async ({ page }) => {
  await open(page, [won()], { series: [] })
  await expect(button(page, 'Rewanż')).toBeDisabled()
  await expect(button(page, 'Cofnij')).toBeEnabled()
  await link(page, 'Zmień rywala').click()
  await expect(page.getByText('Potrzeba co najmniej 15 lotek.')).toBeVisible()
})

test('lega z pliku nie da się cofnąć, ale rewanż działa', async ({ page }) => {
  const { play: _, ...file } = won()
  await open(page, [file])
  await expect(result(page)).toHaveText('Dziś z Duchem1 : 0')
  await expect(button(page, 'Cofnij')).toBeDisabled()
  await button(page, 'Rewanż').click()
  expect((await rematch(page)).starts).toBe('rival')
})

test('koniec lega mieści się na każdym ekranie', async ({ page }) => {
  const lost = legWith(LOST, { over: true })
  lost.darts[4].chance = 0.61
  for (const leg of [won(), lost]) {
    await open(page, [leg])
    for (const screen of SCREENS) {
      await test.step(`${await page.locator('h1').textContent()}, ${screen.width} × ${screen.height}`, async () => {
        await page.setViewportSize(screen)
        await checkLayout(page)
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(screen.height)
        const [title, undo] = [(await page.locator('h1').boundingBox())!, (await button(page, 'Cofnij').boundingBox())!]
        expect(title.x + title.width).toBeLessThanOrEqual(undo.x)
        const [box, table] = [(await chart(page).boundingBox())!, (await page.locator('.end-table').boundingBox())!]
        expect(box.height).toBeGreaterThan(170)
        const widths = await rows(page).evaluateAll((all) => all.map((row) => row.getBoundingClientRect().width))
        expect(widths).toEqual([table.width, table.width, table.width])
        if (screen.width >= 900) expect(box.x + box.width).toBeLessThan(table.x)
        else expect(box.y + box.height).toBeLessThanOrEqual(table.y)
      })
    }
  }
})
