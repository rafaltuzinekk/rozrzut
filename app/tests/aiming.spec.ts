import { expect, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'
import { startSeries, throwAt } from './seriesHelpers'

test('prawdziwy Worker podaje profil, mapę, nowy wynik i wartość w miejscu', async ({ page }) => {
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html`)
  const found = await page.evaluate(async (path) => {
    const { createAiming } = await import(/* @vite-ignore */ path)
    const throws = Array.from({ length: 30 }, (_, i) => {
      const [x, y] = [Math.round(200 * Math.sin(i * 7)) / 10, Math.round(103 + 25 * Math.cos(i * 4))]
      return { x, y, segment: 'S20', time: '2026-12-25T10:00:00.000Z' }
    })
    const series = [{ id: 'a', target: 'T20', updated: '2026-12-25T10:00:00.000Z', throws }]
    const seen: string[] = []
    return new Promise((resolve, reject) => {
      const aiming = createAiming(async (state: any) => {
        seen.push(state.status === 'computing' ? `liczy, profil: ${state.estimate ? 'jest' : 'brak'}` : state.status)
        if (state.status === 'error') return reject(new Error(state.message))
        if (state.status !== 'ready') return
        if (state.advice.score === 501) return aiming.setScore(40)
        const place = await aiming.placeAt([0, 180])
        aiming.dispose()
        const { best, simple, map } = state.advice
        resolve({ seen, stage: state.stage, simple: simple.name, place: place.name, size: map.length, good: best.value <= place.value })
      })
      aiming.request(series, 501)
    })
  }, '/rozrzut/src/engine/aiming.ts')
  expect(found).toEqual({
    seen: ['liczy, profil: brak', 'liczy, profil: jest', 'ready', 'ready'],
    stage: 'basic',
    simple: 'D20',
    place: 'D20',
    size: 381 * 381,
    good: true,
  })
})

test('zapisywanie lotek nie uruchamia obliczeń', async ({ page }) => {
  let workers = 0
  page.on('worker', () => (workers += 1))
  await startSeries(page, 'T20')
  for (const x of [-10, 0, 10, 20]) await throwAt(page, x, 100)
  await page.getByRole('button', { name: /cofnij/i }).first().click()
  await page.goto('./#serie')
  await expect(page.getByText('T20').first()).toBeVisible()
  expect(workers).toBe(0)
})
