import { expect, type Page, test } from '@playwright/test'
import { csvFile, dataFile, linesOf, readInPython } from './files.js'
import { button, checkLayout, count, darts, link, saved, type Saved, SCREENS, startSeries, store, throwAt } from './seriesHelpers'

const rows = (page: Page) => page.locator('.row')
const status = (page: Page) => page.getByRole('status')
const load = (page: Page, file: string | ReturnType<typeof csvFile>) =>
  page.getByLabel('Pliki kopii').setInputFiles(file)

const LONG_AGO = '2026-12-20T09:00:00.000Z'
const series = (id: string, target: string, n: number, time = LONG_AGO): Saved => ({ id, target, updated: time, throws: darts(n, time) })

async function download(page: Page): Promise<{ name: string; path: string }> {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, 'Zapisz kopię').click()])
  return { name: file.suggestedFilename(), path: await file.path() }
}

test('lista pokazuje serie od najnowszej, a pustych nie pokazuje', async ({ page }) => {
  await store(page, [
    series('a', 'T20', 99, '2025-03-02T12:00:00.000Z'),
    series('b', 'BULL', 22, '2026-01-05T12:00:00.000Z'),
    series('c', 'D16', 0),
  ])
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).nth(0)).toHaveText(/^Środek5 stycznia( 2026( r\.)?)?22$/)
  await expect(rows(page).nth(1)).toHaveText(/^T202 marca 2025( r\.)?99$/)
  await expect(page.locator('.top-end')).toHaveText('121 lotek')
})

test('plik z aplikacji przechodzi sprawdzanie w Pythonie i ma te same rzuty', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'plik jest ten sam w każdej przeglądarce')
  await startSeries(page, 'T19')
  await throwAt(page, -31.8, -98)
  await throwAt(page, 0, 215)
  await button(page, 'Odbita').click()
  await expect(count(page)).toHaveText('3')
  await button(page, 'Poza tarczą').click()
  await expect(count(page)).toHaveText('4')
  await button(page, 'Wstecz').click()
  const { name, path } = await download(page)
  expect(name).toMatch(/^rzuty-\d{4}-\d\d-\d\d\.csv$/)
  await expect(status(page)).toHaveText('Kopia gotowa, jeden plik: 1 seria.')

  const [{ id, target, throws }] = await saved(page)
  expect(await readInPython(path)).toEqual([[id, target, throws.map(({ x, y, segment }) => [x, y, segment])]])
  expect(throws.map(({ segment }) => segment)).toEqual(['T19', '0', 'X', '0'])
})

test('wczytany plik dodaje serie, nowsza wersja zastępuje starszą, a zapis oddaje te same rzuty', async ({ page }) => {
  await page.goto('./#serie')
  await expect(page.getByText('Nie ma tu jeszcze żadnej serii.')).toBeVisible()
  await expect(button(page, 'Zapisz kopię')).toBeDisabled()
  await expect(page.locator('.list-new a')).toHaveText(['Nowa seria'])
  await load(page, dataFile('export_b.csv'))
  await expect(status(page)).toHaveText('Dodano 3 serie.')
  await load(page, dataFile('export_a.csv'))
  await expect(status(page)).toHaveText('Wszystkie serie z tego pliku są już zapisane.')
  const { path } = await download(page)
  expect(await linesOf(path)).toEqual(await linesOf(dataFile('export_b.csv')))

  await load(page, dataFile('valid_raw.csv'))
  await expect(status(page)).toHaveText('Dodano 2 serie.')
  await expect(rows(page)).toHaveCount(5)
  await page.reload()
  await expect(rows(page)).toHaveCount(5)
})

test('błędny plik nie zmienia zapisanych rzutów i wypisuje błędy jako tekst', async ({ page }) => {
  await store(page, [series('e1', 'T20', 3)])
  const before = await saved(page)
  await load(page, dataFile('many_errors.csv'))
  await expect(status(page).getByText('Plik many_errors.csv ma błędy, więc nic się nie zmieniło.')).toBeVisible()
  await expect(status(page).getByRole('listitem')).toHaveText([/^Wiersz 3: pole T20/, /^Wiersz 5: x_mm/, /^Wiersz 6: lotka odbita/])

  await load(page, dataFile('valid_public.csv'))
  await expect(status(page).getByRole('listitem')).toHaveText([/^To wersja publiczna/])

  const [header] = await linesOf(dataFile('valid_raw.csv'))
  const evil = `${header}\n${'<img src=x onerror=alert(1)>,,,,,,,,,,,\n'.repeat(5)}`
  await load(page, csvFile('<b>zły</b>.csv', evil))
  await expect(status(page)).toContainText('Plik <b>zły</b>.csv ma błędy')
  await expect(status(page).getByRole('listitem')).toHaveCount(20)
  await expect(status(page)).toContainText(/Pozostałych błędów: \d+/)
  await expect(status(page).locator('img, b')).toHaveCount(0)

  await load(page, csvFile('film.csv', 'a'.repeat(10_000_001)))
  await expect(status(page)).toContainText('Plik ma ponad 10 MB')
  expect(await saved(page)).toEqual(before)
})

test('plik, którego telefon nie może odczytać, to nie błąd bazy', async ({ page }) => {
  await page.goto('./#serie')
  await expect(page.getByText('Nie ma tu jeszcze żadnej serii.')).toBeVisible()
  await page.evaluate(() => {
    Blob.prototype.arrayBuffer = () => Promise.reject(new DOMException('', 'NotReadableError'))
  })
  await load(page, dataFile('export_b.csv'))
  await expect(status(page)).toHaveText(/^Nie udało się odczytać pliku export_b\.csv\./)
})

test('wczytanie pliku prosi przeglądarkę o trwały zapis', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { asked: 0 })
    StorageManager.prototype.persist = async () => {
      ;(window as unknown as { asked: number }).asked += 1
      return true
    }
  })
  await page.goto('./#serie')
  await expect(page.getByText('Nie ma tu jeszcze żadnej serii.')).toBeVisible()
  await load(page, dataFile('export_b.csv'))
  await expect(status(page)).toHaveText('Dodano 3 serie.')
  expect(await page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(1)
})

test('konflikt z tej samej chwili nie zmienia niczego, także innych serii z pliku', async ({ page }) => {
  await store(page, [{ ...series('bbb', 'BULL', 0), updated: '2026-12-20T11:00:02.000Z', throws: darts(2, LONG_AGO) }])
  const before = await saved(page)
  await load(page, dataFile('export_b.csv'))
  await expect(status(page)).toContainText('Seria „bbb” ma dwie różne wersje z tej samej chwili')
  expect(await saved(page)).toEqual(before)
})

test('usunięcie wymaga potwierdzenia, a wczytanie kopii przywraca serię', async ({ page }) => {
  await store(page, [series('a', 'T20', 5), series('b', 'BULL', 2, '2026-12-21T12:00:00.000Z')])
  const { path } = await download(page)
  await rows(page).nth(0).click()
  await expect(link(page, 'Rzucaj dalej')).toBeVisible()
  await button(page, 'Usuń').click()
  await expect(page.getByText(/^Usunąć 2 lotki w środek z 21 grudnia.*\? Zostaną tylko w zapisanych plikach\.$/)).toBeVisible()
  await button(page, 'Zostaw').click()
  await expect(rows(page)).toHaveCount(2)
  await button(page, 'Usuń').click()
  await button(page, 'Usuń serię').click()
  await expect(rows(page)).toHaveCount(1)
  await expect(status(page)).toHaveText('Seria usunięta.')
  await page.reload()
  await expect(rows(page)).toHaveCount(1)
  await load(page, path)
  await expect(status(page)).toHaveText('Dodano 1 serię, bez zmian: 1.')
  await expect(rows(page)).toHaveCount(2)
})

test('„Rzucaj dalej” otwiera wybraną serię, a „Nowa seria” wybór celu', async ({ page }) => {
  await store(page, [series('a', 'T20', 5), series('b', 'D16', 2, '2026-12-21T12:00:00.000Z')])
  await rows(page).nth(1).click()
  await link(page, 'Rzucaj dalej').click()
  await expect(page.getByRole('heading', { name: 'T20' })).toBeVisible()
  await expect(count(page)).toHaveText('5')
  await button(page, 'Wstecz').click()
  await link(page, 'Nowa seria').click()
  await expect(page.getByRole('heading', { name: 'W co rzucasz?' })).toBeVisible()
})

for (const screen of SCREENS) {
  test(`lista mieści się na ekranie ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen)
    const many = Array.from({ length: 14 }, (_, i) => series(`s${i}`, ['T20', 'BULL', 'D16'][i % 3], 99, `2025-09-${10 + i}T12:00:00.000Z`))
    await store(page, many)
    await rows(page).nth(1).click()
    await checkLayout(page)
    await button(page, 'Usuń').click()
    await checkLayout(page)
    const main = (await link(page, 'Nowa seria').boundingBox())!
    const profile = (await link(page, 'Twój profil').boundingBox())!
    expect([profile.y, profile.width], '„Twój profil” stoi obok').toEqual([main.y, main.width])
    expect(main.y + main.height, '„Nowa seria” zostaje na ekranie').toBeLessThanOrEqual(screen.height)
  })
}
