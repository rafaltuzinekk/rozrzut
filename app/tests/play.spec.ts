import { expect, type Page, test } from '@playwright/test'
import { segmentAt } from '../src/engine/board'
import {
  authorLeg,
  COMPUTING,
  failNextWrite,
  holdWorkers,
  type LegOptions,
  legWith,
  pause,
  put,
  release,
  savedLegs,
  settled,
  stopClock,
  tap,
} from './legHelpers'
import type { StoredLeg } from '../src/game/legs'
import { button, checkLayout, link, moves, SCREENS, slide } from './seriesHelpers'

test.setTimeout(90_000)

const counter = (page: Page) => page.locator('.counter-score')
const rivalScore = (page: Page) => page.locator('.rival-score')
const cells = (page: Page) => page.locator('.cell')
const thrown = (page: Page) => page.locator('.thrown li')
const heading = (page: Page, name: string) => page.getByRole('heading', { name })
const savedDarts = async (page: Page) => (await savedLegs(page))[0].darts
/** Leg z bazy, z policzoną drogą i stojącym zegarem. */
const open = (page: Page, segments: string, options?: LegOptions) => openLegs(page, [legWith(segments, options)])
async function openLegs(page: Page, legs: StoredLeg[]): Promise<void> {
  await stopClock(page)
  await put(page, { legs }, '#leg/leg')
  await pause(page)
  await expect(cells(page).first()).toBeVisible(COMPUTING)
}

type Panel = '.rival-row' | '.counter'
/** Mały panel: trzy pola z poprzedniego podejścia, suma i wynik. */
async function small(page: Page, panel: Panel, fields: string[], sum: string, score: string): Promise<void> {
  await expect(page.locator(`${panel} .last-visit li`)).toHaveText(fields)
  await expect(page.locator(`${panel} .last-visit b`)).toHaveText(sum)
  await expect(page.locator(`${panel} .panel-score`)).toHaveText(score)
  await expect(page.locator(`${panel} .panel-score`)).toHaveCSS('font-size', '54px')
  await expect(page.locator(`${panel} .pips`)).toHaveCount(0)
}
/** Duży panel tego, kto rzuca: licznik i lotki w ręce. */
async function big(page: Page, panel: Panel, score: string, inHand: number): Promise<void> {
  await expect(page.locator(`${panel} .panel-score`)).toHaveText(score)
  await expect(page.locator(`${panel} .panel-score`)).toHaveCSS('font-size', '160px')
  await expect(page.locator(`${panel} .pips .on`)).toHaveCount(inHand)
  await expect(page.locator(`${panel} .last-visit`)).toHaveCount(0)
}
/** Następna lotka rywala po podanym czasie. */
async function rivalThrows(page: Page, delay: number, thrownNow: number): Promise<void> {
  await page.clock.runFor(delay)
  await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(thrownNow)
}
const panelsStill = (page: Page) =>
  page.locator('.leg-scores').evaluate((scores) => Promise.all(scores.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => {}))

/** Wysokość paneli, początek wykresu szans i najmniejszy odstęp w poziomie między widocznymi częściami panelu. */
const measure = (page: Page) =>
  page.locator('.leg-scores').evaluate((scores) => {
    const gaps = [...scores.querySelectorAll('.panel')].map((panel) => {
      const box = (element: Element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        return range.getBoundingClientRect()
      }
      const group = (selector: string) => [...panel.querySelectorAll(selector)].map(box)
      const last = panel.querySelector('.last-visit')
      const shown = last && Number(getComputedStyle(last).opacity) > 0.01
      const fields = [...panel.querySelectorAll('.last-visit li')].map((one) => [one.getBoundingClientRect()])
      const columns = [group('.panel-player > *'), ...(shown ? [...fields, group('.last-visit b')] : []), group('.panel-score')]
      return Math.min(
        ...columns.slice(1).map((next, i) => Math.min(...next.map(({ left }) => left)) - Math.max(...columns[i].map(({ right }) => right))),
      )
    })
    return {
      height: scores.getBoundingClientRect().height,
      panels: [...scores.querySelectorAll('.panel')].map((one) => one.getBoundingClientRect().height),
      chances: document.querySelector('.chances')!.getBoundingClientRect().top,
      gap: Math.min(...gaps),
    }
  })

const T19 = [-31.8, -98] as const
const T20 = [0, 103] as const
const T18 = [60.5, 83.3] as const
const D18 = [97.6, 134.3] as const

test('cały leg od 501 do zera dotknięciami: w zbliżeniu i na całej tarczy', async ({ page }) => {
  await open(page, '')
  const touched: [number, number][] = []
  const visit = async (places: readonly (readonly [number, number])[], scores: number[]) => {
    for (const [i, [x, y]] of places.entries()) {
      await expect(button(page, 'Pudło')).toBeEnabled(COMPUTING)
      touched.push(await tap(page, x, y))
      // Po ostatniej lotce zamiast licznika jest koniec lega.
      if (scores[i]) await expect(counter(page)).toHaveText(String(scores[i]))
      else await expect(heading(page, 'Wygrywasz')).toBeVisible()
    }
    const own = (await savedDarts(page)).filter((_, i) => i % 6 < 3).slice(-3)
    for (const [i, dart] of own.entries()) {
      const [x, y] = touched[touched.length - 3 + i]
      expect(Math.hypot(dart.x! - x, dart.y! - y)).toBeLessThan(0.1)
      expect(dart.segment).toBe(segmentAt(...places[i]))
    }
  }
  const rival = async () => {
    await expect(button(page, 'Pomiń')).toBeVisible()
    await button(page, 'Pomiń').click()
    await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(0)
  }
  await expect(cells(page)).toHaveText(['S19'])
  await visit([T19, T19, T19], [444, 387, 330])
  await rival()
  await button(page, 'Cała tarcza').click()
  await expect(button(page, 'Zbliżenie')).toBeVisible()
  await visit([T20, T20, T20], [270, 210, 150])
  await rival()
  await visit([T20, T18, D18], [90, 36, 0])
  await expect(page.locator('.end-chart')).toContainText('D18100%')
  const [leg] = await savedLegs(page)
  expect([leg.darts.length, leg.open]).toEqual([15, undefined])
  // W tle liczy się rewanż, więc szansa po cofnięciu może się spóźnić, a na wynik ekran czeka wtedy 0,1 s.
  await page.clock.resume()
  await button(page, 'Cofnij').click()
  await expect(counter(page)).toHaveText('36')
  expect((await savedLegs(page))[0].open).toBe(1)
})

test('lupa w legu stoi w rogu, gdy palec przechodzi przez środek, i jest nad przyciskami', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 793 })
  await put(page, { legs: [legWith('')] }, '#leg/leg')
  await expect(button(page, 'Pudło')).toBeEnabled(COMPUTING)
  await settled(page)
  const [left, right] = [[4, 4], [239, 4]]
  await page.mouse.move(230, 150)
  await page.mouse.down()
  const across = [...(await slide(page, 230, 186, 150)), ...(await slide(page, 190, 206, 150))]
  expect(moves(across)).toEqual([left])
  expect(new Set(across.map(({ center }) => center)).size, 'wnętrze zmienia się przy każdym ruchu').toBe(12)
  /** Co widać na środku przycisku: lupa przepuszcza dotknięcia, więc na chwilę je przyjmuje. */
  const covers = (name: string) =>
    button(page, name).evaluate((element) => {
      const loupe = document.querySelector<HTMLElement>('.loupe')!
      const { left, top, width, height } = element.getBoundingClientRect()
      loupe.style.pointerEvents = 'auto'
      const shown = document.elementFromPoint(left + width / 2, top + height / 2)
      loupe.style.pointerEvents = ''
      return loupe.contains(shown)
    })
  expect(await covers('Wstecz')).toBe(true)
  expect(moves(await slide(page, 202, 90, 150))).toEqual([left, right])
  expect(await covers('Cała tarcza')).toBe(true)
  const back = await slide(page, 94, 206, 150)
  expect(moves(back), 'po powrocie na środek zostaje').toEqual([right])
  await page.mouse.up()
  await expect(thrown(page).first()).not.toBeEmpty()
  const [x, y, width] = back.at(-1)!.center.split(' ').map(Number)
  const [dart, ...others] = await savedDarts(page)
  expect(others).toEqual([])
  expect([dart.x, dart.y]).toEqual([expect.closeTo(x + width / 2, 6), expect.closeTo(-(y + width / 2), 6)])
})

test('panele jak we wzorze: po 24, 60 i 66 lotkach', async ({ page }) => {
  for (const [count, check] of [
    [24, async () => {
      await small(page, '.rival-row', ['S7', 'S7', 'S19'], '33', '283')
      await big(page, '.counter', '372', 3)
    }],
    [60, async () => {
      await big(page, '.rival-row', '16', 0)
      await small(page, '.counter', ['T3', 'S19', 'S19'], '47', '113')
    }],
    [66, async () => {
      await small(page, '.rival-row', ['pudło', 'pudło', 'pudło'], '0', '16')
      await big(page, '.counter', '56', 3)
    }],
  ] as const) {
    await test.step(`${count} lotek`, async () => {
      // Trzy ostatnie lotki rzuca Duch w aplikacji.
      await openLegs(page, [await authorLeg(page, count - 3)])
      for (const [i, delay] of [800, 900, 900].entries()) await rivalThrows(page, delay, i + 1)
      if (count !== 60) await page.clock.runFor(900)
      await check()
      expect((await savedDarts(page)).length).toBe(count)
    })
  }
})

test('podejście Ducha zostaje po każdej lotce gracza, a duży licznik Ducha maleje po każdej jego lotce', async ({ page }) => {
  await openLegs(page, [await authorLeg(page, 24)])
  const ghost = () => small(page, '.rival-row', ['S7', 'S7', 'S19'], '33', '283')
  await ghost()
  await tap(page, ...T19)
  await big(page, '.counter', '315', 2)
  await ghost()
  await button(page, 'Pudło').click()
  await big(page, '.counter', '315', 1)
  await ghost()
  await expect(button(page, 'Pudło')).toBeEnabled()
  await button(page, 'Pudło').click()
  await big(page, '.rival-row', '283', 3)
  await small(page, '.counter', ['T19', 'pudło', 'pudło'], '57', '315')
  // S7, T19 i S19 ze wzoru: lotki Ducha nie zależą od gracza.
  for (const [i, score] of ['276', '219', '200'].entries()) {
    await rivalThrows(page, i ? 900 : 800, i + 1)
    await big(page, '.rival-row', score, 2 - i)
    await small(page, '.counter', ['T19', 'pudło', 'pudło'], '57', '315')
  }
  await page.clock.runFor(900)
  await small(page, '.rival-row', ['S7', 'T19', 'S19'], '83', '200')
  await big(page, '.counter', '315', 3)
})

test('„bust” w małym panelu: zamiast sumy, a pola nierzuconych lotek są puste', async ({ page }) => {
  await open(page, 'T20 T20 T20 0 0 0 T20 T20 T20 0 0 0 T20 T20 T20')
  await small(page, '.counter', ['T20', 'T20', 'T20'], 'bust', '141')
  await open(page, '0 0 0 T20 T20 T20 0 0 0 T20 T20 T20 0 0 0 T20 S20 S1 0 0 0 T19 T20')
  await small(page, '.rival-row', ['T19', 'T20', ''], 'bust', '60')
})

test('przed pierwszym podejściem jest imię, bilans i wynik, a „Cofnij” wraca do poprzedniego podejścia Ducha', async ({ page }) => {
  await open(page, 'T20 T20')
  const first = async () => {
    await expect(page.locator('.rival-row')).toHaveText('Duchlegi 0501')
    await expect(page.locator('.rival-row .last-visit')).toHaveCount(0)
    await big(page, '.counter', '381', 1)
  }
  await first()
  await button(page, 'Pudło').click()
  await big(page, '.rival-row', '501', 3)
  await rivalThrows(page, 800, 1)
  await button(page, 'Cofnij').click()
  await first()

  await openLegs(page, [await authorLeg(page, 27)])
  await rivalThrows(page, 800, 1)
  await big(page, '.rival-row', '276', 2)
  await button(page, 'Cofnij').click()
  await small(page, '.rival-row', ['S7', 'S7', 'S19'], '33', '283')
  await expect(page.locator('.counter .pips .on')).toHaveCount(1)
})

test('przy zmianie kolejki wykres szans stoi, a w panelach nic na siebie nie nachodzi', async ({ page }) => {
  await open(page, '0 T20 T20 0 T20 T20 0 T20', { rival: { kind: 'level', sd: 20 } })
  await panelsStill(page)
  // Przejście staje w chwili zmiany kolejki, żeby zmierzyć je klatka po klatce.
  await page.locator('.leg-scores').evaluate((scores) => {
    new MutationObserver(() => scores.getAnimations({ subtree: true }).forEach((one) => one.pause())).observe(scores, {
      attributes: true,
      attributeFilter: ['class'],
      subtree: true,
    })
  })
  const at = (ms: number) =>
    page.locator('.leg-scores').evaluate((scores, time) => scores.getAnimations({ subtree: true }).forEach((one) => (one.currentTime = time)), ms)
  for (const width of [393, 360]) {
    await page.setViewportSize({ width, height: 793 })
    for (const next of ['.rival-throws', '.counter-throws']) {
      await test.step(`${width} px, ${next}`, async () => {
        const { chances } = await measure(page)
        if (next === '.counter-throws') await button(page, 'Pomiń').click()
        else {
          for (let i = await page.locator('.thrown li:not(:empty)').count(); i < 3; i++) {
            await button(page, 'Pudło').click()
            if (i < 2) await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(i + 1)
          }
        }
        await expect(page.locator(next)).toBeVisible()
        const heights: number[] = []
        for (let time = 0; time <= 400; time += 25) {
          await at(time)
          const now = await measure(page)
          expect(now.chances, `wykres po ${time} ms`).toBe(chances)
          expect(now.height).toBe(202)
          expect(now.panels[0] + now.panels[1]).toBeCloseTo(202, 1)
          expect(now.gap, `odstęp po ${time} ms`).toBeGreaterThan(3)
          heights.push(now.panels[0])
        }
        expect([Math.round(heights[0]), heights.at(-1)]).toEqual(next === '.rival-throws' ? [62, 140] : [140, 62])
        expect(heights.filter((one) => one > 63 && one < 139).length, 'panel rośnie stopniowo').toBeGreaterThan(3)
        await page.locator('.leg-scores').evaluate((scores) => scores.getAnimations({ subtree: true }).forEach((one) => one.finish()))
      })
    }
  }
})

test('przy ograniczonym ruchu panele zmieniają się od razu', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, 'T20 T20')
  await page.locator('.leg-scores').evaluate((scores) => {
    new MutationObserver(() => {
      scores.setAttribute('data-moving', String(scores.getAnimations({ subtree: true }).length))
    }).observe(scores, { attributes: true, attributeFilter: ['class'], subtree: true })
  })
  await button(page, 'Pudło').click()
  await expect(page.locator('.leg-scores')).toHaveAttribute('data-moving', '0')
  expect((await measure(page)).panels).toEqual([140, 62])
})

test('przy 360 px mieści się najciaśniejszy panel: „Rywal”, „legi 12” i szerokie pola', async ({ page }) => {
  const rival = { kind: 'level', sd: 20 } as const
  const lost = Array.from({ length: 12 }, (_, i) =>
    legWith('0 0 0 T20 T20 T20 0 0 0 T20 T20 T20 0 0 0 T20 S1 S20 0 0 0 S20 D20', { id: `${i}`, over: true, rival }),
  )
  await page.setViewportSize({ width: 360, height: 740 })
  for (const [segments, fields, sum, score] of [
    ['0 0 0 0 T20 T20', ['pudło', 'T20', 'T20'], '120', '381'],
    ['0 0 0 T20 T20 T20 0 0 0 T18 T19 D16 0 0 0 T20 T20 T20', ['T20', 'T20', 'T20'], 'bust', '178'],
  ] as const) {
    await test.step(sum, async () => {
      await openLegs(page, [legWith(segments, { rival }), ...lost])
      await small(page, '.rival-row', [...fields], sum, score)
      await expect(page.locator('.rival-row .panel-player')).toHaveText('Rywallegi 12')
      await panelsStill(page)
      const { gap, panels } = await measure(page)
      expect(gap).toBeGreaterThanOrEqual(4)
      expect(panels).toEqual([62, 140])
    })
  }
})

test('podejście rywala: rzuca sam co 0,9 s, a potem wraca cel gracza', async ({ page }) => {
  await open(page, 'T20 S1 0')
  await expect(page.locator('.plan-b')).toHaveText('Rzuca Duch')
  await expect(page.locator('.rival-row')).toHaveClass(/rival-throws/)
  await expect(page.locator('.rival-row .pips .on')).toHaveCount(3)
  await small(page, '.counter', ['T20', 'S1', 'pudło'], '61', '440')
  await expect(button(page, 'Pudło')).toBeDisabled()
  await expect(counter(page)).toHaveText('440')
  await expect(thrown(page)).toHaveText(['', '', ''])
  const chances = page.locator('.chances')
  const top = (await chances.boundingBox())!.y
  for (const [i, delay] of [800, 900, 900].entries()) {
    await page.clock.runFor(delay - 1)
    await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(i)
    await page.clock.runFor(1)
    await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(i + 1)
    await expect(page.locator('.rival-row .pips .on')).toHaveCount(2 - i)
  }
  await expect(page.locator('.board-rival')).toBeVisible()
  await page.clock.runFor(900)
  await expect(button(page, 'Cała tarcza')).toBeVisible()
  await expect(thrown(page)).toHaveText(['', '', ''])
  await expect(page.locator('.counter .pips .on')).toHaveCount(3)
  expect((await chances.boundingBox())!.y).toBe(top)
  const own = (await savedDarts(page)).slice(3)
  const sum = own.reduce((all, { segment }) => all + points(segment), 0)
  await small(page, '.rival-row', own.map(({ segment }) => (segment === '0' ? 'pudło' : segment)), String(sum), String(501 - sum))
})
const points = (segment: string) =>
  segment === '0' ? 0 : segment === 'DB' ? 50 : segment === 'SB' ? 25 : Number(segment.slice(1)) * { S: 1, D: 2, T: 3 }[segment[0]]!

test('„Cofnij” w podejściu rywala zatrzymuje go i zabiera jego lotki', async ({ page }) => {
  await open(page, 'T20 T20 S1')
  await page.clock.runFor(800)
  await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(1)
  await button(page, 'Cofnij').click()
  await expect(counter(page)).toHaveText('381')
  await expect(thrown(page)).toHaveText(['T20', 'T20', ''])
  await expect(rivalScore(page)).toHaveText('501')
  await page.clock.runFor(10_000)
  expect(await savedDarts(page)).toHaveLength(2)
  await button(page, 'Pudło').click()
  await expect(page.locator('.plan-b')).toHaveText('Rzuca Duch')
  expect((await savedDarts(page)).at(-1)).toMatchObject({ x: null, y: null, segment: '0' })
})

test('nieudany zapis lotki rywala czeka na „Spróbuj ponownie”', async ({ page }) => {
  await open(page, 'T20 T20 S1')
  await failNextWrite(page)
  await page.clock.runFor(800)
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Lotka rywala nie została zapisana. W telefonie brakuje miejsca.')
  await page.clock.runFor(30_000)
  expect(await savedDarts(page)).toHaveLength(3)
  await button(page, 'Spróbuj ponownie').click()
  await expect(alert).toHaveCount(0)
  await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(1)
  await page.clock.runFor(900)
  await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(2)
})

test('nieudany zapis lotki gracza wygląda jak w serii', async ({ page }) => {
  await open(page, '')
  await failNextWrite(page)
  await tap(page, ...T19)
  await expect(page.getByRole('alert')).toContainText('Lotka nie została zapisana. Zaznacz ją jeszcze raz.')
  await expect(counter(page)).toHaveText('501')
  await button(page, 'Zamknij').click()
  await tap(page, ...T19)
  await expect(counter(page)).toHaveText('444')
})

test('wznowiony leg od razu pokazuje wynik, a po awarii Workera działa „Spróbuj ponownie”', async ({ page }) => {
  await holdWorkers(page)
  await put(page, { legs: [legWith('T20 T20 S1 0 0 0 S20')] }, '#leg/leg')
  await expect(counter(page)).toHaveText('360')
  await expect(thrown(page)).toHaveText(['S20', '', ''])
  await expect(page.locator('.way')).toHaveText('Liczymy szanse…')
  await expect(button(page, 'Pudło')).toBeDisabled()
  await expect(button(page, 'Cofnij')).toBeEnabled()
  await page.evaluate(() => window.workers.at(-1)!.dispatchEvent(new ErrorEvent('error', { message: 'awaria' })))
  await expect(page.getByRole('alert')).toContainText('Nie udało się policzyć szans.')
  await expect(counter(page)).toHaveText('360')
  await release(page)
  await button(page, 'Spróbuj ponownie').click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(cells(page).first()).toBeVisible(COMPUTING)
  await expect(button(page, 'Pudło')).toBeEnabled()
})

test('lega usuniętego w drugiej karcie i nieznanego już nie ma', async ({ page }) => {
  await open(page, 'T20')
  const other = await page.context().newPage()
  await other.goto('./')
  await other.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('rozrzut')
        open.onsuccess = () => {
          const transaction = open.result.transaction('legs', 'readwrite')
          transaction.objectStore('legs').clear()
          transaction.oncomplete = () => {
            new BroadcastChannel('rozrzut-legi').postMessage('zmiana')
            resolve()
          }
        }
      }),
  )
  await expect(heading(page, 'Tego lega już nie ma')).toBeVisible()
  await page.reload()
  await expect(heading(page, 'Tego lega już nie ma')).toBeVisible()
  await link(page, 'Zagraj lega').click()
  await expect(heading(page, 'Zagraj lega')).toBeVisible()
})

test('„Cała tarcza” zostaje po odświeżeniu, a start zna aktualny wynik', async ({ page }) => {
  await put(page, { legs: [legWith('T20')] })
  await link(page, 'Wróć do lega').click()
  await expect(cells(page).first()).toBeVisible(COMPUTING)
  const scale = () => page.locator('.board-camera').evaluate((group) => new DOMMatrixReadOnly(getComputedStyle(group).transform).a)
  await settled(page)
  expect(await scale()).toBeCloseTo(1.6, 2)
  await button(page, 'Cała tarcza').click()
  await settled(page)
  expect(await scale()).toBeCloseTo(0.77, 2)
  await page.reload()
  await expect(button(page, 'Zbliżenie')).toBeVisible()
  await expect(cells(page).first()).toBeVisible(COMPUTING)
  expect(await scale()).toBeCloseTo(0.77, 2)
  await button(page, 'Pudło').click()
  await expect(thrown(page)).toHaveText(['T20', 'pudło', ''])
  await tap(page, ...T20)
  await expect(counter(page)).toHaveText('381')
  await button(page, 'Wstecz').click()
  await expect(page.locator('.resume')).toHaveText('Leg z Duchem: ty 381, Duch 501')
  // Rywal nie rzuca, gdy nikt nie patrzy.
  await page.waitForTimeout(1200)
  expect(await savedDarts(page)).toHaveLength(3)
})

test('w trakcie lega ekran telefonu nie gaśnie', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { locks: 0 })
    const count = (change: number) => ((window as unknown as { locks: number }).locks += change)
    const request = async () => {
      count(1)
      return { release: async () => count(-1) }
    }
    Object.defineProperty(navigator, 'wakeLock', { value: { request } })
  })
  const locks = () => page.evaluate(() => (window as unknown as { locks: number }).locks)
  await put(page, { legs: [legWith('T20')] })
  expect(await locks()).toBe(0)
  await link(page, 'Wróć do lega').click()
  await expect(counter(page)).toHaveText('441')
  await expect.poll(locks).toBe(1)
  await button(page, 'Wstecz').click()
  await expect(heading(page, 'Rozrzut')).toBeVisible()
  await expect.poll(locks).toBe(0)
})

/** Każdy element ma swoje miejsce na ekranie tej wielkości. */
async function fits(page: Page, screen: (typeof SCREENS)[number]): Promise<void> {
  await page.setViewportSize(screen)
  await panelsStill(page)
  await checkLayout(page)
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(screen.height)
  // Bez .cells, bo skośne pola zawsze trochę z niej wystają.
  const cut = await page.locator('.play *:not(.cells)').evaluateAll((all) =>
    all.filter((one) => one instanceof HTMLElement && one.scrollWidth > one.clientWidth + 1 && one.clientWidth > 0).map((one) => one.className),
  )
  expect(cut).toEqual([])
  const sizes = [rivalScore(page), counter(page)].map((one) => one.evaluate((score) => getComputedStyle(score).fontSize))
  const mine = (await page.locator('.counter-throws').count()) === 1
  expect(await Promise.all(sizes)).toEqual(mine ? ['54px', '160px'] : ['160px', '54px'])
  const { height, panels, gap } = await measure(page)
  expect([height, ...panels]).toEqual(mine ? [202, 62, 140] : [202, 140, 62])
  expect(gap).toBeGreaterThanOrEqual(4)
  const score = (await counter(page).boundingBox())!
  const low = screen.height < 700 && screen.width < 900
  expect((await page.locator('.chances').boundingBox())!.height).toBe(low ? 44 : 118)
  const board = (await page.locator('.leg-board').boundingBox())!
  expect(board.height).toBeGreaterThan(200)
  if (screen.width >= 900) expect(score.x).toBeGreaterThan(board.x + board.width)
  else if (!low) expect(board.height).toBe(screen.height - 500)
}

/** 393 × 793 ma aplikacja z ekranu głównego na iPhonie, pod paskiem stanu. */
const LEG_SCREENS = [...SCREENS, { width: 393, height: 793 }]
// Wszystkie rozmiary po jednym liczeniu, bo to ono trwa najdłużej.
test('leg mieści się na każdym ekranie, w podejściu rywala i gracza', async ({ page }) => {
  // Graczowi zostało 141 i rzuca słabo, więc droga ma trzy pola, a obok jest najdłuższy napis.
  await open(page, '0 0 0 T20 T20 T20 0 0 0 T20 T20 T20 0 0', { starts: 'rival', sd: 40 })
  await page.clock.runFor(900)
  await expect(page.locator('.thrown li:not(:empty)')).toHaveCount(3)
  for (const screen of LEG_SCREENS) await test.step(`rywal, ${screen.width} × ${screen.height}`, () => fits(page, screen))
  await page.clock.runFor(900)
  await expect(cells(page)).toHaveCount(3)
  const words = page.locator('.way p')
  await expect(words).toHaveText(/^Ustawiasz \d+na następne podejście$/)
  for (const screen of LEG_SCREENS) {
    await test.step(`gracz, ${screen.width} × ${screen.height}`, async () => {
      await fits(page, screen)
      const edges = await words.evaluate((element) =>
        [...element.childNodes].map((node) => {
          const range = document.createRange()
          range.selectNodeContents(node)
          return range.getBoundingClientRect().left
        }),
      )
      // Skośne pole sięga najdalej u góry, a na wysokości dolnego napisu jest cofnięte o ponad 10 px.
      const cell = (await cells(page).last().boundingBox())!
      expect(edges[0] - (cell.x + cell.width), 'wartość obok drogi').toBeGreaterThan(4)
      expect(edges[1] - (cell.x + cell.width - 10), 'napis obok drogi').toBeGreaterThan(4)
    })
  }
})
