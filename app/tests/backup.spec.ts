import { expect, type Page, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'
import type * as BackupModule from '../src/backup'
import type * as LegFile from '../src/game/legFile'
import type { StoredLeg } from '../src/game/legs'
import type * as Samples from '../src/game/sampleLegs'
import type * as LegStore from '../src/game/store'
import type * as SeriesStore from '../src/series/store'

declare global {
  interface Window {
    kit: {
      backup: typeof BackupModule
      legs: typeof LegStore
      series: typeof SeriesStore
      leg: StoredLeg
      legText: string
      /** Plik z jedną serią. */
      throwText: (id: string, segment: string) => string
      /** [identyfikatory serii, identyfikatory legów] z bazy. */
      saved: () => Promise<string[][]>
    }
  }
}

const open = async (page: Page) => {
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html`)
  await page.evaluate(async (root) => {
    const load = (path: string): Promise<any> => import(/* @vite-ignore */ root + path)
    const [backup, legs, series]: [typeof BackupModule, typeof LegStore, typeof SeriesStore] = await Promise.all([load('backup.ts'), load('game/store.ts'), load('series/store.ts')])
    const { sampleLeg }: typeof Samples = await load('game/sampleLegs.ts')
    const { formatLegs }: typeof LegFile = await load('game/legFile.ts')
    const leg = sampleLeg({ id: 'leg' })
    window.kit = {
      backup, legs, series, leg,
      legText: formatLegs([leg]),
      throwText: (id, segment) =>
        'session_id,target,target_x_mm,target_y_mm,throw_no,visit,dart,x_mm,y_mm,segment,time_iso,session_updated_iso\n' +
        `${id},T20,0.00,103.00,1,1,1,0,103,${segment},2026-12-20T10:00:01.000Z,2026-12-20T10:05:00.000Z\n`,
      saved: async () => [(await series.readSeries()).map(({ id }) => id), (await legs.readLegs()).map(({ id }) => id)],
    }
  }, '/rozrzut/src/')
}

test('wczytuje oba pliki naraz, a z powrotem oddaje te same legi', async ({ page }) => {
  await open(page)
  const [first, second, saved, same] = await page.evaluate(async () => {
    const { backup, legs, leg, legText, throwText, saved } = window.kit
    const files = [new File([legText], 'b.csv'), new File([throwText('seria', 'T20')], 'a.csv')]
    const counts = async () => {
      const { series, legs } = await backup.importBackup(await backup.readBackup(files))
      return [series, legs].map((plan) => [plan!.added, plan!.updated, plan!.unchanged])
    }
    const { play: _, ...rest } = leg
    return [await counts(), await counts(), await saved(), JSON.stringify((await legs.readLegs())[0]) === JSON.stringify(rest)]
  })
  expect(first).toEqual([[1, 0, 0], [1, 0, 0]])
  expect(second).toEqual([[0, 0, 1], [0, 0, 1]])
  expect(saved).toEqual([['seria'], ['leg']])
  expect(same).toBe(true)
})

test('gdy jeden plik jest zły albo zapis się nie uda, nie zmienia się nic', async ({ page }) => {
  await open(page)
  const outcomes = await page.evaluate(async () => {
    const { backup, legText, throwText, saved, legs, leg } = window.kit
    const load = async (legs: string, series: string) => {
      const files = [new File([legs], 'legi.csv'), new File([series], 'rzuty.csv')]
      const outcome = await backup.readBackup(files).then(backup.importBackup).then(() => 'wczytane', (error) => [error.name, ...(error.files ?? []).map(({ name }: { name: string }) => name)].join(' '))
      return [outcome, ...(await saved())]
    }
    const wrongSeries = await load(legText, throwText('seria', 'T1'))
    // Zły dopiero przy łączeniu: ten sam leg z tej samej chwili, ale z inną treścią.
    await legs.startLeg({ ...leg, starts: 'rival', open: 1 }, null)
    const conflict = await load(legText, throwText('seria', 'T20'))
    await legs.startLeg({ ...leg, id: 'inny', darts: [], open: 1 }, 'leg')
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'legs') throw new DOMException('brak miejsca', 'QuotaExceededError')
      return put.apply(this, args)
    }
    const full = await load(legText, throwText('seria', 'T20'))
    IDBObjectStore.prototype.put = put
    return [wrongSeries, conflict, full]
  })
  expect(outcomes).toEqual([
    ['BackupError rzuty.csv', [], []],
    ['BackupError legi.csv', [], ['leg']],
    ['QuotaExceededError', [], ['inny']],
  ])
})
