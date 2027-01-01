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
/** Pola dużego panelu. */
const thrown = (page: Page) => page.locator('.thrown li')
const filled = (page: Page) => page.locator('.thrown li:not(:empty)')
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
  await expect(page.locator(`${panel} .thrown`)).toHaveCount(0)
  await expect(page.locator(`${panel} .in-hand`)).toHaveCount(0)
}
/** Duży panel tego, kto rzuca: licznik, trafienia z tego podejścia i ich suma, np. „razem 22”. '' to brak sumy. */
async function big(page: Page, panel: Panel, score: string, hits: string[], sum: string): Promise<void> {
  await expect(page.locator(`${panel} .panel-score`)).toHaveText(score)
  await expect(page.locator(`${panel} .panel-score`)).toHaveCSS('font-size', '160px')
  await expect(page.locator(`${panel} .thrown li`)).toHaveText([...hits, '', '', ''].slice(0, 3))
  await expect(page.locator(`${panel} .thrown .latest`)).toHaveText(hits.slice(-1))
  await expect(page.locator(`${panel} .sum`)).toHaveText(sum ? [sum] : [])
  await expect(page.locator(`${panel} .in-hand`)).toHaveText(`Lotki w ręce: ${3 - hits.length}`)
  await expect(page.locator(`${panel} .last-visit`)).toHaveCount(0)
}
/** Następna lotka rywala po podanym czasie. */
async function rivalThrows(page: Page, delay: number, thrownNow: number): Promise<void> {
  await page.clock.runFor(delay)
  await expect(filled(page)).toHaveCount(thrownNow)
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

const S3 = [0, -130] as const
const S19 = [-40.2, -123.6] as const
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
    await expect(filled(page)).toHaveCount(0)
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

test('panele jak we wzorze: po 24 i 66 lotkach', async ({ page }) => {
  for (const [count, check] of [
    [24, async () => {
      await small(page, '.rival-row', ['S7', 'S7', 'S19'], '33', '283')
      await big(page, '.counter', '372', [], '')
    }],
    [66, async () => {
      await small(page, '.rival-row', ['pudło', 'pudło', 'pudło'], '0', '16')
      await big(page, '.counter', '56', [], '')
    }],
  ] as const) {
    await test.step(`${count} lotek`, async () => {
      // Trzy ostatnie lotki rzuca Duch w aplikacji.
      await openLegs(page, [await authorLeg(page, count - 3)])
      for (const [i, delay] of [800, 900, 900].entries()) await rivalThrows(page, delay, i + 1)
      await page.clock.runFor(900)
      await check()
      expect((await savedDarts(page)).length).toBe(count)
    })
  }
})

/** Tło i tekst pól dużego panelu. */
const colors = (page: Page) =>
  thrown(page).evaluateAll((all) => all.map((one) => [getComputedStyle(one).backgroundColor, getComputedStyle(one).color]))
const [SAND, DEEP, CREAM, ROW] = ['rgb(220, 201, 166)', 'rgb(52, 8, 18)', 'rgb(243, 230, 200)', 'rgb(107, 36, 52)']

test('pole gracza wypełnia się po każdej lotce, a „Cofnij” je opróżnia, po 24, 25 i 26 lotkach wzoru', async ({ page }) => {
  await openLegs(page, [await authorLeg(page, 24)])
  await big(page, '.counter', '372', [], '')
  expect(await colors(page)).toEqual([[SAND, DEEP], [SAND, DEEP], [SAND, DEEP]])
  await tap(page, ...S3)
  await big(page, '.counter', '369', ['S3'], 'razem 3')
  expect(await colors(page)).toEqual([[DEEP, CREAM], [SAND, DEEP], [SAND, DEEP]])
  await expect(button(page, 'Pudło')).toBeEnabled()
  await tap(page, ...S19)
  await big(page, '.counter', '350', ['S3', 'S19'], 'razem 22')
  expect(await colors(page)).toEqual([[SAND, DEEP], [DEEP, CREAM], [SAND, DEEP]])
  await button(page, 'Cofnij').click()
  await big(page, '.counter', '369', ['S3'], 'razem 3')
  expect(await colors(page)).toEqual([[DEEP, CREAM], [SAND, DEEP], [SAND, DEEP]])
  await button(page, 'Cofnij').click()
  await big(page, '.counter', '372', [], '')
})

test('pole Ducha wypełnia się razem z jego lotką, po 58, 59 i 60 lotkach wzoru', async ({ page }) => {
  await openLegs(page, [await authorLeg(page, 57)])
  await big(page, '.rival-row', '55', [], '')
  expect(await colors(page)).toEqual([[ROW, CREAM], [ROW, CREAM], [ROW, CREAM]])
  const hits = ['S19', 'S1', 'S19']
  for (const [i, [delay, score, sum]] of ([[800, '36', 'razem 19'], [900, '35', 'razem 20'], [900, '16', 'razem 39']] as const).entries()) {
    await page.clock.runFor(delay - 1)
    await expect(filled(page), 'przed lotką pole jest puste').toHaveCount(i)
    await page.clock.runFor(1)
    await big(page, '.rival-row', score, hits.slice(0, i + 1), sum)
    await small(page, '.counter', ['T3', 'S19', 'S19'], '47', '113')
    expect(await colors(page)).toEqual(hits.map((_, k) => (k === i ? [CREAM, DEEP] : [ROW, CREAM])))
    expect(await savedDarts(page)).toHaveLength(58 + i)
  }
  await page.clock.runFor(900)
  await small(page, '.rival-row', hits, '39', '16')
  await big(page, '.counter', '113', [], '')
})

test('czytnik ekranu słyszy trafienia, sumę i lotki w ręce', async ({ page }) => {
  await open(page, '0 0 0 T20 T20 T20 S20 0', { rival: { kind: 'level', sd: 20 } })
  for (const width of [393, 360]) {
    await page.setViewportSize({ width, height: 740 })
    await expect(page.getByRole('region', { name: 'Ty' })).toMatchAriaSnapshot(`
      - region "Ty":
        - strong: Ty
        - text: legi 0
        - list "To podejście":
          - listitem: S20
          - listitem: pudło
          - listitem
        - text: "razem 20 Lotki w ręce: 1 481"
    `)
  }
  await button(page, 'Pudło').click()
  await expect(page.getByRole('region', { name: 'Rywal' })).toMatchAriaSnapshot(`
    - region "Rywal":
      - strong: Rywal
      - text: legi 0
      - list "To podejście":
        - listitem
        - listitem
        - listitem
      - text: "Lotki w ręce: 3 321"
  `)
})

test('podejście Ducha zostaje po każdej lotce gracza, a duży licznik Ducha maleje po każdej jego lotce', async ({ page }) => {
  await openLegs(page, [await authorLeg(page, 24)])
  const ghost = () => small(page, '.rival-row', ['S7', 'S7', 'S19'], '33', '283')
  await ghost()
  await tap(page, ...T19)
  await big(page, '.counter', '315', ['T19'], 'razem 57')
  await ghost()
  await button(page, 'Pudło').click()
  await big(page, '.counter', '315', ['T19', 'pudło'], 'razem 57')
  await ghost()
  await expect(button(page, 'Pudło')).toBeEnabled()
  await button(page, 'Pudło').click()
  await big(page, '.rival-row', '283', [], '')
  await small(page, '.counter', ['T19', 'pudło', 'pudło'], '57', '315')
  // S7, T19 i S19 ze wzoru: lotki Ducha nie zależą od gracza.
  const hits = ['S7', 'T19', 'S19']
  for (const [i, [score, sum]] of [['276', 'razem 7'], ['219', 'razem 64'], ['200', 'razem 83']].entries()) {
    await rivalThrows(page, i ? 900 : 800, i + 1)
    await big(page, '.rival-row', score, hits.slice(0, i + 1), sum)
    await small(page, '.counter', ['T19', 'pudło', 'pudło'], '57', '315')
  }
  await page.clock.runFor(900)
  await small(page, '.rival-row', hits, '83', '200')
  await big(page, '.counter', '315', [], '')
})

test('„bust” w małym panelu: zamiast sumy, a pola nierzuconych lotek są puste', async ({ page }) => {
  await open(page, 'T20 T20 T20 0 0 0 T20 T20 T20 0 0 0 T20 T20 T20')
  await small(page, '.counter', ['T20', 'T20', 'T20'], 'bust', '141')
  await open(page, '0 0 0 T20 T20 T20 0 0 0 T20 T20 T20 0 0 0 T20 S20 S1 0 0 0 T19 T20')
  await small(page, '.rival-row', ['T19', 'T20', ''], 'bust', '60')
})

test('„bust” gracza od razu oddaje kolejkę, a po „bust” Ducha suma w przerwie to „bust”', async ({ page }) => {
  await open(page, 'T20 T20 T20 0 0 0 T20 T20 T20 0 0 0 T20 T20')
  await big(page, '.counter', '21', ['T20', 'T20'], 'razem 120')
  // W zbliżeniu T20 jest poza ekranem.
  await button(page, 'Cała tarcza').click()
  await tap(page, ...T20)
  await small(page, '.counter', ['T20', 'T20', 'T20'], 'bust', '141')
  await big(page, '.rival-row', '501', [], '')
  await button(page, 'Cofnij').click()
  await big(page, '.counter', '21', ['T20', 'T20'], 'razem 120')

  // Duchowi zostało 2, więc każde trafienie poza D1 to „bust”. Pierwsza jego lotka z tym ziarnem to pudło.
  await open(page, 'T20 T20 T20 0 0 0 T20 T20 T20 0 0 0 T20 T20 S19 0 0 0', { starts: 'rival', seed: 5 })
  await big(page, '.rival-row', '2', [], '')
  await rivalThrows(page, 800, 1)
  await big(page, '.rival-row', '2', ['pudło'], 'razem 0')
  await rivalThrows(page, 900, 2)
  await big(page, '.rival-row', '2', ['pudło', 'S18'], 'bust')
  await page.clock.runFor(899)
  await big(page, '.rival-row', '2', ['pudło', 'S18'], 'bust')
  await page.clock.runFor(1)
  await small(page, '.rival-row', ['pudło', 'S18', ''], 'bust', '2')
  await big(page, '.counter', '501', [], '')
})

test('przed pierwszym podejściem jest imię, bilans i wynik, a „Cofnij” wraca do poprzedniego podejścia Ducha', async ({ page }) => {
  await open(page, 'T20 T20')
  const first = async () => {
    await expect(page.locator('.rival-row')).toHaveText('Duchlegi 0501')
    await expect(page.locator('.rival-row .last-visit')).toHaveCount(0)
    await big(page, '.counter', '381', ['T20', 'T20'], 'razem 120')
  }
  await first()
  await button(page, 'Pudło').click()
  await big(page, '.rival-row', '501', [], '')
  await rivalThrows(page, 800, 1)
  await button(page, 'Cofnij').click()
  await first()

  await openLegs(page, [await authorLeg(page, 27)])
  await rivalThrows(page, 800, 1)
  await big(page, '.rival-row', '276', ['S7'], 'razem 7')
  await button(page, 'Cofnij').click()
  await small(page, '.rival-row', ['S7', 'S7', 'S19'], '33', '283')
  await big(page, '.counter', '350', ['S3', 'S19'], 'razem 22')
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
          for (let i = await filled(page).count(); i < 3; i++) {
            await button(page, 'Pudło').click()
            if (i < 2) await expect(filled(page)).toHaveCount(i + 1)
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
          // Pola dużego panelu wchodzą 0,15 s po 0,25 s, a bez lotek nie ma sumy.
          const opacity = await page.locator('.thrown').evaluate((fields) => Number(getComputedStyle(fields).opacity))
          if (time <= 250) expect(opacity, `pola po ${time} ms`).toBe(0)
          else if (time >= 400) expect(opacity, `pola po ${time} ms`).toBe(1)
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

test('duży panel ma wymiary ze wzoru, a „pudło” mieści się w polu', async ({ page }) => {
  const won = Array.from({ length: 12 }, (_, i) => legWith('T20 T20 T20 0 0 0 T20 T20 T20 0 0 0 T20 T19 D12', { id: `${i}`, over: true }))
  for (const [segments, sum] of [['0 0', 'razem 0'], ['T20 T20', 'razem 120']] as const) {
    await openLegs(page, [legWith(segments), ...won])
    await expect(page.locator('.counter .legs')).toHaveText('legi 12')
    await expect(page.locator('.counter .sum')).toHaveText(sum)
    for (const [width, size, between, font, missFont] of [[390, 42, 4, '26px', '21px'], [393, 42, 4, '26px', '21px'], [360, 32, 3, '21px', '16px'], [389, 32, 3, '21px', '16px']] as const) {
      await test.step(`${sum}, ${width} px`, async () => {
        await page.setViewportSize({ width, height: 740 })
        await page.evaluate(() => document.fonts.ready.then(() => {}))
        const { panel, name, legs, fields, texts, sumBox, word, score } = await page.locator('.counter').evaluate((panel) => {
          const box = (element: Element) => {
            const { left, right, top, bottom, width, height } = element.getBoundingClientRect()
            return { left, right, top, bottom, width, height }
          }
          const text = (element: Element) => {
            const range = document.createRange()
            range.selectNodeContents(element)
            const { left, right, top } = range.getBoundingClientRect()
            return { left, right, top }
          }
          const one = (selector: string) => panel.querySelector(selector)!
          return {
            panel: box(panel),
            name: box(one('strong')),
            legs: text(one('.legs')),
            fields: [...panel.querySelectorAll('.thrown li')].map(box),
            texts: [...panel.querySelectorAll('.thrown li:not(:empty)')].map(text),
            sumBox: text(one('.sum')),
            word: getComputedStyle(one('.sum span')).clipPath,
            score: text(one('.panel-score')),
          }
        })
        expect(name.top - panel.top).toBe(14)
        for (const [i, field] of fields.entries()) {
          expect([field.width, field.height, panel.bottom - field.bottom]).toEqual([size, 42, 12])
          expect(field.left - panel.left).toBe(20 + i * (size + between))
        }
        for (const [i, { left, right }] of texts.entries()) {
          expect(left - fields[i].left, 'napis w polu').toBeGreaterThanOrEqual(2)
          expect(fields[i].right - right, 'napis w polu').toBeGreaterThanOrEqual(2)
        }
        await expect(thrown(page).first()).toHaveCSS('font-size', sum === 'razem 0' ? missFont : font)
        expect(sumBox.right, 'suma kończy się równo z polami').toBeCloseTo(fields[2].right, 0)
        expect(sumBox.top - legs.top, 'suma stoi w wierszu bilansu, 4 px niżej jak we wzorze').toBeCloseTo(4, 0)
        // Na wąskim ekranie słowo „razem” zostaje tylko dla czytnika.
        expect(word).toBe(width < 390 ? 'inset(50%)' : 'none')
        if (width >= 390) expect(sumBox.left - legs.right, 'suma obok bilansu').toBeGreaterThan(4)
        expect(score.left - fields[2].right, 'od pól do licznika').toBeGreaterThanOrEqual(3)
      })
    }
  }
})

test('podejście rywala: rzuca sam co 0,9 s, a potem wraca cel gracza', async ({ page }) => {
  await open(page, 'T20 S1 0')
  await expect(page.locator('.plan-b')).toHaveText('Rzuca Duch')
  await expect(page.locator('.rival-row')).toHaveClass(/rival-throws/)
  await big(page, '.rival-row', '501', [], '')
  await small(page, '.counter', ['T20', 'S1', 'pudło'], '61', '440')
  await expect(button(page, 'Pudło')).toBeDisabled()
  await expect(counter(page)).toHaveText('440')
  await expect(thrown(page)).toHaveText(['', '', ''])
  const chances = page.locator('.chances')
  const top = (await chances.boundingBox())!.y
  for (const [i, delay] of [800, 900, 900].entries()) {
    await page.clock.runFor(delay - 1)
    await expect(filled(page)).toHaveCount(i)
    await page.clock.runFor(1)
    await expect(filled(page)).toHaveCount(i + 1)
    await expect(page.locator('.rival-row .in-hand')).toHaveText(`Lotki w ręce: ${2 - i}`)
  }
  await expect(page.locator('.board-rival')).toBeVisible()
  await page.clock.runFor(900)
  await expect(button(page, 'Cała tarcza')).toBeVisible()
  await expect(thrown(page)).toHaveText(['', '', ''])
  await big(page, '.counter', '440', [], '')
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
  await expect(filled(page)).toHaveCount(1)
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
  await expect(filled(page)).toHaveCount(1)
  await page.clock.runFor(900)
  await expect(filled(page)).toHaveCount(2)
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
  const darts = (await page.locator('.thrown').boundingBox())!
  const large = (await page.locator('.panel-throws .panel-score').boundingBox())!
  expect(large.x - (darts.x + darts.width), 'od pól do licznika').toBeGreaterThanOrEqual(3)
  const buttons = await page.locator('.leg-buttons button').evaluateAll((all) =>
    all.map((one) => [one.textContent, one.getBoundingClientRect().width, one.getBoundingClientRect().height]),
  )
  const row = (await page.locator('.leg-buttons').boundingBox())!
  expect(row.height).toBe(74)
  // Trzy równe części rzędu. Przeglądarka układa z dokładnością do 1/64 px, więc trzecia część nie jest idealnie równa.
  const third = expect.closeTo((row.width - 2 * 20 - 2 * 8) / 3, 1)
  expect(buttons).toEqual(['Zmień cel', 'Pudło', 'Cofnij'].map((name) => [name, third, 52]))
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
  await expect(filled(page)).toHaveCount(3)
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
