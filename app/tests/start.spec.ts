import { expect, type Page, test } from '@playwright/test'
import { button, checkLayout, count, darts, link, patterned, SCREENS, store, throwAt } from './seriesHelpers'

test('pismo z aplikacji ma polskie litery', async ({ page }) => {
  const elsewhere: string[] = []
  page.on('request', (request) => {
    if (!request.url().startsWith('http://localhost:')) elsewhere.push(request.url())
  })
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Rozrzut' })).toBeVisible()
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts].filter((font) => font.status === 'loaded').map((font) => `${font.family} ${font.unicodeRange}`)
  })
  // Litery ą, ę, ł i ś są w osobnym pliku latin-ext, który zaczyna się od U+0100.
  for (const family of ['Sofia Sans Extra Condensed Variable', 'Sofia Sans Semi Condensed Variable']) {
    expect(loaded.filter((name) => name.replaceAll('"', '').startsWith(family)), family).not.toHaveLength(0)
  }
  expect(loaded.some((name) => name.includes('Semi Condensed') && /U\+0*100-/i.test(name))).toBe(true)
  expect(elsewhere).toEqual([])
})

const slider = (page: Page) => page.getByRole('slider', { name: 'Dwie trzecie lotek w kręgu' })
const score = (page: Page, name: string) => page.locator('.score', { hasText: name }).locator('dd')

/** Najmniejszy wymiar każdego elementu do dotykania. */
const smallestTouch = (page: Page) =>
  page.locator('a, button, input').evaluateAll((all) =>
    Math.min(...all.flatMap((e) => [e.getBoundingClientRect().width, e.getBoundingClientRect().height])),
  )

for (const screen of SCREENS) {
  test(`start mieści się na ekranie ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen)
    await page.goto('./')
    const board = (await page.getByRole('img').boundingBox())!
    const range = (await slider(page).boundingBox())!
    expect(board.y + board.height).toBeLessThanOrEqual(screen.height)
    expect(range.y + range.height, 'suwak widać bez przewijania').toBeLessThanOrEqual(screen.height)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen.width)
    expect(await smallestTouch(page)).toBeGreaterThanOrEqual(44)
    if (screen.width >= 900) {
      expect(range.x, 'suwak na prawo od tarczy').toBeGreaterThan(board.x + board.width)
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(screen.height)
    }
  })

  test(`etykieta suwaka jest w jednym wierszu na ekranie ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen)
    await page.goto('./')
    const label = page.locator('.spread-label')
    // Zapasowy krój ma inną wysokość, więc mierzymy dopiero po wczytaniu właściwego.
    await page.evaluate(() => document.fonts.ready.then(() => {}))
    const heights: number[] = []
    for (const key of ['Home', 'End']) {
      await slider(page).press(key)
      heights.push((await label.boundingBox())!.height)
    }
    await expect(label).toHaveText('Dwie trzecie lotek w kręgu180 mm')
    expect(heights[0]).toBe(heights[1])
    // Jeden wiersz tekstu 18 px ma jeden prostokąt.
    expect(await label.locator('label').evaluate((element) => element.getClientRects().length)).toBe(1)
    const overlap = await label.evaluate((element) => {
      const [text, value] = [...element.children].map((child) => {
        const range = document.createRange()
        range.selectNodeContents(child)
        return range.getBoundingClientRect()
      })
      return { gap: value.left - text.right, textHeight: text.height, right: value.right }
    })
    expect(overlap.gap).toBeGreaterThan(8)
    expect(overlap.textHeight).toBeLessThan(30)
    expect(overlap.right).toBeLessThanOrEqual(screen.width)
  })
}

test('suwak zmienia cel i punkty, a przy 48 → 51 mm cel przeskakuje na drugą stronę tarczy', async ({ page }) => {
  await page.goto('./')
  await expect(score(page, 'Najlepszy cel')).toHaveText('46,6')
  await expect(score(page, 'Środek T20')).toHaveText('43,8')
  const range = slider(page)
  const cross = page.locator('.cross')
  await range.press('Home')
  await expect(score(page, 'Najlepszy cel')).toHaveText('129,0')
  for (let sd = 5; sd < 16; sd++) await range.press('ArrowRight')
  await expect(range).toHaveAttribute('aria-valuetext', '48 mm')
  await expect(score(page, 'Najlepszy cel')).toHaveText('62,1')
  const bull = (await page.getByRole('img').boundingBox())!
  const above = (await cross.boundingBox())!
  await range.press('ArrowRight')
  await expect(range).toHaveAttribute('aria-valuetext', '51 mm')
  await expect(score(page, 'Najlepszy cel')).toHaveText('59,2')
  const below = (await cross.boundingBox())!
  expect(above.y + above.height).toBeLessThan(bull.y + bull.height / 2)
  expect(below.y).toBeGreaterThan(bull.y + bull.height / 2)
  await range.press('End')
  await expect(score(page, 'Najlepszy cel')).toHaveText('37,3')
})

test('uchwyt da się przeciągnąć, a podpisy leżą pod jego położeniami', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./')
  const range = slider(page)
  const { y, height } = (await range.boundingBox())!
  // Kreska podpisu ma 2 px i jest na początku („zawodowiec”) albo na środku napisu.
  const marks = page.locator('.slider-mark')
  const boxes = [(await marks.nth(0).boundingBox())!, (await marks.nth(1).boundingBox())!, (await marks.nth(2).boundingBox())!]
  const ticks = [boxes[0].x + 1, boxes[1].x + boxes[1].width / 2, boxes[2].x + boxes[2].width / 2]
  // 18 px nad środkiem uchwytu: pole dotyku jest większe niż widoczne kółko.
  const above = y + height / 2 - 18
  let from = 20 + 8 + ((26 - 5) / 55) * (350 - 16)
  for (const [i, diameter] of ['24 mm', '93 mm', '150 mm'].entries()) {
    await page.mouse.move(from, above)
    await page.mouse.down()
    await page.mouse.move(ticks[i], above, { steps: 5 })
    await page.mouse.up()
    await expect(range).toHaveAttribute('aria-valuetext', diameter)
    from = ticks[i]
  }
})

const YELLOW = 'rgb(255, 216, 74)'
/** Lotki z rozrzutem, z którego da się policzyć szanse. */
const playable = (n: number, time: string) => patterned('T20', n, [-8, 4, 24, 28], time)

test('„Zmierz siebie” jest głównym przyciskiem i prowadzi do wyboru celu', async ({ page }) => {
  await page.goto('./')
  await expect(page.locator('.actions a').first()).toHaveText('Zmierz siebie')
  await expect(page.locator('.actions a').first()).toHaveCSS('background-color', YELLOW)
  await expect(page.locator('.actions a').nth(1)).not.toHaveCSS('background-color', YELLOW)
  await link(page, 'Zmierz siebie').click()
  await expect(page.getByRole('heading', { name: 'W co rzucasz?' })).toBeVisible()
})

test('start wraca do niedokończonej serii, a po pełnej znów ma „Zmierz siebie”', async ({ page }) => {
  const [earlier, later] = ['2026-12-20T10:00:00.000Z', '2026-12-21T10:00:00.000Z']
  await store(
    page,
    [
      { id: 'a', target: 'D16', updated: earlier, throws: darts(5, earlier) },
      { id: 'b', target: 'BULL', updated: later, throws: darts(98, later) },
    ],
    '',
  )
  await expect(page.locator('.resume')).toHaveText('Środek, 98 z 99 lotek')
  await expect(link(page, 'Zmierz siebie')).toHaveCount(0)
  await link(page, 'Wróć do serii').click()
  await expect(count(page)).toHaveText('98')
  // Wszystkie lotki leżą na jednej wysokości, więc nie ma jeszcze z czego grać i start jest bez zmian.
  await throwAt(page, 0, 103)
  await page.goBack()
  await expect(link(page, 'Zmierz siebie')).toBeVisible()
  await expect(page.locator('.resume')).toHaveCount(0)
})

test('od 15 lotek start prowadzi do gry, profilu i mapy, a wcześniej do przykładu', async ({ page }) => {
  const time = '2026-12-20T10:00:00.000Z'
  const links = page.locator('.actions a')
  const bounced = { x: null, y: null, segment: 'X', time }
  await page.goto('./')
  await expect(links).toHaveText(['Zmierz siebie', 'Zobacz przykład'])
  await store(page, [{ id: 'a', target: 'T20', updated: time, throws: [...darts(14, time), bounced] }], '')
  await expect(links).toHaveText(['Wróć do serii', 'Zobacz przykład', 'Twoje serie'])
  await store(page, [{ id: 'a', target: 'T20', updated: time, throws: playable(15, time) }], '')
  await expect(links).toHaveText(['Zagraj lega', 'Wróć do serii', 'Twój profil', 'Gdzie celować', 'Twoje serie'])
  await expect(links.first()).toHaveCSS('background-color', YELLOW)
  await expect(links.nth(1)).not.toHaveCSS('background-color', YELLOW)
  for (const [name, heading] of [['Twój profil', 'Twój profil'], ['Gdzie celować', 'Gdzie celować'], ['Twoje serie', 'Twoje serie']]) {
    await link(page, name).click()
    await expect(page.getByRole('heading', { name: heading })).toBeVisible()
    await button(page, 'Wstecz').click()
  }
  await expect(slider(page)).toBeVisible()
  await store(page, [{ id: 'a', target: 'T20', updated: time, throws: playable(99, time) }], '')
  await expect(links).toHaveText(['Zagraj lega', 'Nowa seria', 'Twój profil', 'Gdzie celować', 'Twoje serie'])
  await link(page, 'Nowa seria').click()
  await expect(page.getByRole('heading', { name: 'W co rzucasz?' })).toBeVisible()
})

for (const screen of SCREENS) {
  test(`start z niedokończoną serią mieści się na ekranie ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen)
    const time = '2026-12-20T10:00:00.000Z'
    await store(page, [{ id: 'a', target: 'T20', updated: time, throws: playable(23, time) }], '')
    await expect(page.locator('.resume')).toHaveText('T20, 23 z 99 lotek')
    await checkLayout(page)
    const range = (await slider(page).boundingBox())!
    expect(range.y + range.height, 'suwak widać bez przewijania').toBeLessThanOrEqual(screen.height)
    if (screen.height >= 740) {
      const main = (await link(page, 'Zagraj lega').boundingBox())!
      expect(main.y + main.height).toBeLessThanOrEqual(screen.height)
      const more = (await link(page, 'Twoje serie').boundingBox())!
      expect(more.y).toBeGreaterThan(main.y + main.height)
      expect(more.y + more.height, 'także rząd pod głównym przyciskiem').toBeLessThanOrEqual(screen.height)
    }
  })
}

const PHONES = {
  iPhone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1',
  Android: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36',
}

for (const [phone, userAgent] of Object.entries(PHONES)) {
  test.describe(phone, () => {
    test.use({ userAgent, viewport: { width: 360, height: 740 } })

    test('przed pierwszą serią podpowiada ekran główny, a potem już nie', async ({ page }) => {
      await page.goto('./')
      await link(page, 'Zmierz siebie').click()
      await expect(page.getByRole('heading', { name: 'Najpierw dodaj aplikację do ekranu głównego' })).toBeVisible()
      const own = phone === 'iPhone' ? '„Do ekranu początkowego”' : '„Zainstaluj aplikację”'
      await expect(page.getByRole('list')).toContainText(own)
      await checkLayout(page)
      await page.locator('.hint-skip button').click()
      await button(page, 'T20').first().click()
      await throwAt(page, 0, 103)
      await link(page, 'Zmień cel').click()
      await expect(page.getByRole('heading', { name: 'W co rzucasz?' })).toBeVisible()
    })

    test('w aplikacji z ekranu głównego nie ma podpowiedzi', async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
      await page.goto('./#cel')
      await expect(page.getByRole('heading', { name: 'W co rzucasz?' })).toBeVisible()
    })
  })
}

test('kto ma plik z rzutami, trafia z wyboru celu do wczytania', async ({ page }) => {
  await page.goto('./#cel')
  await expect(page.getByRole('heading', { name: 'W co rzucasz?' })).toBeVisible()
  await checkLayout(page)
  await link(page, 'Masz plik z rzutami? Wczytaj go').click()
  await expect(button(page, 'Wczytaj kopię')).toBeVisible()
  const time = '2026-12-20T10:00:00.000Z'
  await store(page, [{ id: 'a', target: 'T20', updated: time, throws: darts(1, time) }], '#cel')
  await expect(button(page, 'T20').first()).toBeEnabled()
  await expect(page.getByText('Masz plik z rzutami?')).toHaveCount(0)
})

test('nowa seria prosi przeglądarkę o trwały zapis, a odmowa nie przeszkadza', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { asked: 0 })
    StorageManager.prototype.persist = () => {
      ;(window as unknown as { asked: number }).asked += 1
      return Promise.reject(new Error('nie'))
    }
  })
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
  await page.goto('./#cel')
  await button(page, 'T20').first().click()
  await throwAt(page, 0, 103)
  expect(await page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(1)
  expect(errors).toEqual([])
})
