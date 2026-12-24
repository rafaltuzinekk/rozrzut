import { expect, type Page, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'

// Tarcza serii z lupą, na stronie tests/board.html?seria.
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html?seria`)
  await expect(page.locator('.hit').first()).toBeAttached()
})

const loupe = (page: Page) => page.locator('.loupe')
const points = (page: Page) => page.evaluate(() => window.points)

/** Miejsce punktu tarczy na ekranie: skala 0,86 px na mm przy szerokości 390 px. */
async function onScreen(page: Page, x: number, y: number): Promise<[number, number]> {
  const box = (await page.locator('.board').boundingBox())!
  return [Math.round(box.x + box.width / 2 + 0.86 * x), Math.round(box.y + box.height / 2 - 0.86 * y)]
}

/** Punkt tarczy w środku lupy. */
const inLoupe = async (page: Page) => {
  const [x, y, width] = (await loupe(page).locator('svg').getAttribute('viewBox'))!.split(' ').map(Number)
  return [x + width / 2, -(y + width / 2)]
}

test('lupa idzie za palcem, a puszczenie zapisuje dokładnie ten punkt, który pokazuje', async ({ page }) => {
  await page.mouse.move(...(await onScreen(page, 60, -40)))
  await page.mouse.down()
  await expect(loupe(page)).toHaveText('S15')
  await page.mouse.move(...(await onScreen(page, 0, 103)), { steps: 6 })
  await expect(loupe(page)).toHaveText('T20')
  expect(await points(page), 'przed puszczeniem nic się nie zapisuje').toEqual([])
  const shown = await inLoupe(page)
  await page.mouse.up()
  await expect(loupe(page)).toHaveCount(0)
  const [point, ...others] = await points(page)
  expect(others).toEqual([])
  expect(point[0]).toBeCloseTo(shown[0], 6)
  expect(point[1]).toBeCloseTo(shown[1], 6)
  expect(Math.hypot(point[0], point[1] - 103)).toBeLessThan(1)
  expect(point.map((value) => Math.round(value * 10) / 10)).toEqual(point)
})

test('zapisuje się punkt z lupy, nawet gdy palec przesunie się przy odrywaniu', async ({ page }) => {
  await page.locator('.board').evaluate((board) => {
    board.addEventListener('pointerdown', (event) => {
      board.setAttribute('data-pointer', String((event as PointerEvent).pointerId))
    })
  })
  const [x, y] = await onScreen(page, 0, 103)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(loupe(page)).toHaveText('T20')
  await page.locator('.board').evaluate(
    (board, [clientX, clientY]) => {
      const pointerId = Number(board.getAttribute('data-pointer'))
      board.dispatchEvent(new PointerEvent('pointerup', { pointerId, clientX, clientY, isPrimary: true, bubbles: true }))
    },
    [x + 12, y + 12],
  )
  await expect.poll(() => points(page)).toHaveLength(1)
  const [point] = await points(page)
  expect(Math.hypot(point[0], point[1] - 103)).toBeLessThan(1)
})

test('puszczenie za krawędzią tarczy anuluje punkt', async ({ page }) => {
  await page.mouse.move(...(await onScreen(page, 0, 200)))
  await page.mouse.down()
  await expect(loupe(page)).toHaveText('pudło')
  await page.mouse.move(...(await onScreen(page, 0, 232)))
  await expect(loupe(page)).toHaveText('anuluj')
  await page.mouse.up()
  await expect(loupe(page)).toHaveCount(0)
  expect(await points(page)).toEqual([])
})

test('obrzeże sięga prawdziwej krawędzi i mieści się na ekranie telefonu', async ({ page }) => {
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const rim = (await page.locator('.board .face > circle').first().boundingBox())!
    expect(rim.x).toBeGreaterThanOrEqual(0)
    expect(rim.x + rim.width).toBeLessThanOrEqual(width)
    expect(rim.width).toBeCloseTo(((2 * 225.5 * 0.86) / 390) * width, 0)
  }
})

test('palec: przesuwanie nie przewija strony, drugi palec i przerwany gest nic nie zapisują', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'gesty palcami da się wykonać tylko w Chromium')
  const devtools = await page.context().newCDPSession(page)
  type Finger = { x: number; y: number; id: number }
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', touchPoints: Finger[]) =>
    devtools.send('Input.dispatchTouchEvent', { type, touchPoints })
  const [x, y] = await onScreen(page, 0, -60)
  await touch('touchStart', [{ x, y, id: 1 }])
  for (let step = 1; step <= 8; step++) await touch('touchMove', [{ x, y: y - 17 * step, id: 1 }])
  // S20 jest pod palcem już krok wcześniej, więc czekamy na ostatni ruch.
  await expect.poll(async () => (await inLoupe(page))[1]).toBeGreaterThan(97)
  await expect(loupe(page)).toHaveText('S20')
  expect(await page.evaluate(() => scrollY)).toBe(0)

  const shown = await inLoupe(page)
  await touch('touchStart', [{ x, y: y - 136, id: 1 }, { x: x + 90, y, id: 2 }])
  await touch('touchMove', [{ x, y: y - 136, id: 1 }, { x: x + 60, y, id: 2 }])
  expect(await inLoupe(page), 'lupa zostaje przy pierwszym palcu').toEqual(shown)
  await touch('touchEnd', [])
  await expect.poll(() => points(page)).toHaveLength(1)

  await touch('touchStart', [{ x, y, id: 1 }])
  await expect(loupe(page)).toBeVisible()
  await touch('touchCancel', [])
  await expect(loupe(page)).toHaveCount(0)
  expect(await points(page)).toHaveLength(1)
})
