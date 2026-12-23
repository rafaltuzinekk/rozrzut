import { expect, type Page, test } from '@playwright/test'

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

const SCREENS = [
  { width: 360, height: 740 },
  { width: 390, height: 844 },
  { width: 390, height: 664 },
  { width: 1440, height: 900 },
]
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

test('przykład pokazuje profil autora, a „wstecz” wraca do ustawionego suwaka', async ({ page }) => {
  await page.goto('./')
  await slider(page).press('End')
  await page.getByRole('link', { name: 'Zobacz przykład' }).click()
  await expect(page).toHaveURL(/#przyklad$/)
  await expect(page.getByText('Profil autora, 495 lotek')).toBeVisible()
  await expect(score(page, 'Najlepszy cel')).toHaveText('44,0')
  await expect(score(page, 'Środek T20')).toHaveText('41,7')
  await expect(page.locator('.profile')).toHaveText(
    'Rozrzut w poziomie26 mmRozrzut w pionie36 mmZnoszenie9 mm w lewo, 4 mm w górę',
  )
  await expect(
    page.getByText(
      'To przewidywanie modelu. W serii z 23 grudnia, której model nie widział, autor zdobył w T20 50,2 punktu z trzech lotek. Sprawdzamy, skąd ta różnica.',
    ),
  ).toBeVisible()
  await page.goBack()
  await expect(slider(page)).toHaveAttribute('aria-valuetext', '180 mm')
})

for (const screen of SCREENS) {
  test(`przykład otwiera się z linku na ekranie ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen)
    await page.goto('./#przyklad')
    await expect(page.getByText('Profil autora, 495 lotek')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen.width)
    expect(await smallestTouch(page)).toBeGreaterThanOrEqual(44)
    await page.getByRole('link', { name: 'Wróć do suwaka' }).click()
    await expect(slider(page)).toBeVisible()
  })
}

test('„Zmierz siebie” mówi, że zapis serii będzie później', async ({ page }) => {
  for (const address of ['./', './#przyklad']) {
    await page.goto(address)
    await expect(page.getByText('Zapis serii będzie w następnej wersji.')).toHaveCount(0)
    await page.getByRole('button', { name: 'Zmierz siebie' }).click()
    await expect(page.getByRole('status')).toHaveText('Zapis serii będzie w następnej wersji.')
  }
})
