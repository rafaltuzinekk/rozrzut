import { expect, type Page, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'
import type * as GameModule from '../src/game/game'
import type { StoredLeg } from '../src/game/legs'
import type * as LegStore from '../src/game/store'
import type * as Cases from '../src/profileCases'

declare global {
  interface Window {
    /** Rozgrywa lega do count lotek albo do końca. Za gracza też rzuca symulacja. */
    playLeg: (game: GameModule.Game, count?: number) => Promise<StoredLeg>
    createGame: typeof GameModule.createGame
    legStore: typeof LegStore
    series: ReturnType<typeof Cases.seriesOf>[]
  }
}

async function open(page: Page): Promise<void> {
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html`)
  await page.evaluate(async (root) => {
    const load = (path: string): Promise<any> => import(/* @vite-ignore */ root + path)
    const { createGame, simulatedMark }: typeof GameModule = await load('game/game.ts')
    const { SERIES_CASES }: typeof Cases = await load('profileCases.ts')
    window.legStore = await load('game/store.ts')
    window.series = SERIES_CASES.find(({ name }) => name === 'dwa cele z pudłami i odbitymi')!.series
    window.createGame = createGame
    window.playLeg = async (game, count = Infinity) => {
      // Ekran czeka na kompletny stan tak samo: przez subscribe.
      const ready = () =>
        new Promise<void>((resolve) => {
          const check = () => {
            const { status, view } = game.state()
            if (!view && status !== 'finished' && status !== 'failed') return
            stop()
            resolve()
          }
          const stop = game.subscribe(check)
          check()
        })
      for (await ready(); game.state().status === 'playing' && game.state().leg!.darts.length < count; await ready()) {
        const { leg, position, view } = game.state()
        if (position!.side === 'player') await game.mark(simulatedMark(leg!, position!, view!))
        else await game.throwRival()
      }
      return game.state().leg!
    }
  }, '/rozrzut/src/')
}

test('cały leg na prawdziwym Workerze, przerwany w środku podejścia rywala, kończy się tak jak bez przerwy', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page)
  const before = await page.evaluate(async () => {
    const game = window.createGame()
    await game.start({ series: window.series, rival: { kind: 'level', sd: 20 }, starts: 'player', replaces: null })
    return window.playLeg(game, 5)
  })
  expect(before.darts).toHaveLength(5)

  await page.reload()
  await open(page)
  const { resumed, whole, saved } = await page.evaluate(async () => {
    const unfinished = (await window.legStore.readOpenLeg())!
    const game = window.createGame()
    await game.resume(unfinished)
    const resumed = await window.playLeg(game)
    // Ten sam leg od pierwszej lotki, bez przerwy. W tej samej grze, żeby gracze nie liczyli się jeszcze raz.
    await game.resume(await window.legStore.startLeg({ ...resumed, id: 'bez przerwy', darts: [], open: 1 }, null))
    const whole = await window.playLeg(game)
    game.close()
    return { resumed, whole, saved: await window.legStore.readLegs() }
  })
  const hits = (leg: StoredLeg) => leg.darts.map(({ time: _, ...dart }) => dart)
  expect(resumed.darts.slice(0, 5)).toEqual(before.darts)
  expect(resumed.darts.length).toBeGreaterThan(18)
  expect(hits(resumed)).toEqual(hits(whole))
  expect(saved.map(({ open }) => open ?? 0)).toEqual([0, 0])
  expect(saved.find(({ id }) => id === resumed.id)).toEqual(resumed)
})
