import { expect, type Page, test } from '@playwright/test'
import { type MapModel, valueAt } from '../src/engine/aimMap'
import type { Point } from '../src/engine/board'
import { estimateProfile, mapTargets } from '../src/engine/estimate'
import {
  button,
  checkLayout,
  count,
  darts,
  link,
  patterned,
  SCREENS,
  seriesWith,
  store,
  throwAt,
} from './seriesHelpers'

const DAY = '2026-12-22T18:00:00.000Z'
const player = [
  seriesWith('a', 'T20', patterned('T20', 40, [-8, 3, 24, 32], DAY)),
  seriesWith('b', 'D16', patterned('D16', 20, [-4, 5, 26, 36], DAY)),
]
const field = (page: Page) => page.getByRole('textbox', { name: 'Zostało' })
const best = (page: Page) => page.locator('.aim-best')
const other = (page: Page) => page.locator('.aim-other')
const map = (page: Page) => page.getByRole('img', { name: /^Mapa: im jaśniej/ })
const canvas = (page: Page) => page.locator('.map-board canvas')
const hint = (page: Page) => page.getByText('Wpisz liczbę od 2 do 501.')
const POINTS = /^\d+,\d$/
const VISITS = /^\d+,\d\d$/

// Kilka map naraz na obciążonym komputerze liczy się po kilkanaście sekund.
test.describe.configure({ timeout: 90_000 })
const mapReady = (page: Page) => expect(best(page)).toBeVisible({ timeout: 40_000 })

async function openMap(page: Page, hash = '#gdzie-celowac') {
  await store(page, player, hash)
  await mapReady(page)
}

/** Miejsce na ekranie dla punktu tarczy w mm. */
async function screenAt(page: Page, x: number, y: number): Promise<[number, number]> {
  const box = (await map(page).boundingBox())!
  const scale = (0.86 * box.width) / 390
  return [box.x + box.width / 2 + x * scale, box.y + box.height / 2 - y * scale]
}

/** Barwa mapy w punkcie tarczy. */
const colour = (page: Page, x: number, y: number) =>
  canvas(page).evaluate(
    (element: HTMLCanvasElement, [x, y]) => {
      const at = (mm: number) => Math.round((element.width * (mm + 190.5)) / 381)
      return [...element.getContext('2d')!.getImageData(at(x), at(-y), 1, 1).data]
    },
    [x, y],
  )

/** Zlicza Workery i pytania do nich. */
const countWorkers = (page: Page) =>
  page.addInitScript(() => {
    const asked: string[] = []
    Object.assign(window, { asked, workers: 0, ended: 0 })
    const counters = window as unknown as { workers: number; ended: number }
    window.Worker = class extends Worker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args)
        counters.workers += 1
      }
      postMessage(message: { type: string }) {
        asked.push(message.type)
        super.postMessage(message)
      }
      terminate() {
        counters.ended += 1
        super.terminate()
      }
    }
  })
const counters = (page: Page) =>
  page.evaluate(() => {
    const { asked, workers, ended } = window as unknown as { asked: string[]; workers: number; ended: number }
    return { workers, ended, series: asked.filter((type) => type === 'series').length }
  })

test('mapa pokazuje cel dla 501, a do 170 podejścia do zera', async ({ page }) => {
  await openMap(page)
  await expect(page.getByRole('heading', { name: 'Gdzie celować' })).toBeVisible()
  await expect(page.locator('.top')).toContainText('Twój profil, 60 lotek')
  await expect(field(page)).toHaveValue('501')
  await expect(best(page)).toHaveText(/^[TSD]?\w+najlepszy cel\d+,\d$/)
  await expect(best(page).locator('.value')).toHaveText(POINTS)
  await expect(other(page)).toHaveText(/^Środek T20\d+,\d$/)
  await expect(page.locator('.scale')).toHaveText(/^do \d+\d+,\d$/)
  await expect(page.getByText('Punkty z trzech lotek. Od 171 mapa się nie zmienia.')).toBeVisible()
  const before = await best(page).textContent()
  const dark = await colour(page, 0, 0)

  await button(page, '40').click()
  await expect(field(page)).toHaveValue('40')
  await expect(best(page).locator('.value')).toHaveText(VISITS)
  await expect(other(page)).toHaveText(/^Środek D20\d+,\d\d$/)
  await expect(page.getByText('Średnia liczba podejść do zera. Im mniej, tym lepiej.')).toBeVisible()
  await expect(button(page, '40')).toHaveAttribute('aria-pressed', 'true')
  expect(await colour(page, 0, 0), 'kolory są z nowej mapy').not.toEqual(dark)

  await button(page, '501').click()
  await expect(best(page)).toHaveText(before!)
  expect(await colour(page, 0, 0)).toEqual(dark)
})

test('kolor w najlepszym celu jest najjaśniejszy', async ({ page }) => {
  await openMap(page)
  for (const score of ['501', '40']) {
    await button(page, score).click()
    await expect(best(page).locator('.value')).toHaveText(score === '40' ? VISITS : POINTS)
    const cross = (await map(page).locator('.cross').boundingBox())!
    const box = (await map(page).boundingBox())!
    const scale = (0.86 * box.width) / 390
    const x = (cross.x + cross.width / 2 - box.x - box.width / 2) / scale
    const y = -(cross.y + cross.height / 2 - box.y - box.height / 2) / scale
    const [red, green, blue] = await colour(page, x, y)
    expect(red).toBeGreaterThan(238)
    expect(green).toBeGreaterThan(222)
    expect(blue).toBeGreaterThan(190)
  }
})

test('pole przyjmuje liczby od 2 do 501, a przy innych mapa zostaje', async ({ page }) => {
  await openMap(page)
  await field(page).fill('32')
  await expect(other(page)).toHaveText(/^Środek D16/)
  const shown = await best(page).textContent()

  await field(page).fill('')
  await expect(hint(page), 'puste pole to początek pisania').toHaveCount(0)
  await field(page).pressSequentially('1')
  await expect(hint(page)).toHaveCount(0)
  await field(page).press('Enter')
  await expect(hint(page)).toBeVisible()
  await expect(best(page)).toHaveText(shown!)
  for (const wrong of ['0', '502', '999']) {
    await field(page).fill(wrong)
    await expect(hint(page)).toBeVisible()
  }
  await expect(field(page)).toHaveAttribute('aria-invalid', 'true')
  await expect(best(page)).toHaveText(shown!)
  await field(page).fill('a1b7c0d9')
  await expect(field(page)).toHaveValue('170')
  await expect(hint(page)).toHaveCount(0)
  await expect(best(page)).not.toHaveText(shown!)
})

test('dotknięcie pola zaznacza cały wynik, a skrót działa też w trakcie pisania', async ({ page }) => {
  await openMap(page)
  await field(page).click()
  await page.keyboard.type('60')
  await expect(field(page)).toHaveValue('60')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await button(page, '32').click()
  await expect(field(page)).toHaveValue('32')
  await expect(other(page)).toHaveText(/^Środek D16/)
})

test('− i + zatrzymują się na 2 i 501', async ({ page }) => {
  await openMap(page)
  await button(page, 'Więcej').click()
  await expect(field(page)).toHaveValue('501')
  await button(page, 'Mniej').click()
  await expect(field(page)).toHaveValue('500')
  await field(page).fill('3')
  await button(page, 'Mniej').click()
  await button(page, 'Mniej').click()
  await expect(field(page)).toHaveValue('2')
  await expect(other(page)).toHaveText(/^Środek D1\d/)
  await button(page, 'Więcej').click()
  await expect(field(page)).toHaveValue('3')
})

test('wynik zostaje po ponownym otwarciu', async ({ page }) => {
  await openMap(page)
  await button(page, '81').click()
  await expect(best(page).locator('.value')).toHaveText(VISITS)
  await page.reload()
  await expect(field(page)).toHaveValue('81')
  await mapReady(page)
  await expect(best(page).locator('.value')).toHaveText(VISITS)
})

test('przesuwanie palca pokazuje wartości, puszczenie dokładną, a zmiana wyniku usuwa miejsce', async ({ page }) => {
  await openMap(page)
  const simple = await other(page).textContent()
  await page.mouse.move(...(await screenAt(page, 0, 103)))
  await page.mouse.down()
  await expect(other(page)).toHaveText(/^Tutaj, T20\d+,\d$/)
  // Środek T20 z mapy i z prostej zasady to to samo miejsce.
  expect((await other(page).textContent())!.replace('Tutaj, T20', '')).toBe(simple!.replace('Środek T20', ''))
  await page.mouse.move(...(await screenAt(page, 0, 0)), { steps: 4 })
  await expect(other(page)).toHaveText(/^Tutaj, DB/)
  await page.mouse.move(...(await screenAt(page, 300, 0)), { steps: 4 })
  await expect(other(page), 'dalej niż 190 mm liczy się brzeg mapy').toHaveText(/^Tutaj, D6/)
  await page.mouse.move(...(await screenAt(page, -120, -40)), { steps: 4 })
  await page.mouse.up()
  await expect(other(page)).toHaveText(/^Tutaj, S8\d+,\d$/)
  const place = (await map(page).locator('.place').boundingBox())!
  const [x, y] = await screenAt(page, -120, -40)
  expect(Math.abs(place.x + place.width / 2 - x)).toBeLessThan(2)
  expect(Math.abs(place.y + place.height / 2 - y)).toBeLessThan(2)
  await page.mouse.move(...(await screenAt(page, 50, 50)))
  await expect(other(page), 'po puszczeniu miejsce zostaje').toHaveText(/^Tutaj, S8/)

  await button(page, '40').click()
  await expect(other(page)).toHaveText(/^Środek D20/)
  await expect(map(page).locator('.place')).toHaveCount(0)
})

test('po puszczeniu palca jest dokładna wartość, a nie ta z najbliższego milimetra', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  // Przy małym rozrzucie punkty obok T20 szybko maleją, więc pół milimetra zmienia liczbę na ekranie.
  const tight = [seriesWith('a', 'T20', patterned('T20', 40, [0, 0, 8, 8], DAY))]
  await store(page, tight, '#gdzie-celowac')
  await mapReady(page)
  const box = (await map(page).boundingBox())!
  const [middleX, middleY] = [box.x + box.width / 2, box.y + box.height / 2]
  // Całe piksele, bo ułamki przeglądarka może zaokrąglić. To miejsce ok. (3,5; 110,5) mm.
  const [x, y] = [Math.round(middleX + 3), Math.round(middleY - 95)]
  const scale = (0.86 * box.width) / 390
  const point: Point = [(x - middleX) / scale, (middleY - y) / scale]

  const estimate = estimateProfile(tight)
  // Od 171 wartość zależy tylko od profilu, więc strategii tu nie liczymy.
  const model = { shared: estimate.cautious!, targets: mapTargets(estimate) } as MapModel
  const shown = (at: Point) => valueAt(model, 501, at).toFixed(1).replace('.', ',')
  const exact = shown(point)
  const nearest = shown([Math.round(point[0]), Math.round(point[1])])
  expect(exact, 'w tym miejscu obie liczby są różne').not.toBe(nearest)

  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(other(page)).toHaveText(`Tutaj, S20${nearest}`)
  await page.mouse.up()
  await expect(other(page)).toHaveText(`Tutaj, S20${exact}`)
})

test('lotka z drugiej karty usuwa dotknięte miejsce, a sam odczyt tych samych rzutów nie', async ({ page, context }) => {
  await openMap(page)
  await page.mouse.click(...(await screenAt(page, -120, -40)))
  await expect(other(page)).toHaveText(/^Tutaj, S8/)
  // Powrót do aplikacji czyta bazę od nowa.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(300)
  await expect(other(page)).toHaveText(/^Tutaj, S8/)

  const second = await context.newPage()
  await second.goto('./#seria/a')
  await throwAt(second, 0, 103)
  await expect(page.locator('.top')).toContainText('Twój profil, 61 lotek')
  await mapReady(page)
  await expect(other(page)).toHaveText(/^Środek T20/)
  await expect(map(page).locator('.place')).toHaveCount(0)
})

test('przejścia między ekranami liczą serie tylko raz, a nowa lotka zwalnia pamięć', async ({ page }) => {
  await countWorkers(page)
  await store(page, player, '#profil')
  // Wejście na mapę w trakcie liczenia go nie przerywa.
  await link(page, 'Gdzie celować').click()
  await mapReady(page)
  await button(page, 'Wstecz').click()
  await expect(page.locator('.measure').first()).toBeVisible()
  await page.goto('./#serie')
  await expect(page.locator('.row')).toHaveCount(2)
  await page.goto('./#gdzie-celowac')
  await mapReady(page)
  await page.goto('./#profil')
  await expect(page.locator('.measure').first()).toBeVisible()
  expect(await counters(page)).toEqual({ workers: 1, ended: 0, series: 1 })

  await page.goto('./#seria/a')
  await throwAt(page, 0, 103)
  expect(await counters(page)).toEqual({ workers: 1, ended: 1, series: 1 })
  await page.goto('./#gdzie-celowac')
  await expect(page.locator('.top')).toContainText('Twój profil, 61 lotek')
  await mapReady(page)
  expect(await counters(page)).toEqual({ workers: 2, ended: 1, series: 2 })
})

test('mapa pokazuje się od razu po zmianie wyniku, bez pustej tarczy po drodze', async ({ page }) => {
  await openMap(page)
  await page.evaluate(() => {
    Object.assign(window, { gaps: 0 })
    new MutationObserver(() => {
      if (!document.querySelector('.aim-best')) (window as unknown as { gaps: number }).gaps += 1
    }).observe(document.body, { childList: true, subtree: true })
  })
  for (const score of ['170', '121', '81', '60', '40', '32', '501']) {
    await button(page, score).click()
    await expect(best(page).locator('.value')).toHaveText(score === '501' ? POINTS : VISITS)
  }
  expect(await page.evaluate(() => (window as unknown as { gaps: number }).gaps)).toBe(0)
})

test.describe('ekran o gęstości 3', () => {
  test.use({ deviceScaleFactor: 3, viewport: { width: 390, height: 844 } })

  test('mapa ma tyle pikseli, ile ekran, także po obrocie', async ({ page }) => {
    await openMap(page)
    const sharpness = () =>
      canvas(page).evaluate((element: HTMLCanvasElement) => element.width / element.getBoundingClientRect().width)
    expect(await sharpness()).toBeCloseTo(3, 1)
    const before = (await canvas(page).boundingBox())!.width
    await page.setViewportSize({ width: 360, height: 640 })
    await expect.poll(async () => (await canvas(page).boundingBox())!.width).toBeLessThan(before)
    await expect.poll(sharpness).toBeCloseTo(3, 1)
    // Zmiana rozmiaru czyści canvas, więc kolory trzeba narysować od nowa.
    expect((await colour(page, 0, 0))[3]).toBe(255)
  })
})

test.describe('stany bez mapy', () => {
  test('w trakcie liczenia jest pusta tarcza i napis', async ({ page }) => {
    await page.addInitScript(() => {
      window.Worker = class {
        postMessage() {}
        terminate() {}
      } as unknown as typeof Worker
    })
    await store(page, player, '#gdzie-celowac')
    await expect(page.getByText('Liczymy mapę…')).toBeVisible()
    await expect(field(page)).toBeVisible()
    await expect(best(page)).toHaveCount(0)
  })

  test('bez żadnej lotki', async ({ page }) => {
    await page.goto('./#gdzie-celowac')
    await expect(page.getByText('Mapa powstaje z twoich rzutów. Potrzeba co najmniej 15 lotek.')).toBeVisible()
    await expect(field(page)).toHaveCount(0)
    await link(page, 'Zmierz siebie').click()
    await expect(page.getByRole('heading', { name: 'W co rzucasz?' })).toBeVisible()
  })

  test('poniżej 15 lotek i z samymi odbitymi', async ({ page }) => {
    const bounced = Array(3).fill({ x: null, y: null, segment: 'X', time: DAY })
    for (const [throws, text] of [
      [bounced, 'Do mapy brakuje 15 lotek.'],
      [darts(7, DAY), 'Do mapy brakuje 8 lotek.'],
      [darts(14, DAY), 'Do mapy brakuje 1 lotki.'],
    ] as const) {
      await store(page, [seriesWith('a', 'T20', [...throws])], '#gdzie-celowac')
      await expect(page.getByText(text)).toBeVisible()
      await expect(field(page)).toHaveCount(0)
      await link(page, 'Rzucaj dalej').click()
      await expect(count(page)).toHaveText(String(throws.length))
    }
  })

  test('po jednym trafieniu w cel nie ma rozrzutu', async ({ page }) => {
    const targets = Array.from({ length: 15 }, (_, i) => `T${i + 1}`)
    await store(page, targets.map((target) => seriesWith(target, target, darts(1, DAY))), '#gdzie-celowac')
    await expect(
      page.getByText('Żeby policzyć rozrzut, potrzeba co najmniej 2 zaznaczonych trafień w jeden cel.'),
    ).toBeVisible()
    await expect(link(page, 'Rzucaj dalej')).toBeVisible()
  })

  test('zbyt ciasna grupa', async ({ page }) => {
    await store(page, [seriesWith('a', 'T20', patterned('T20', 30, [0, 0, 0.3, 0.3], DAY))], '#gdzie-celowac')
    await expect(
      page.getByText(
        /^Twoje lotki leżą zbyt blisko siebie, żeby policzyć mapę\. Najmniejszy rozrzut to 0,\d mm, a potrzeba ok\. 0,6 mm\.$/,
      ),
    ).toBeVisible()
    await expect(link(page, 'Rzucaj dalej')).toBeVisible()
  })

  test('po błędzie mapy profil zostaje, a mapę można policzyć jeszcze raz', async ({ page }) => {
    // Worker podaje profil, a potem się psuje.
    await page.addInitScript(() => {
      const Real = window.Worker
      Object.assign(window, { broken: true })
      window.Worker = class extends Real {
        set onmessage(listener: (event: MessageEvent) => void) {
          super.onmessage = (event) => {
            const broken = (window as unknown as { broken: boolean }).broken && event.data.type === 'outcome'
            listener(broken ? ({ data: { type: 'error', id: event.data.id, message: 'awaria' } } as MessageEvent) : event)
          }
        }
      } as unknown as typeof Worker
    })
    await store(page, player, '#gdzie-celowac')
    await expect(page.getByText('Nie udało się policzyć mapy. Zapisane rzuty są bez zmian.')).toBeVisible({
      timeout: 40_000,
    })
    await page.goto('./#profil')
    await expect(page.locator('.measure').first()).toBeVisible()
    await expect(page.getByText(/^Nie udało się/)).toHaveCount(0)
    await page.goto('./#gdzie-celowac')
    await page.evaluate(() => Object.assign(window, { broken: false }))
    await button(page, 'Spróbuj jeszcze raz').click()
    await mapReady(page)
  })
})

for (const screen of SCREENS) {
  test(`mapa mieści się na ekranie ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen)
    await openMap(page)
    await checkLayout(page)
    const board = (await map(page).boundingBox())!
    expect(board.height).toBeGreaterThanOrEqual(300)
    expect(board.x).toBeGreaterThanOrEqual(0)
    expect(board.x + board.width).toBeLessThanOrEqual(screen.width)
    const rows = (await other(page).boundingBox())!
    expect(rows.y + rows.height, 'cel i wartości widać bez przewijania').toBeLessThanOrEqual(screen.height)
    if (screen.width >= 900) expect(rows.x).toBeGreaterThan(board.x + board.width)
    await field(page).fill('999')
    const top = board.y
    expect((await map(page).boundingBox())!.y, 'podpowiedź nie przesuwa mapy').toBe(top)
    await store(page, [seriesWith('a', 'T20', darts(7, DAY)), seriesWith('b', 'D16', [])], '#gdzie-celowac')
    await expect(link(page, 'Rzucaj dalej')).toBeVisible()
    await checkLayout(page)
  })
}
