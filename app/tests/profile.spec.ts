import { expect, type Page, test } from '@playwright/test'
import { segmentAt, targetCenter } from '../src/engine/board'
import { formatThrows } from '../src/engine/throws'
import { csvFile } from './files.js'
import {
  button,
  checkLayout,
  count,
  darts,
  link,
  patterned,
  type Saved,
  SCREENS,
  seriesWith,
  store,
  throwAt,
} from './seriesHelpers'

const DAY = '2026-12-22T18:00:00.000Z'
const NEXT_DAY = '2026-12-23T18:00:00.000Z'

/** Wiersz z liczbą, np. „Rozrzut”, „W poziomie”. */
const row = (page: Page, section: string, axis: string) =>
  page.getByRole('region', { name: section }).locator('.measure', { hasText: axis })
const strip = (page: Page) => page.locator('.count')
const chart = (page: Page) => page.getByRole('img', { name: /^Średnica kręgu/ })
const marks = (page: Page) => page.getByRole('img', { name: /^Trafienia względem celu/ })
const bottom = (page: Page) => page.locator('.view-bottom')

const bounced = { x: null, y: null, segment: 'X', time: DAY }
const offBoard = { x: null, y: null, segment: '0', time: DAY }

test('plik z rzutami daje profil celu z przedziałami', async ({ page }) => {
  // Odchylenie 20 i 35 mm z dzielnikiem n − 1 i zmianą podejść, znoszenie 12 mm w prawo i 9 w dół.
  const series = seriesWith('a', 'T20', patterned('T20', 40, [12, -9, 20, 35], DAY))
  await page.goto('./#serie')
  await expect(page.getByText('Nie ma tu jeszcze żadnej serii.')).toBeVisible()
  await page.getByLabel('Plik z rzutami').setInputFiles(csvFile('rzuty.csv', formatThrows([series])))
  await expect(page.locator('.row')).toHaveCount(1)
  await link(page, 'Twój profil').click()
  await expect(page.getByRole('heading', { name: 'Twój profil' })).toBeVisible()
  await expect(strip(page)).toHaveText('40lotek w T20profil podstawowy')
  const { xs, ys } = { xs: series.throws.map(({ x }) => x!), ys: series.throws.map(({ y }) => y! - 103) }
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length
  const sd = (values: number[]) => Math.sqrt(values.reduce((sum, v) => sum + (v - mean(values)) ** 2, 0) / (values.length - 1))
  const mm = (value: number) => `${Math.round(Math.abs(value))} mm`
  await expect(row(page, 'Rozrzut', 'W poziomie').locator('strong')).toHaveText(mm(sd(xs)))
  await expect(row(page, 'Rozrzut', 'W pionie').locator('strong')).toHaveText(mm(sd(ys)))
  await expect(row(page, 'Rozrzut', 'W pionie').locator('.range')).toHaveText(/^\d+–\d+ mm$/)
  await expect(row(page, 'Znoszenie', 'W poziomie').locator('strong')).toHaveText(`${mm(mean(xs))} w prawo`)
  await expect(row(page, 'Znoszenie', 'W pionie').locator('strong')).toHaveText(`${mm(mean(ys))} w dół`)
  await expect(page.getByText(/^Cel liczymy ostrożnie/)).toBeVisible()
  await expect(page.getByText('Odbite')).toHaveCount(0)
  await expect(page.getByText('Poza tarczą')).toHaveCount(0)
  await expect(page.locator('.picks'), 'przy jednym celu nie ma czego wybierać').toHaveCount(0)
  await expect(chart(page), 'jedna seria nie pokazuje zmiany').toHaveCount(0)
  await expect(link(page, 'Gdzie celować')).toHaveAttribute('href', '#gdzie-celowac')
})

test('„Razem” i cele mają osobne liczby, a odbite i pudła dotyczą wszystkich lotek', async ({ page }) => {
  await store(
    page,
    [
      seriesWith('a', 'D16', [...patterned('D16', 60, [0, 0, 15, 15], DAY), offBoard, offBoard]),
      seriesWith('b', 'BULL', [...patterned('BULL', 60, [-20, 0, 40, 40], NEXT_DAY), bounced, bounced, bounced]),
      seriesWith('c', 'T20', patterned('T20', 21, [0, 10, 25, 25], NEXT_DAY)),
    ],
    '#profil',
  )
  await expect(strip(page)).toHaveText('146lotek w 3 celeprofil dokładny')
  await expect(page.locator('.picks button')).toHaveText(['Razem', 'Środek', 'T20', 'D16'])
  await expect(button(page, 'Razem')).toHaveAttribute('aria-pressed', 'true')
  const horizontal = row(page, 'Rozrzut', 'W poziomie').locator('strong')
  await expect(horizontal).toHaveText(/^3\d mm$/)
  await expect(page.locator('.rings')).toBeVisible()
  const bouncedRow = page.locator('.tally', { hasText: 'Odbite' })
  for (const [name, spread] of [['Środek', /^4\d mm$/], ['D16', /^1\d mm$/]] as const) {
    await button(page, name).click()
    await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true')
    await expect(horizontal).toHaveText(spread)
    await expect(marks(page).locator('.face')).toBeVisible()
    await expect(bouncedRow).toHaveText('Odbite3')
    await expect(page.locator('.tally', { hasText: 'Poza tarczą' })).toHaveText('Poza tarczą2')
  }
  await expect(page.getByText(/Cel liczymy ostrożnie/), 'od 99 lotek').toHaveCount(0)
  await expect(chart(page)).toHaveAttribute(
    'aria-label',
    /^Średnica kręgu z dwiema trzecimi lotek w 3 seriach, od \d+ do \d+ mm$/,
  )
  await expect(chart(page)).toHaveText(/D16Środek.*T20/)
})

test('trafienia celu leżą na tarczy tam, gdzie w serii', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await store(page, [seriesWith('a', 'T20', patterned('T20', 20, [0, 0, 10, 20], DAY))], '#profil')
  await expect(page.locator('.spread')).toBeVisible()
  // 1,3 px na mm, a cel w środku pola 390 × 340.
  const board = (await marks(page).boundingBox())!
  const ellipse = (await page.locator('.spread').boundingBox())!
  const cross = (await marks(page).locator('.cross').boundingBox())!
  expect([board.width, board.height]).toEqual([390, 340])
  expect(cross.x + cross.width / 2).toBeCloseTo(195, 0)
  expect(cross.y + cross.height / 2 - board.y).toBeCloseTo(170, 0)
  expect(ellipse.width / 2 / 1.3).toBeGreaterThan(14)
  expect(ellipse.width / 2 / 1.3).toBeLessThan(18)
})

/** Lotki znoszone o 20 mm w prawo i 15 w górę, rozrzucone wzdłuż skosu od lewego dołu do prawej góry. */
const slanted = (target: string) => {
  const [cx, cy] = targetCenter(target)
  return Array.from({ length: 32 }, (_, i) => {
    const along = i % 2 ? 18 : -18
    const across = i % 4 < 2 ? 5 : -5
    const [x, y] = [cx + 20 + along + across, cy + 15 + along - across].map((value) => Math.round(value * 10) / 10)
    return { x, y, segment: segmentAt(x, y), time: DAY }
  })
}

for (const name of ['Razem', 'T20']) {
  test(`${name}: trafienia i elipsa leżą po właściwej stronie krzyżyka, a elipsa pochyla się w dobrą stronę`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await store(page, ['T20', 'D16'].map((target) => seriesWith(target, target, slanted(target))), '#profil')
    const middle = async (selector: string) => {
      const box = (await marks(page).locator(selector).boundingBox())!
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height }
    }
    await button(page, name).click()
    await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true')
    await expect(marks(page).locator('.spread')).toBeVisible()
    const cross = await middle('.cross')
    const hits = await middle('.hits-marks')
    const ellipse = await middle('.spread-outline')
    for (const [what, at] of [['trafienia', hits], ['środek elipsy', ellipse]] as const) {
      expect(at.x - cross.x, `${what} po prawej`).toBeGreaterThan(15)
      expect(cross.y - at.y, `${what} nad krzyżykiem`).toBeGreaterThan(12)
    }
    expect(Math.hypot(hits.x - ellipse.x, hits.y - ellipse.y), 'elipsa jest wokół trafień').toBeLessThan(3)
    // Punkt na skosie w prawo i w górę leży w elipsie, a jego odbicie w pionie już nie.
    const covers = (side: number) =>
      page.evaluate(
        ([x, y]) => document.elementsFromPoint(x, y).some((element) => element.matches('.spread-outline')),
        [ellipse.x + 0.3 * ellipse.width, ellipse.y + side * 0.3 * ellipse.height],
      )
    expect(await covers(-1), 'elipsa sięga w prawo i w górę').toBe(true)
    expect(await covers(1), 'elipsa nie sięga w prawo i w dół').toBe(false)
  })
}

test('wykres powyżej 7 serii zaczyna od najnowszej', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const many = Array.from({ length: 9 }, (_, i) =>
    seriesWith(`s${i}`, 'T20', patterned('T20', 18, [i - 4, 0, 20 + i, 25], `2026-12-${10 + i}T12:00:00.000Z`)),
  )
  await store(page, many, '#profil')
  await expect(chart(page)).toBeVisible()
  const scroller = page.locator('.chart-scroll')
  const left = () => scroller.evaluate((element) => [element.scrollLeft, element.scrollWidth - element.clientWidth])
  const [now, most] = await left()
  expect(most).toBeGreaterThan(0)
  expect(now).toBe(most)
  const label = page.locator('.chart-axis span').first()
  const before = await label.boundingBox()
  await scroller.evaluate((element) => (element.scrollLeft = 0))
  expect(await label.boundingBox(), 'podpis osi stoi w miejscu').toEqual(before)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('nowa lotka od razu zmienia profil', async ({ page }) => {
  const now = new Date().toISOString()
  await store(page, [seriesWith('a', 'T20', patterned('T20', 29, [0, 0, 20, 20], now))], '#profil')
  await expect(strip(page)).toHaveText('29lotek w T20profil wstępny')
  await expect(page.getByText(/^Do 30 lotek profil jest wstępny\. Cel/)).toBeVisible()
  await page.goto('./#seria/a')
  await throwAt(page, 0, 103)
  await page.goBack()
  await expect(strip(page)).toHaveText('30lotek w T20profil podstawowy')
  await expect(page.getByText(/^Cel liczymy ostrożnie/)).toBeVisible()
})

test.describe('stany bez pełnego profilu', () => {
  test('bez żadnej lotki jest zachęta', async ({ page }) => {
    await page.goto('./#profil')
    await expect(
      page.getByText('Nie ma tu jeszcze żadnej lotki. Rzuć 15, a zobaczysz swój rozrzut i znoszenie.'),
    ).toBeVisible()
    await expect(strip(page)).toHaveCount(0)
    await link(page, 'Zmierz siebie').click()
    await expect(page.getByRole('heading', { name: 'W co rzucasz?' })).toBeVisible()
  })

  test('same odbite nie liczą się do profilu', async ({ page }) => {
    await store(page, [seriesWith('a', 'T20', [bounced, bounced, bounced])], '#profil')
    await expect(strip(page)).toHaveText('3lotki w T20do profilu brakuje 15')
    await expect(
      page.getByText('Do profilu nie liczą się lotki odbite ani cele z samymi pudłami.'),
    ).toBeVisible()
    await link(page, 'Rzucaj dalej').click()
    await expect(count(page)).toHaveText('3')
  })

  test('poniżej 15 lotek są trafienia bez elipsy i liczb', async ({ page }) => {
    await store(page, [seriesWith('a', 'T20', darts(7, DAY))], '#profil')
    await expect(strip(page)).toHaveText('7lotek w T20do profilu brakuje 8')
    await expect(marks(page)).toBeVisible()
    await expect(page.getByText(/nie liczą się lotki odbite/)).toHaveCount(0)
    await expect(page.locator('.spread, .measure, .tally')).toHaveCount(0)
    await link(page, 'Rzucaj dalej').click()
    await expect(count(page)).toHaveText('7')
  })

  test('po skończonej serii „Rzucaj dalej” prowadzi do wyboru celu', async ({ page }) => {
    await store(page, [seriesWith('a', 'T20', Array(99).fill(bounced))], '#profil')
    await link(page, 'Rzucaj dalej').click()
    await expect(page.getByRole('heading', { name: 'W co rzucasz?' })).toBeVisible()
  })

  test('po jednym trafieniu w cel nie ma rozrzutu', async ({ page }) => {
    const targets = ['BULL', ...Array.from({ length: 15 }, (_, i) => `T${i + 1}`)]
    await store(page, targets.map((target) => seriesWith(target, target, darts(1, DAY))), '#profil')
    await expect(strip(page)).toHaveText('16lotek w 16 celówprofil wstępny')
    await expect(
      page.getByText('Żeby policzyć rozrzut, potrzeba co najmniej 2 zaznaczonych trafień w jeden cel.'),
    ).toBeVisible()
    await expect(page.locator('.measure')).toHaveCount(0)
    await expect(link(page, 'Rzucaj dalej')).toBeVisible()
  })

  test('zbyt ciasna grupa ma pełny profil', async ({ page }) => {
    await store(page, [seriesWith('a', 'T20', patterned('T20', 30, [0, 0, 0.3, 0.3], DAY))], '#profil')
    await expect(row(page, 'Rozrzut', 'W poziomie').locator('strong')).toHaveText('0 mm')
    await expect(link(page, 'Gdzie celować')).toBeVisible()
  })

  test('po błędzie obliczeń można spróbować jeszcze raz', async ({ page }) => {
    await page.addInitScript(() => {
      const Real = window.Worker
      Object.assign(window, { broken: true })
      window.Worker = function (...args: ConstructorParameters<typeof Worker>) {
        if (!(window as unknown as { broken: boolean }).broken) return new Real(...args)
        const fake = { onerror: null as ((event: object) => void) | null, terminate() {}, postMessage() {} }
        setTimeout(() => fake.onerror?.({ message: 'awaria' }), 10)
        return fake
      } as unknown as typeof Worker
    })
    await store(page, [seriesWith('a', 'T20', patterned('T20', 30, [0, 0, 20, 20], DAY))], '#profil')
    await expect(page.getByText('Nie udało się policzyć profilu. Zapisane rzuty są bez zmian.')).toBeVisible()
    await expect(strip(page)).toHaveText('30lotek w T20profil podstawowy')
    await page.evaluate(() => Object.assign(window, { broken: false }))
    await button(page, 'Spróbuj jeszcze raz').click()
    await expect(row(page, 'Rozrzut', 'W poziomie')).toBeVisible()
    await expect(page.getByText(/^Nie udało się/)).toHaveCount(0)
  })
})

/** Dużo celów i serii, z odbitymi, pudłami i szerokim rozrzutem, czyli najdłuższe napisy. */
const crowded: Saved[] = ['BULL', 'T20', 'T19', 'D20', 'D16', 'T18', 'T17', 'D18', 'T20'].map((target, i) => {
  const throws = patterned('BULL', 24, [14, -12, 42, 55], `2026-10-${20 + i}T12:00:00.000Z`)
  return seriesWith(`s${i}`, target, i % 2 ? [...throws, bounced, offBoard, bounced] : throws)
})

for (const screen of SCREENS) {
  test(`profil mieści się na ekranie ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen)
    const one = [seriesWith('a', 'T20', patterned('T20', 17, [-16, 3, 26, 18], DAY))]
    for (const series of [one, crowded]) {
      await store(page, series, '#profil')
      await expect(row(page, 'Znoszenie', 'W pionie')).toBeVisible()
      await checkLayout(page)
      for (const measure of await page.locator('.measure').all()) {
        // Nazwa, zakres i liczba stoją obok siebie w jednym wierszu.
        const boxes = await measure.locator('.measure-text > span:first-child, .range, strong').evaluateAll((all) =>
          all.map((element) => {
            const range = document.createRange()
            range.selectNodeContents(element)
            const { left, right } = range.getBoundingClientRect()
            return { left, right }
          }),
        )
        boxes.reduce((before, after) => {
          expect(after.left).toBeGreaterThan(before.right)
          return after
        })
      }
      const main = (await bottom(page).boundingBox())!
      expect(main.y + main.height, 'główny przycisk jest przy dole ekranu').toBeCloseTo(screen.height, 0)
      if (screen.width >= 900) {
        const board = (await marks(page).boundingBox())!
        expect(board.x + board.width).toBeLessThan(main.x)
        if (series === one) continue
        await page.mouse.move(main.x + 50, 300)
        await page.mouse.wheel(0, 300)
        await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(50)
        expect((await marks(page).boundingBox())!.y, 'tarcza zostaje na ekranie').toBeGreaterThanOrEqual(0)
      }
    }
  })
}
