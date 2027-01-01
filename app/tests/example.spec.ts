import { expect, type Page, test } from '@playwright/test'
import { button, checkLayout, link, patterned, SCREENS, seriesWith, store } from './seriesHelpers'

const DAY = '2026-12-22T18:00:00.000Z'
const best = (page: Page) => page.locator('.aim-best')
const other = (page: Page) => page.locator('.aim-other')
const NOTE =
  'W serii z 23 grudnia, której model nie widział, autor rzucał w T20 i zdobywał średnio 50,2 punktu z trzech lotek, czyli więcej, niż przewiduje mapa. Sprawdzamy, skąd ta różnica.'

test.describe.configure({ timeout: 90_000 })
const mapReady = (page: Page) => expect(best(page)).toBeVisible({ timeout: 40_000 })

test('przykład to te same ekrany z rzutami autora, a „wstecz” wraca do ustawionego suwaka', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('slider').press('End')
  await link(page, 'Zobacz przykład').click()
  await expect(page).toHaveURL(/#przyklad$/)
  await expect(page.getByRole('heading', { name: 'Profil autora' })).toBeVisible()
  await expect(page.locator('.count')).toHaveText('495lotek w 5 celówprofil dokładny')
  await expect(page.locator('.picks button')).toHaveText(['Razem', 'Środek', 'T20', 'T19', 'D20', 'D16'])
  await expect(page.locator('.measure strong')).toHaveText(['26 mm', '36 mm', '9 mm w lewo', '4 mm w górę'])
  await expect(page.getByRole('img', { name: /^Średnica kręgu/ })).toHaveAttribute(
    'aria-label',
    'Średnica kręgu z dwiema trzecimi lotek w 5 seriach, od 86 do 100 mm',
  )

  await link(page, 'Gdzie celować').click()
  await expect(page).toHaveURL(/#przyklad\/gdzie-celowac$/)
  await expect(page.locator('.top')).toContainText('Profil autora, 495 lotek')
  await mapReady(page)
  await expect(best(page)).toHaveText('T19najlepszy cel44,0')
  await expect(other(page)).toHaveText('Środek T2041,7')
  await expect(page.getByText(NOTE)).toBeVisible()
  await button(page, '40').click()
  await expect(other(page)).toHaveText(/^Środek D20\d,\d\d$/)
  await expect(page.getByText(NOTE), 'mapa podaje wtedy podejścia, a nie punkty').toHaveCount(0)

  await button(page, 'Wstecz').click()
  await expect(page.getByRole('heading', { name: 'Profil autora' })).toBeVisible()
  await button(page, 'Wstecz').click()
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuetext', '180 mm')
})

test('mapa przykładu zaczyna od 501 i nie zmienia wyniku gracza', async ({ page }) => {
  await store(page, [seriesWith('a', 'T20', patterned('T20', 40, [-8, 3, 24, 32], DAY))], '#gdzie-celowac')
  await mapReady(page)
  await button(page, '81').click()
  const field = page.getByRole('textbox', { name: 'Zostało' })
  const mine = async () => {
    await expect(page.locator('.top')).toContainText('Twój profil, 40 lotek')
    await expect(field).toHaveValue('81')
    await mapReady(page)
    await expect(best(page)).toHaveText(/,\d\d$/)
    return best(page).textContent()
  }
  const before = await mine()
  await page.goto('./#przyklad/gdzie-celowac')
  await expect(page.locator('.top')).toContainText('Profil autora, 495 lotek')
  await expect(field).toHaveValue('501')
  await mapReady(page)
  await expect(best(page)).toHaveText('T19najlepszy cel44,0')
  await button(page, '32').click()
  await page.goto('./#gdzie-celowac')
  expect(await mine(), 'mapa gracza jest z jego rzutów').toBe(before)
})

test('mapa przykładu otwarta z linku wraca do profilu autora', async ({ page }) => {
  await page.goto('./#przyklad/gdzie-celowac')
  await button(page, 'Wstecz').click()
  await expect(page).toHaveURL(/#przyklad$/)
  await expect(page.getByRole('heading', { name: 'Profil autora' })).toBeVisible()
})

test('profil gracza z celem, którego nie ma w przykładzie, otwiera się zaraz po przykładzie', async ({ page }) => {
  await store(page, [seriesWith('a', 'T18', patterned('BULL', 30, [0, 0, 20, 30], DAY))], '#przyklad')
  await expect(page.locator('.measure strong').first()).toHaveText('26 mm')
  await page.goto('./#profil')
  await expect(page.getByRole('heading', { name: 'Twój profil' })).toBeVisible()
  await expect(page.locator('.count')).toHaveText('30lotek w T18profil podstawowy')
  await expect(page.locator('.measure')).toHaveCount(4)
})

test('powrót z przykładu do profilu gracza zachowuje cel i przewinięcie', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  const throws = patterned('BULL', 30, [0, 0, 20, 30], DAY)
  await store(page, [seriesWith('a', 'T18', throws), seriesWith('b', 'T17', throws)], '#profil')
  await button(page, 'T18').click()
  await expect(page.locator('.measure')).toHaveCount(4)
  await page.evaluate(() => scrollTo(0, 300))
  await page.goto('./#przyklad')
  await expect(page.locator('.measure strong').first()).toHaveText('26 mm')
  await button(page, 'Wstecz').click()
  await expect(button(page, 'T18')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.measure')).toHaveCount(4)
  await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(300)
})

test.describe('w Ameryce', () => {
  test.use({ timezoneId: 'America/Los_Angeles' })

  test('data serii autora to nadal 22 grudnia', async ({ page }) => {
    // Stały dzień: w innym roku niż seria przy dacie jest też rok.
    await page.clock.setFixedTime(new Date('2026-12-28T12:00:00.000Z'))
    await page.goto('./#przyklad')
    await expect(page.locator('.chart-date')).toHaveText(['22 grudnia'])
  })
})

for (const screen of SCREENS) {
  test(`przykład otwiera się z linku na ekranie ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen)
    await page.goto('./#przyklad')
    await expect(page.locator('.measure')).toHaveCount(4)
    await checkLayout(page)
    await page.goto('./#przyklad/gdzie-celowac')
    await mapReady(page)
    await checkLayout(page)
  })
}
