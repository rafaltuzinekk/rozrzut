import { expect, type Page, test } from '@playwright/test'
import { build, type InlineConfig, preview, type PreviewServer } from 'vite'

// Każdy test ma własny serwer, bo go wyłącza albo podmienia wersję aplikacji. Pierwsza wersja to
// gotowy katalog dist, ten sam, który trafia na GitHub Pages.
const quiet: InlineConfig = { logLevel: 'error' }
const NEW_VERSION = 'test-results/nowa-wersja'
const PORT = 4176

// Budowanie trwa kilka sekund, więc testy idą po kolei i mają jedną nową wersję.
test.describe.configure({ mode: 'default' })
test.beforeAll(async () => {
  test.setTimeout(60_000)
  const marker = {
    name: 'opis-wersji',
    transformIndexHtml: (html: string) => html.replace('</head>', '<meta name="wersja" content="nowa" /></head>'),
  }
  await build({ ...quiet, plugins: [marker], build: { outDir: NEW_VERSION, emptyOutDir: true } })
})

let server: PreviewServer | undefined

async function serve(outDir = 'dist'): Promise<void> {
  await server?.close()
  server = await preview({ ...quiet, build: { outDir }, preview: { port: PORT, strictPort: true } })
}

const address = (path = '') => `http://localhost:${PORT}/rozrzut/${path}`
const newVersion = (page: Page) => page.locator('meta[name=wersja]')
const notice = (page: Page) => page.getByText('Jest nowa wersja')
const ready = (page: Page) =>
  page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })

test.beforeEach(async ({ page }) => {
  await serve()
  await page.clock.install()
  await page.goto(address())
  await ready(page)
})

test.afterEach(async () => {
  await server?.close()
  server = undefined
})

test('po pierwszym otwarciu aplikacja działa bez serwera', async ({ page }) => {
  test.setTimeout(90_000)
  await server!.close()
  server = undefined
  await expect(fetch(address())).rejects.toThrow()

  await page.goto(address('#przyklad'))
  await page.reload()
  await expect(page.locator('.count')).toHaveText('495lotek w 5 celówprofil dokładny')
  // Strona ma podstawiony zegar, a obliczenia w Workerze idą zwykłym.
  await page.getByRole('link', { name: 'Gdzie celować' }).click()
  await expect(page.locator('.aim-best')).toHaveText('T19najlepszy cel44,0', { timeout: 40_000 })
  await page.getByRole('button', { name: 'Wstecz' }).click()
  await expect(page.getByRole('heading', { name: 'Profil autora' })).toBeVisible()
  await page.getByRole('button', { name: 'Wstecz' }).click()
  await page.getByRole('slider').press('End')
  await expect(page.locator('.score-best dd')).toHaveText('37,3')
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts].map(({ status }) => status)
  })
  expect(fonts).toContain('loaded')
  expect(fonts).not.toContain('error')
})

test('seria zapisuje się bez serwera i zostaje po ponownym otwarciu', async ({ page }) => {
  await server!.close()
  server = undefined
  await page.goto(address('#cel'))
  await page.reload()
  await page.getByRole('button', { name: 'T20' }).first().click()
  await page.getByRole('button', { name: 'Odbita' }).click()
  await expect(page.locator('.count b')).toHaveText('1')
  await page.reload()
  await expect(page.locator('.count b')).toHaveText('1')
  await page.goto(address())
  await expect(page.getByRole('link', { name: 'Wróć do serii' })).toBeVisible()
})

test('mapa gracza działa bez serwera', async ({ page }) => {
  test.setTimeout(90_000)
  await server!.close()
  server = undefined
  await page.goto(address('#cel'))
  await page.reload()
  await page.getByRole('button', { name: 'D16' }).first().click()
  const board = (await page.getByRole('img', { name: /^Tarcza/ }).boundingBox())!
  for (let i = 0; i < 15; i++) {
    const [x, y] = [(i % 5) * 9 - 18, (i % 3) * 14 - 14]
    await page.mouse.click(board.x + board.width / 2 + x, board.y + board.height / 2 + y)
    await expect(page.locator('.count b')).toHaveText(String(i + 1))
  }
  await page.goto(address('#gdzie-celowac'))
  await expect(page.locator('.top')).toContainText('Twój profil, 15 lotek')
  await expect(page.locator('.aim-best')).toBeVisible({ timeout: 40_000 })
})

test('nowa wersja czeka na przycisk „Odśwież”', async ({ page }) => {
  await serve(NEW_VERSION)
  await page.reload()
  await expect(notice(page)).toBeVisible()
  await expect(newVersion(page), 'stara wersja działa dalej').toHaveCount(0)
  await page.getByRole('slider').press('End')
  await expect(page.locator('.score-best dd')).toHaveText('37,3')

  await page.getByRole('button', { name: 'Odśwież' }).click()
  await expect(newVersion(page)).toHaveCount(1)
  await expect(page.getByRole('slider')).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
})

/** Druga karta, gdy obie mają już pasek nowej wersji. Pierwsza jest z pierwszego otwarcia aplikacji. */
async function secondTab(page: Page): Promise<Page> {
  const second = await page.context().newPage()
  await second.goto(address())
  await ready(second)
  await serve(NEW_VERSION)
  await second.evaluate(async () => {
    await (await navigator.serviceWorker.ready).update()
  })
  await expect(notice(page)).toBeVisible()
  await expect(notice(second)).toBeVisible()
  return second
}

test('„Odśwież” w jednej karcie nie przeładowuje drugiej', async ({ page }) => {
  const second = await secondTab(page)
  await second.getByRole('slider').press('End')
  await page.getByRole('button', { name: 'Odśwież' }).click()
  await expect(newVersion(page)).toHaveCount(1)
  await second.waitForTimeout(500)
  await expect(newVersion(second)).toHaveCount(0)
  await expect(second.getByRole('slider')).toHaveAttribute('aria-valuetext', '180 mm')

  await second.getByRole('button', { name: 'Odśwież' }).click()
  await expect(newVersion(second)).toHaveCount(1)
})

test('„Odśwież” działa także wtedy, gdy nową wersję włączyła już inna karta', async ({ page }) => {
  const second = await secondTab(page)
  await second.getByRole('button', { name: 'Odśwież' }).click()
  await expect(newVersion(second)).toHaveCount(1)
  await expect(newVersion(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Odśwież' }).click()
  await expect(newVersion(page)).toHaveCount(1)
})

const comeBackTo = (page: Page) =>
  page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))

test('po powrocie bez internetu aplikacja szuka nowej wersji przy następnym powrocie', async ({ page }) => {
  await server!.close()
  server = undefined
  await page.clock.fastForward('01:01:00')
  await comeBackTo(page)
  await page.waitForTimeout(500)
  await serve(NEW_VERSION)
  await page.clock.fastForward('05:00')
  await comeBackTo(page)
  await expect(notice(page)).toBeVisible()
})

test('otwarta aplikacja szuka nowej wersji po powrocie do niej, najwyżej raz na godzinę', async ({ page }) => {
  const comeBack = () => comeBackTo(page)
  // Bez przeładowania: to pierwsze otwarcie, a nowa wersja wychodzi w jego trakcie.
  await serve(NEW_VERSION)
  await page.clock.fastForward('30:00')
  await comeBack()
  await page.waitForTimeout(500)
  await expect(notice(page)).toHaveCount(0)
  await page.clock.fastForward('31:00')
  await comeBack()
  await expect(notice(page)).toBeVisible()
  await page.getByRole('button', { name: 'Odśwież' }).click()
  await expect(newVersion(page)).toHaveCount(1)
})

test('wersja publiczna nie ma strony pomiarowej, a telefon trzyma tylko potrzebne kroje', async ({ page }) => {
  const read = async (path: string) => (await page.request.get(address(path))).text()
  const worker = await read('sw.js')
  expect(worker).toContain('"index.html"')
  expect(worker.match(/[\w-]+\.woff2/g)!.map((name) => name.replace(/-wght.*/, '')).sort()).toEqual([
    'sofia-sans-extra-condensed-latin',
    'sofia-sans-extra-condensed-latin-ext',
    'sofia-sans-semi-condensed-latin',
    'sofia-sans-semi-condensed-latin-ext',
  ])
  expect(worker).not.toMatch(/measure\.html"|strategy\.worker/)
  expect(await read('measure.html')).not.toContain('Pomiar strategii')
  expect(JSON.parse(await read('manifest.webmanifest'))).toMatchObject({
    name: 'Rozrzut',
    lang: 'pl',
    start_url: '/rozrzut/',
    scope: '/rozrzut/',
    display: 'standalone',
  })
})
