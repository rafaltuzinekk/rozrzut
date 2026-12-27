import { expect, type Locator, type Page, test } from '@playwright/test'
import { holdWorkers, legWith, put, release, savedLegs, TODAY } from './legHelpers'
import { button, checkLayout, darts, link, SCREENS, seriesWith } from './seriesHelpers'

const chance = (page: Page) => page.locator('.rival-chance strong')
const slider = (page: Page) => page.getByRole('slider', { name: 'Dwie trzecie lotek w kręgu' })
const heading = (page: Page, name: string) => page.getByRole('heading', { name })
const rival = (page: Page, name: string) => page.getByRole('group', { name: 'Rywal' }).getByRole('button', { name })
const starter = (page: Page, name: string) => page.getByRole('group', { name: 'Zaczyna' }).getByRole('button', { name })
const pressed = (choice: Locator) => expect(choice).toHaveAttribute('aria-pressed', 'true')
/** Obaj gracze liczą się do kilku sekund, a obok działają inne testy. */
const COMPUTING = { timeout: 40_000 }
test.setTimeout(90_000)

/** Szansa w procentach, gdy już jest policzona. */
async function percent(page: Page): Promise<number> {
  await expect(chance(page)).toHaveText(/^\d+%$/, COMPUTING)
  return Number.parseInt((await chance(page).textContent())!)
}

test('wybór rywala: szansa liczy się sama, a kto zaczyna, tylko ją przełącza', async ({ page }) => {
  await put(page, {})
  await link(page, 'Zagraj lega').click()
  await expect(heading(page, 'Zagraj lega')).toBeVisible()
  await pressed(starter(page, 'Ty'))
  await expect(page.locator('.rival-ghost')).toHaveText('Duch rzuca tak samo jak tyTwój profil, 99 lotek')
  const first = await percent(page)
  expect(first).toBeGreaterThan(50)
  // Cel i rozrzut Ducha są z profilu gracza.
  await expect(page.locator('.rival-board .spread')).toBeVisible()
  await starter(page, 'Duch').click()
  expect(await percent(page)).toBe(100 - first)

  await rival(page, 'Poziom').click()
  await expect(slider(page)).toHaveAttribute('aria-valuetext', '60 mm')
  await expect(starter(page, 'Rywal')).toBeVisible()
  expect(await percent(page)).toBeLessThan(100 - first)
  await slider(page).press('End')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', '180 mm')
  await expect(chance(page)).toHaveText('…')
  expect(await percent(page)).toBeGreaterThan(80)

  await page.reload()
  await pressed(rival(page, 'Poziom'))
  await expect(slider(page)).toHaveAttribute('aria-valuetext', '180 mm')
  await rival(page, 'Duch').click()
  await page.reload()
  await pressed(rival(page, 'Duch'))
  await rival(page, 'Poziom').click()
  await expect(slider(page)).toHaveAttribute('aria-valuetext', '180 mm')
})

test('w trakcie przesuwania zmienia się tylko suwak i tarcza, a liczenie rusza po puszczeniu', async ({ page }) => {
  await put(page, {}, '#gra')
  await rival(page, 'Poziom').click()
  const before = await percent(page)
  const cross = page.locator('.rival-board .cross')
  const spread = page.locator('.rival-board .spread')
  const radius = Number(await spread.getAttribute('rx'))
  const { x, y, width, height } = (await slider(page).boundingBox())!
  await page.mouse.move(x + 14 + 8 + ((20 - 5) / 55) * (width - 44), y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + 0.8 * width, y + height / 2, { steps: 4 })
  expect(Number(await spread.getAttribute('rx'))).toBeGreaterThan(2 * radius)
  await expect(cross).toBeVisible()
  await expect(chance(page)).toHaveText(`${before}%`)
  await page.mouse.up()
  await expect(chance(page)).toHaveText('…')
  expect(await percent(page)).toBeGreaterThan(before)
})

test('„Zacznij lega” zapisuje lega w miejscu wyboru, więc strzałka prowadzi na start', async ({ page }) => {
  await put(page, {})
  await link(page, 'Zagraj lega').click()
  await rival(page, 'Poziom').click()
  await starter(page, 'Rywal').click()
  await percent(page)
  await button(page, 'Zacznij lega').click()
  await expect(page).toHaveURL(/#leg\/.+/)
  const [leg] = await savedLegs(page)
  expect(leg).toMatchObject({ starts: 'rival', rival: { kind: 'level', sd: 20 }, open: 1 })
  expect(page.url()).toContain(leg.id)
  await button(page, 'Wstecz').click()
  await expect(heading(page, 'Rozrzut')).toBeVisible()
})

test('start w trakcie liczenia: leg zaczyna się sam, a zmiana wyboru albo wyjście go odwołuje', async ({ page }) => {
  await holdWorkers(page)
  await page.clock.install({ time: new Date(TODAY) })
  await put(page, {})
  await link(page, 'Zagraj lega').click()
  await expect(chance(page)).toHaveText('…')
  await button(page, 'Zacznij lega').click()
  // Liczenie to nie zapis, więc po 2 s nie ma ostrzeżenia, że zapis jeszcze trwa.
  await page.clock.fastForward(5000)
  await expect(button(page, 'Zaczynamy…')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await starter(page, 'Duch').click()
  await expect(button(page, 'Zacznij lega')).toBeVisible()
  await button(page, 'Zacznij lega').click()
  await rival(page, 'Poziom').click()
  await expect(button(page, 'Zacznij lega')).toBeVisible()
  await button(page, 'Zacznij lega').click()
  await button(page, 'Wstecz').click()
  await expect(heading(page, 'Rozrzut')).toBeVisible()
  await release(page)
  expect(await savedLegs(page)).toEqual([])

  await link(page, 'Zagraj lega').click()
  await button(page, 'Zacznij lega').click()
  await expect(page).toHaveURL(/#leg\/.+/, COMPUTING)
  expect(await savedLegs(page)).toHaveLength(1)
})

test('przerwany leg: pytanie w miejscu przycisku, a zgoda go usuwa', async ({ page }) => {
  // Gracz rzucił 180, 180 i 28, a Duch 180, 180 i 105.
  const old = legWith('T20 T20 T20 T20 T20 T20 T20 T20 T20 T20 T20 T20 S20 S7 S1 T19 T16 0')
  await page.setViewportSize({ width: 390, height: 664 })
  await put(page, { legs: [old] })
  await expect(page.locator('.resume')).toHaveText('Leg z Duchem: ty 113, Duch 36')
  await expect(page.locator('.actions .button')).toHaveText(['Wróć do lega', 'Nowy leg'])
  await link(page, 'Nowy leg').click()
  await percent(page)
  await button(page, 'Zacznij lega').click()
  const question = page.getByText('Przerwany leg z Duchem, 113 do 36, zostanie usunięty.')
  await expect(question).toBeVisible()
  expect(await savedLegs(page)).toHaveLength(1)
  await checkLayout(page)
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(664)
  await button(page, 'Wróć do lega').click()
  await expect(page).toHaveURL(/#leg\/leg$/)
  await button(page, 'Wstecz').click()
  await expect(heading(page, 'Rozrzut')).toBeVisible()

  await link(page, 'Nowy leg').click()
  await button(page, 'Zacznij lega').click()
  await button(page, 'Usuń i zacznij').click()
  await expect(page).toHaveURL(/#leg\/(?!leg$).+/, COMPUTING)
  const legs = await savedLegs(page)
  expect(legs.map(({ id, darts }) => [id === 'leg', darts.length])).toEqual([[false, 0]])
})

test('leg bez żadnej lotki nie jest przerwany i znika bez pytania', async ({ page }) => {
  await put(page, { legs: [legWith('')] })
  await expect(link(page, 'Zagraj lega')).toBeVisible()
  await expect(page.locator('.resume')).toHaveText('T20, 45 z 99 lotek')
  await link(page, 'Zagraj lega').click()
  await percent(page)
  await button(page, 'Zacznij lega').click()
  await expect(page).toHaveURL(/#leg\/(?!leg$).+/)
  expect(await savedLegs(page)).toHaveLength(1)
})

test('zaczyna ten, kto nie zaczynał ostatniego dzisiejszego lega, dopóki gracz nie wybierze sam', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-27T19:00:00.000Z'))
  const won = legWith('T20 T20 T20 0 0 0 T20 T20 T20 0 0 0 T20 S1 S20 0 0 0 S20 D20', { over: true })
  await put(page, { legs: [won] }, '#gra')
  await pressed(starter(page, 'Duch'))
  await rival(page, 'Poziom').click()
  await pressed(starter(page, 'Ty'))
  await starter(page, 'Rywal').click()
  await rival(page, 'Duch').click()
  await rival(page, 'Poziom').click()
  await pressed(starter(page, 'Rywal'))
})

test('bez profilu wybór rywala mówi, czego brakuje, i prowadzi do serii', async ({ page }) => {
  await page.goto('./#gra')
  await expect(page.getByText('Szanse liczymy z twoich rzutów. Potrzeba co najmniej 15 lotek.')).toBeVisible()
  await expect(link(page, 'Zmierz siebie')).toBeVisible()
  await put(page, { series: [seriesWith('a', 'T20', darts(7, TODAY))] }, '#gra')
  await expect(page.getByText('Do gry brakuje 8 lotek.')).toBeVisible()
  await expect(link(page, 'Rzucaj dalej')).toBeVisible()
  const same = darts(20, TODAY).map((dart) => ({ ...dart, x: 1 }))
  await put(page, { series: [seriesWith('a', 'T20', same)] }, '#gra')
  await expect(page.getByText('Twoje lotki leżą zbyt blisko siebie, żeby policzyć szanse.')).toBeVisible()
  // Start zostaje bez gry, ale z ekranami gracza.
  await page.goto('./')
  await expect(page.locator('.actions a')).toHaveText(['Wróć do serii', 'Twój profil', 'Gdzie celować', 'Twoje serie'])
})

test('do przerwanego lega można wrócić także bez profilu', async ({ page }) => {
  await put(page, { series: [], legs: [legWith('T20')] })
  await expect(page.locator('.actions a')).toHaveText(['Wróć do lega', 'Zmierz siebie', 'Zobacz przykład'])
  await checkLayout(page)
  await link(page, 'Wróć do lega').click()
  await expect(page).toHaveURL(/#leg\/leg$/)
})

test('po awarii obliczeń pasek pozwala spróbować ponownie', async ({ page }) => {
  await holdWorkers(page)
  await put(page, {}, '#gra')
  await expect(chance(page)).toHaveText('…')
  await page.evaluate(() => window.workers.at(-1)!.dispatchEvent(new ErrorEvent('error', { message: 'awaria' })))
  await expect(page.getByRole('alert')).toContainText('Nie udało się policzyć szans.')
  await release(page)
  await button(page, 'Spróbuj ponownie').click()
  await percent(page)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('nieudany zapis nowego lega zostawia na wyborze, a następna próba działa', async ({ page }) => {
  await put(page, {}, '#gra')
  await percent(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = () => {
      IDBObjectStore.prototype.put = put
      throw new DOMException('brak miejsca', 'QuotaExceededError')
    }
  })
  await button(page, 'Zacznij lega').click()
  await expect(page.getByRole('alert')).toContainText('Leg się nie zaczął. W telefonie brakuje miejsca.')
  await button(page, 'Zacznij lega').click()
  await expect(page).toHaveURL(/#leg\/.+/)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

// Wszystkie rozmiary po jednym liczeniu, bo to ono trwa najdłużej.
test('wybór rywala mieści się na każdym ekranie, a zmiana rywala niczego nie przesuwa', async ({ page }) => {
  await put(page, {}, '#gra')
  await percent(page)
  const bottoms: Record<string, number[]> = { Duch: [], Poziom: [] }
  for (const kind of ['Duch', 'Poziom']) {
    await rival(page, kind).click()
    await percent(page)
    for (const screen of SCREENS) {
      await test.step(`${kind}, ${screen.width} × ${screen.height}`, async () => {
        await page.setViewportSize(screen)
        await checkLayout(page)
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(screen.height)
        bottoms[kind].push((await page.locator('.rival-chance').boundingBox())!.y)
      })
    }
  }
  expect(bottoms.Duch).toEqual(bottoms.Poziom)
})
