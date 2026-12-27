import { expect, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'

// Suwak z własnymi znacznikami, na stronie tests/board.html?suwak.
test('w trakcie ruchu zmienia się liczba, a wybór jest gotowy dopiero po puszczeniu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html?suwak`)
  const slider = page.getByLabel('Dwie trzecie lotek w kręgu')
  const commits = () => page.evaluate(() => window.commits)
  await expect(page.locator('.slider-mark')).toHaveText(['ty'])

  const { x, y, width, height } = (await slider.boundingBox())!
  await page.mouse.move(x + 0.3 * width, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + 0.7 * width, y + height / 2, { steps: 5 })
  const moved = Number(await slider.inputValue())
  expect(moved).toBeGreaterThan(30)
  await expect(page.locator('.spread-value')).toHaveText(`${3 * moved} mm`)
  expect(await commits()).toEqual([])
  await page.mouse.up()
  await expect.poll(commits).toEqual([moved])

  await slider.press('ArrowRight')
  await expect.poll(commits).toEqual([moved, moved + 1])
})
