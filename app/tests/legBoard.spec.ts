import { expect, type Locator, type Page, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'

// Tarcza lega z lupą i następnym celem, na stronie tests/board.html?leg.
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html?leg`)
  await expect(page.locator('.hit').first()).toBeAttached()
})

const loupe = (page: Page) => page.locator('.loupe')
const points = (page: Page) => page.evaluate(() => window.points)
const show = (page: Page, change: Parameters<Window['showLeg']>[0]) => page.evaluate((one) => window.showLeg(one), change)

/** Środek znacznika na ekranie, jego milimetry i skala w pikselach na mm. */
const marker = (circle: Locator) =>
  circle.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect()
    const number = (name: string) => Number(element.getAttribute(name))
    return { x: left + width / 2, y: top + height / 2, scale: width / (2 * number('r')), point: [number('cx'), -number('cy')] }
  })
/** Trafienie [12, 96]: widać je i w zbliżeniu na T20, i na całej tarczy. */
const hit = (page: Page) => marker(page.locator('.hit').nth(1))
const settled = (page: Page) =>
  page.locator('.board-camera').evaluate((group) => Promise.all(group.getAnimations().map((a) => a.finished)))
const frames = (page: Page) =>
  page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))

test('pod palcem widok stoi, choć cel już jest inny, a po puszczeniu jedzie do nowego', async ({ page }) => {
  const before = await hit(page)
  const [x, y] = [Math.round(before.x), Math.round(before.y)]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(loupe(page)).toHaveText('S20')
  await show(page, { camera: 'cała' })
  await page.waitForTimeout(700)
  const held = await hit(page)
  expect(Math.hypot(held.x - before.x, held.y - before.y)).toBeLessThan(0.05)
  await page.mouse.up()
  const [point] = await points(page)
  const expected = [12 + (x - before.x) / before.scale, 96 - (y - before.y) / before.scale]
  expect(Math.hypot(point[0] - expected[0], point[1] - expected[1])).toBeLessThan(0.1)
  await settled(page)
  expect((await hit(page)).scale).toBeCloseTo(0.77, 2)
})

test('dotknięcie w trakcie przejazdu zatrzymuje widok, a puszczenie zapisuje widziany punkt', async ({ page }) => {
  await show(page, { camera: 'cała' })
  await page.locator('.board-camera').evaluate((group) => {
    const [zoom] = group.getAnimations()
    zoom.pause()
    zoom.currentTime = 150
  })
  const seen = await hit(page)
  expect(seen.scale).toBeGreaterThan(0.8)
  expect(seen.scale).toBeLessThan(1.55)
  const [x, y] = [Math.round(seen.x), Math.round(seen.y)]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.locator('.board-camera').evaluate((group) => group.getAnimations().forEach((zoom) => zoom.play()))
  await page.waitForTimeout(700)
  const held = await hit(page)
  expect(Math.hypot(held.x - seen.x, held.y - seen.y)).toBeLessThan(0.05)
  await page.mouse.up()
  const [point] = await points(page)
  const expected = [12 + (x - seen.x) / seen.scale, 96 - (y - seen.y) / seen.scale]
  expect(Math.hypot(point[0] - expected[0], point[1] - expected[1])).toBeLessThan(0.1)
  await settled(page)
  expect((await hit(page)).scale).toBeCloseTo(0.77, 2)
})

test('pierścień stoi w następnym celu, nad elipsą i pod krzyżykiem', async ({ page }) => {
  const [ring, other] = [await marker(page.locator('.next-aim')), await hit(page)]
  expect(ring.point).toEqual([-16, 90])
  expect((ring.x - other.x) / other.scale).toBeCloseTo(-28, 1)
  expect((ring.y - other.y) / other.scale).toBeCloseTo(6, 1)
  const order = await page.locator('.board-camera > *').evaluateAll((all) => all.map((one) => one.getAttribute('class')))
  expect(order.slice(0, 4)).toEqual(['face', 'spread', 'next-aim', 'cross'])
})

test('podejście rywala: cel i trafienia są kremowe, a tarcza nie przyjmuje dotknięć', async ({ page }) => {
  const color = (selector: string, name: 'fill' | 'stroke') =>
    page.locator(selector).first().evaluate((element, key) => getComputedStyle(element)[key], name)
  const [mark, cream, soft] = ['rgb(255, 216, 74)', 'rgb(243, 230, 200)', 'rgb(220, 188, 174)']
  const cross = '.cross path:last-child'
  expect([await color(cross, 'stroke'), await color('.spread', 'fill'), await color('.hit', 'fill')]).toEqual([mark, mark, 'rgb(255, 255, 255)'])
  await show(page, { rival: true, camera: 'cała' })
  expect([await color(cross, 'stroke'), await color('.spread', 'fill'), await color('.spread', 'stroke'), await color('.hit', 'fill')]).toEqual([cream, cream, cream, soft])
  await settled(page)
  const { x, y } = await hit(page)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await frames(page)
  await expect(loupe(page)).toHaveCount(0)
  await page.mouse.up()
  expect(await points(page)).toEqual([])
})

test('gdy pod palcem zaczyna rzucać rywal, lupa znika na dobre i nic się nie zapisuje', async ({ page }) => {
  const { x, y } = await hit(page)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(loupe(page)).toBeVisible()
  await show(page, { rival: true })
  await expect(loupe(page)).toHaveCount(0)
  await page.mouse.up()
  await show(page, { rival: false })
  await frames(page)
  await expect(loupe(page)).toHaveCount(0)
  expect(await points(page)).toEqual([])
})

test('dotknięcie zaczęte w podejściu rywala nic nie zapisuje, choć przed puszczeniem przyszła kolej gracza', async ({ page }) => {
  await show(page, { rival: true })
  const { x, y } = await hit(page)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await show(page, { rival: false })
  await frames(page)
  await expect(loupe(page)).toHaveCount(0)
  await page.mouse.up()
  expect(await points(page)).toEqual([])
  // Następne dotknięcie działa już jak zwykle.
  await page.mouse.down()
  await expect(loupe(page)).toBeVisible()
  await page.mouse.up()
  expect(await points(page)).toHaveLength(1)
})
