import { expect, type Locator, type Page, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'

type Point = readonly [number, number]
declare global {
  interface Window {
    points: Point[]
    hits: Point[]
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html`)
  await expect(page.locator('.hit').first()).toBeAttached()
  // Nad tarczą są przyciski z tekstem, więc po wczytaniu czcionki tarcza się przesuwa.
  await page.evaluate(() => document.fonts.load(`18px ${getComputedStyle(document.body).fontFamily}`, 'cała'))
})

/** Środek narysowanego znacznika na ekranie i skala w pikselach na mm: r znacznika jest w mm. */
const middle = (marker: Locator) =>
  marker.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect()
    return [left + width / 2, top + height / 2, width / (2 * Number(element.getAttribute('r')))] as const
  })

/**
 * Dotyka każdego widocznego znacznika i porównuje zwrócony punkt z jego milimetrami.
 *
 * WebKit podaje położenie wskaźnika w pełnych pikselach, więc klikamy w pełny piksel i doliczamy
 * jego odległość od środka znacznika, zmierzoną na rysunku.
 */
async function checkMarkers(page: Page): Promise<number> {
  const hits = await page.evaluate(() => window.hits)
  const box = (await page.locator('.board').boundingBox())!
  let checked = 0
  for (const [i, hit] of hits.entries()) {
    const [x, y, scale] = await middle(page.locator('.hit').nth(i))
    if (x < box.x || x > box.x + box.width || y < box.y || y > box.y + box.height) continue
    const [clickX, clickY] = [Math.round(x), Math.round(y)]
    await page.mouse.click(clickX, clickY)
    const point = await page.evaluate(() => window.points.pop())
    expect(point, `znacznik ${hit}`).toBeDefined()
    const expected = [hit[0] + (clickX - x) / scale, hit[1] - (clickY - y) / scale]
    const error = Math.hypot(point![0] - expected[0], point![1] - expected[1])
    expect(error, `znacznik ${hit}`).toBeLessThan(0.1)
    checked += 1
  }
  return checked
}

const settled = (page: Page) =>
  page.locator('.board-camera').evaluate((group) => Promise.all(group.getAnimations().map((a) => a.finished)))

for (const width of [360, 390, 1440]) {
  test(`dotknięty znacznik zwraca swoje milimetry przy ${width} px i każdym zbliżeniu`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    for (const camera of ['cała', 'T20', 'D16', 'środek']) {
      await page.getByRole('button', { name: camera }).click()
      await settled(page)
      expect(await checkMarkers(page), camera).toBeGreaterThan(0)
    }
  })
}

test('dotknięcie w trakcie zbliżania zwraca punkt, który widać', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'D16' }).click()
  await page.locator('.board-camera').evaluate((group) => {
    const [zoom] = group.getAnimations()
    zoom.pause()
    zoom.currentTime = 150
  })
  expect(await checkMarkers(page)).toBeGreaterThan(0)
})

test('stuknięcie palcem daje jeden punkt', async ({ page }) => {
  // Pełny piksel z tego samego powodu co w checkMarkers.
  const [x, y, scale] = await middle(page.locator('.hit').nth(1))
  const [tapX, tapY] = [Math.round(x), Math.round(y)]
  await page.touchscreen.tap(tapX, tapY)
  const points = await page.evaluate(() => window.points)
  expect(points).toHaveLength(1)
  const expected = [12 + (tapX - x) / scale, 96 - (tapY - y) / scale]
  expect(Math.hypot(points[0][0] - expected[0], points[0][1] - expected[1])).toBeLessThan(0.1)
})

test('przewijanie strony palcem po tarczy nie daje punktu', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'gest przewijania da się wykonać tylko w Chromium')
  await page.setViewportSize({ width: 390, height: 600 })
  const devtools = await page.context().newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    devtools.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: 195, y }] })
  await touch('touchStart', 300)
  for (let y = 280; y >= 100; y -= 20) await touch('touchMove', y)
  await touch('touchEnd')
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100)
  expect(await page.evaluate(() => window.points)).toEqual([])
})

test('ograniczenie ruchu wyłącza przejście', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'T20' }).click()
  expect(await page.locator('.board-camera').evaluate((group) => group.getAnimations().length)).toBe(0)
})
