import { expect, type Page } from '@playwright/test'

export const SCREENS = [
  { width: 360, height: 740 },
  { width: 390, height: 844 },
  { width: 390, height: 664 },
  { width: 1440, height: 900 },
]

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true })
export const count = (page: Page) => page.locator('.count b')
export const visit = (page: Page) => page.locator('.visit li')

/** Otwiera wybór celu i zaczyna serię. */
export async function startSeries(page: Page, target: string, hash = '#cel'): Promise<void> {
  await page.goto(`./${hash}`)
  await button(page, target).first().click()
  await expect(page.getByRole('heading', { name: target })).toBeVisible()
}

/** Stuka w punkt tarczy podany w mm i czeka na zapis. */
export async function throwAt(page: Page, x: number, y: number): Promise<void> {
  const before = Number(await count(page).textContent())
  const rim = (await page.locator('.board .face > circle').first().boundingBox())!
  const scale = rim.width / 451
  await page.mouse.click(rim.x + rim.width / 2 + x * scale, rim.y + rim.height / 2 - y * scale)
  await expect(count(page)).toHaveText(String(before + 1))
}

export interface Dart {
  x: number | null
  y: number | null
  segment: string
  time: string
}
export interface Saved {
  id: string
  target: string
  updated: string
  throws: Dart[]
}

/** Serie prosto z bazy, z pominięciem aplikacji. */
export const saved = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Saved[]>((resolve) => {
        const open = indexedDB.open('rozrzut')
        open.onsuccess = () => {
          const all = open.result.transaction('series').objectStore('series').getAll()
          all.onsuccess = () => {
            open.result.close()
            resolve(all.result)
          }
        }
      }),
  ) as Promise<Saved[]>

export const darts = (n: number, time: string): Dart[] =>
  Array.from({ length: n }, (_, i) => ({ x: (i % 7) - 3, y: 103, segment: 'T20', time }))

/** Wkłada serie do bazy, tak jakby gracz rzucił je wcześniej, i odświeża stronę. */
export async function store(page: Page, series: Saved[], hash = '#serie'): Promise<void> {
  // Ekran wyboru celu włącza przyciski dopiero po odczycie, więc baza już istnieje.
  await page.goto('./#cel')
  await expect(button(page, 'D16').first()).toBeEnabled()
  await page.evaluate(
    (series: Saved[]) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('rozrzut')
        open.onsuccess = () => {
          const transaction = open.result.transaction('series', 'readwrite')
          for (const one of series) transaction.objectStore('series').put(one)
          transaction.oncomplete = () => {
            open.result.close()
            resolve()
          }
        }
      }),
    series,
  )
  await page.goto(`./${hash}`)
  await page.reload()
}

/** Nic nie wystaje poza ekran, a każdy przycisk i link da się trafić palcem. */
export async function checkLayout(page: Page): Promise<void> {
  const width = page.viewportSize()!.width
  // Zapasowy krój jest szerszy, więc ucięte napisy sprawdzamy dopiero po wczytaniu właściwego.
  await page.evaluate(() => document.fonts.ready.then(() => {}))
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  const boxes = await page.locator('main a, main button').evaluateAll((all) =>
    all.map((element) => {
      const { left, right, width, height } = element.getBoundingClientRect()
      return { name: element.textContent, left, right, width, height, cut: element.scrollWidth > element.clientWidth }
    }),
  )
  expect(boxes.length).toBeGreaterThan(0)
  for (const { name, left, right, width: wide, height, cut } of boxes) {
    expect(Math.min(wide, height), `${name}: wielkość`).toBeGreaterThanOrEqual(44)
    expect(left, `${name}: lewa krawędź`).toBeGreaterThanOrEqual(0)
    expect(right, `${name}: prawa krawędź`).toBeLessThanOrEqual(width)
    expect(cut, `${name}: ucięty napis`).toBe(false)
  }
}
