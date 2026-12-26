import { expect, type Page, test } from '@playwright/test'
import {
  button,
  checkLayout,
  count,
  darts,
  link,
  patterned,
  type Saved,
  startSeries,
  store,
  throwAt,
} from './seriesHelpers'

const back = (page: Page) => button(page, 'Wstecz')
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const slider = (page: Page) => page.getByRole('slider')
const scrolled = (page: Page) => page.evaluate(() => Math.round(scrollY))

const LONG_AGO = '2026-12-20T09:00:00.000Z'
const series = (id: string, target: string, n: number): Saved => ({
  id,
  target,
  updated: LONG_AGO,
  throws: darts(n, LONG_AGO),
})

/** Nowa karta bez historii, otwarta z linku. Baza jest ta sama. */
async function openLink(page: Page, hash: string): Promise<Page> {
  const fresh = await page.context().newPage()
  await fresh.goto(`./${hash}`)
  return fresh
}

test('start, wybór celu, seria i strzałka na start', async ({ page }) => {
  await page.goto('./')
  await slider(page).press('End')
  await expect(back(page)).toHaveCount(0)
  await link(page, 'Zmierz siebie').click()
  await button(page, 'T20').first().click()
  await throwAt(page, 0, 103)
  await back(page).click()
  await expect(slider(page)).toHaveAttribute('aria-valuetext', '180 mm')
  await expect(back(page)).toHaveCount(0)
})

test('po zmianie celu strzałka wraca do poprzedniej serii, a potem na start', async ({ page }) => {
  await page.goto('./')
  await link(page, 'Zmierz siebie').click()
  await button(page, 'T20').first().click()
  await throwAt(page, 0, 103)
  await link(page, 'Zmień cel').click()
  await button(page, 'T19').first().click()
  await expect(heading(page, 'T19')).toBeVisible()
  await throwAt(page, 0, 103)
  await throwAt(page, 0, 103)
  await back(page).click()
  await expect(heading(page, 'T20')).toBeVisible()
  await expect(count(page)).toHaveText('1')
  await back(page).click()
  await expect(slider(page)).toBeVisible()
})

for (const thrown of [1, 0]) {
  test(`wybór tego samego celu wraca do tej samej serii, lotek: ${thrown}`, async ({ page }) => {
    await page.goto('./')
    await link(page, 'Zmierz siebie').click()
    await button(page, 'T20').first().click()
    await expect(heading(page, 'T20')).toBeVisible()
    if (thrown) {
      await throwAt(page, 0, 103)
      await expect(page).toHaveURL(/#seria\/[^/]+$/)
    }
    const address = page.url()
    await link(page, 'Zmień cel').click()
    await expect(heading(page, 'W co rzucasz?')).toBeVisible()
    await button(page, 'T20').first().click()
    await expect(heading(page, 'T20')).toBeVisible()
    await expect(count(page)).toHaveText(String(thrown))
    expect(page.url()).toBe(address)
    await back(page).click()
    await expect(slider(page)).toBeVisible()
  })
}

test('lista wraca przewinięta, a nowa seria zaczyna się od góry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 400 })
  await store(page, Array.from({ length: 14 }, (_, i) => series(`s${i}`, 'T20', 5)))
  await page.locator('.row').nth(10).click()
  await link(page, 'Rzucaj dalej').scrollIntoViewIfNeeded()
  const before = await scrolled(page)
  expect(before).toBeGreaterThan(300)
  await link(page, 'Rzucaj dalej').click()
  await expect(count(page)).toHaveText('5')
  expect(await scrolled(page)).toBe(0)
  await back(page).click()
  await expect(heading(page, 'Twoje serie')).toBeVisible()
  expect(await scrolled(page)).toBe(before)

  await link(page, 'Nowa seria').click()
  await expect(heading(page, 'W co rzucasz?')).toBeVisible()
  expect(await scrolled(page), 'nowy ekran zaczyna od góry').toBe(0)
  await button(page, 'D20').last().click()
  await expect(heading(page, 'D20')).toBeVisible()
  expect(await scrolled(page), 'seria nie przejmuje przewinięcia wyboru celu').toBe(0)
})

test('odświeżenie w środku drogi nie psuje strzałki', async ({ page }) => {
  await store(page, [series('a', 'T20', 5)], '')
  await page.goto('./#serie')
  await page.locator('.row').click()
  await link(page, 'Rzucaj dalej').click()
  await expect(count(page)).toHaveText('5')
  await page.reload()
  await back(page).click()
  await expect(heading(page, 'Twoje serie')).toBeVisible()
  await page.reload()
  await back(page).click()
  await expect(slider(page)).toBeVisible()
})

test('po wejściu z linku strzałka wraca krok, a potem na ekran nadrzędny', async ({ page }) => {
  await store(page, [series('a', 'T20', 5)])
  const fresh = await openLink(page, '#seria/a')
  await link(fresh, 'Zmień cel').click()
  await expect(heading(fresh, 'W co rzucasz?')).toBeVisible()
  await back(fresh).click()
  await expect(count(fresh)).toHaveText('5')
  await back(fresh).click()
  await expect(fresh).toHaveURL(/#serie$/)
  await expect(heading(fresh, 'Twoje serie')).toBeVisible()
  await back(fresh).click()
  await expect(slider(fresh)).toBeVisible()
})

test('strzałka działa na zmianę z „wstecz” i „dalej” przeglądarki', async ({ page }) => {
  await store(page, [series('a', 'T20', 5)])
  const fresh = await openLink(page, '')
  await fresh.goto('./#serie')
  await fresh.locator('.row').click()
  await link(fresh, 'Rzucaj dalej').click()
  await expect(count(fresh)).toHaveText('5')
  await back(fresh).click()
  await expect(heading(fresh, 'Twoje serie')).toBeVisible()
  await fresh.goForward()
  await expect(count(fresh)).toHaveText('5')
  await fresh.goBack()
  await expect(heading(fresh, 'Twoje serie')).toBeVisible()
  await back(fresh).click()
  await expect(slider(fresh)).toBeVisible()
  await fresh.goForward()
  await fresh.goForward()
  await expect(count(fresh)).toHaveText('5')
  await back(fresh).click()
  await expect(heading(fresh, 'Twoje serie')).toBeVisible()
  await back(fresh).click()
  await expect(slider(fresh)).toBeVisible()
})

test('profil wraca do wybranego celu i miejsca, a otwarty od nowa zaczyna od „Razem” i od góry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  const throws = (target: string, id: string): Saved => ({ ...series(id, target, 0), throws: patterned(target, 40, [5, 5, 25, 30], LONG_AGO) })
  await store(page, [throws('T20', 'a'), throws('D16', 'b')], '')
  await page.goto('./#profil')
  await button(page, 'D16').click()
  await expect(page.locator('.measure').first()).toBeVisible()
  await page.evaluate(() => scrollTo(0, 300))
  await link(page, 'Gdzie celować').click()
  await expect(heading(page, 'Gdzie celować')).toBeVisible()
  expect(await scrolled(page)).toBe(0)
  await back(page).click()
  await expect(button(page, 'D16')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => scrolled(page)).toBe(300)

  // Zmiana rzutów w międzyczasie: profil liczy się od nowa, a przewinięcie wraca razem z wierszami.
  await page.goto('./#seria/a')
  await throwAt(page, 0, 103)
  await back(page).click()
  await expect(button(page, 'D16')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => scrolled(page)).toBe(300)

  await back(page).click()
  await expect(slider(page)).toBeVisible()
  await page.goto('./#profil')
  await expect(button(page, 'Razem')).toHaveAttribute('aria-pressed', 'true')
  expect(await scrolled(page)).toBe(0)
})

test('każdy ekran poza startem otwarty z linku ma strzałkę na ekran nadrzędny', async ({ page }) => {
  for (const [hash, parent] of [
    ['#cel', /\/#?$/],
    ['#nowa-seria', /\/#?$/],
    ['#serie', /\/#?$/],
    ['#przyklad', /\/#?$/],
    ['#profil', /\/#?$/],
    ['#gdzie-celowac', /#profil$/],
    ['#seria/nowa/T20/x', /#serie$/],
    ['#seria/nie-ma', /#serie$/],
  ] as const) {
    const fresh = await openLink(page, hash)
    await back(fresh).click()
    await expect(fresh, hash).toHaveURL(parent)
    await fresh.close()
  }
})

test.describe('iPhone', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1',
    viewport: { width: 360, height: 740 },
  })

  test('podpowiedź o ekranie głównym też ma strzałkę', async ({ page }) => {
    await page.goto('./')
    await link(page, 'Zmierz siebie').click()
    await expect(page.getByRole('heading', { name: /^Najpierw dodaj/ })).toBeVisible()
    await checkLayout(page)
    await back(page).click()
    await expect(slider(page)).toBeVisible()
  })
})

test('nagłówek ma 84 px, a w serii prowadzi do zmiany celu, a nie do listy', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await startSeries(page, 'T20')
  await expect(link(page, 'Twoje serie')).toHaveCount(0)
  for (const hash of ['#serie', '#cel', '#seria/nowa/D16/x']) {
    await page.goto(`./${hash}`)
    await expect(back(page)).toBeVisible()
    const top = (await page.locator('.top').boundingBox())!
    expect([top.y, top.height], hash).toEqual([0, 84])
    expect(await back(page).boundingBox(), hash).toEqual({ x: 20, y: 20, width: 44, height: 44 })
  }
})
