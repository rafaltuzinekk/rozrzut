import { expect, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'

test('prawdziwy Worker przygotowuje lega i odpowiada po każdej lotce', async ({ page }) => {
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html`)
  const found = await page.evaluate(async (path) => {
    const { createLeg } = await import(/* @vite-ignore */ path)
    const leg = createLeg()
    const round = (sd: number) => ({ shared: { shift: [0, 0], cov: [sd * sd, 0, sd * sd] }, targets: {} })
    const { milliseconds } = await leg.prepare([round(12), round(20)])
    const start = await leg.view({ thrower: 0, scores: [501, 501], remaining: 501, darts: 3 })
    // Druga lotka zaraz po pierwszej: liczy się tylko ostatnie pytanie.
    const [late, last] = await Promise.all([
      leg.view({ thrower: 0, scores: [40, 60], remaining: 40, darts: 3 }),
      leg.view({ thrower: 0, scores: [40, 60], remaining: 20, darts: 2 }),
    ])
    const wrong = await leg.view({ thrower: 1, scores: [40, 60], remaining: 61, darts: 2 }).catch((error: Error) => error.message)
    // Lista celów i widok z wybranym celem nie przeszkadzają sobie nawzajem.
    const state = { thrower: 0, scores: [60, 60], remaining: 60, darts: 3 }
    const [choices, chosen] = await Promise.all([leg.choices(state), leg.view(state, { name: 'T5' })])
    leg.dispose()
    return {
      choices: choices.length,
      chosen: [chosen.route[0].name, chosen.instead.gain === choices.find(({ name }: { name: string }) => name === 'T5').gain],
      players: milliseconds.length,
      sum: Math.round(1e9 * (start.chances[0] + start.chances[1])),
      better: start.chances[0] > 0.6,
      leaves: start.leaves,
      late,
      route: last.route.map(({ name }: { name: string }) => name),
      finish: last.finish > 0.3 && last.finish < 1,
      wrong,
    }
  }, '/rozrzut/src/engine/leg.ts')
  expect(found).toEqual({
    choices: 60,
    chosen: ['T5', true],
    players: 2,
    sum: 1e9,
    better: true,
    leaves: null,
    late: null,
    route: ['D10'],
    finish: true,
    wrong: expect.stringContaining('nie da się dojść'),
  })
})
