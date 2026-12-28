import { expect, type Page, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'

// Suwak ze znacznikiem gracza, na stronie tests/board.html?suwak.
async function open(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 844 })
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html?suwak`)
  await expect(page.locator('.slider-mark')).toHaveText(['zawodowiec', 'ty', 'początkujący'])
}

test('„ty” przy żadnej celności nie zachodzi na inny podpis', async ({ page }) => {
  await open(page, 360)
  // Bez czcionki aplikacji test mierzyłby zastępczą, inną na każdym systemie.
  const fonts = await page.evaluate(async () => {
    const font = getComputedStyle(document.querySelector('.slider-mark')!)
    return (await document.fonts.load(`${font.fontSize} ${font.fontFamily}`, 'początkujący')).length
  })
  expect(fonts).toBeGreaterThan(0)
  const gaps = await page.evaluate(async () => {
    const found: [sd: number, gap: number][] = []
    for (let sd = 5; sd <= 60; sd++) {
      window.movePlayer(sd)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const boxes = [...document.querySelectorAll('.slider-mark')].map((mark) => mark.getBoundingClientRect())
      const sorted = boxes.sort((a, b) => a.left - b.left)
      for (let i = 1; i < sorted.length; i++) found.push([sd, sorted[i].left - sorted[i - 1].right])
    }
    return found
  })
  expect(gaps.length).toBeGreaterThan(56)
  for (const [sd, gap] of gaps) expect(gap, `${sd} mm`).toBeGreaterThan(3)
})

test('w trakcie ruchu zmienia się liczba, a wybór jest gotowy dopiero po puszczeniu', async ({ page }) => {
  await open(page, 390)
  const slider = page.getByLabel('Dwie trzecie lotek w kręgu')
  const commits = () => page.evaluate(() => window.commits)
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
