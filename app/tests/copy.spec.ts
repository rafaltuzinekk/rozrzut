import { type Download, expect, type Page, test } from '@playwright/test'
import { BOARD_PORT } from '../playwright.config'
import { formatThrows } from '../src/engine/throws'
import type * as LegFile from '../src/game/legFile'
import type { StoredLeg } from '../src/game/legs'
import type * as Samples from '../src/game/sampleLegs'
import { csvFile, linesOf } from './files.js'
import { legWith, put, savedLegs } from './legHelpers'
import { button, checkLayout, darts, link, type Saved, saved } from './seriesHelpers'

// Kopia zapasowa na ekranie „Twoje serie”: zapis i wczytanie obu plików.

const TIME = '2026-12-22T17:00:00.000Z'
const TARGETS = ['BULL', 'T20', 'T19', 'D20', 'D16', 'T20', 'T19']
const SERIES: Saved[] = TARGETS.map((target, i) => ({ id: `s${i}`, target, updated: TIME, throws: darts(6, TIME) }))
/** Cztery zakończone legi, od l1 do l4, i plik z nimi. */
let LEGS: StoredLeg[]
let LEGS_TEXT: string
const ADVICE = 'Zapisz kopię, zanim go zmienisz albo wyczyścisz przeglądarkę.'
const OPEN_LEG = ' Leg, który trwa, wejdzie do następnej kopii.'

const status = (page: Page) => page.getByRole('status')
const advice = (page: Page) => page.locator('.backup > p')
const load = (page: Page, files: string[] | ReturnType<typeof csvFile>[]) => page.getByLabel('Pliki kopii').setInputFiles(files)
const open = (page: Page, series: Saved[], legs: StoredLeg[]) => put(page, { series, legs }, '#serie')
/** Leg z pliku nie ma ziarna ani profilu. */
const fromFile = (legs: readonly StoredLeg[]) => legs.map(({ play: _, ...leg }) => leg)
const lines = (text: string) => text.trim().split('\n')

// Plik z legami powstaje na stronie, bo Node nie wczytuje JSON-a tak jak Vite.
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage()
  await page.goto(`http://localhost:${BOARD_PORT}/rozrzut/tests/board.html`)
  ;[LEGS, LEGS_TEXT] = await page.evaluate(async (modules): Promise<[StoredLeg[], string]> => {
    const { sampleLeg }: typeof Samples = await import(/* @vite-ignore */ `${modules}sampleLegs.ts`)
    const { formatLegs }: typeof LegFile = await import(/* @vite-ignore */ `${modules}legFile.ts`)
    const legs = [1, 2, 3, 4].map((seed) => sampleLeg({ id: `l${seed}`, seed, start: `2026-12-2${seed}T18:00:00.000Z` }))
    return [legs, formatLegs(legs)]
  }, '/rozrzut/src/game/')
  await page.close()
})

async function download(page: Page, name: string): Promise<Download> {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()])
  return file
}

test.describe('przeglądarka, która pobiera pliki', () => {
  test('każde dotknięcie pobiera jeden plik, a po obu są dwa', async ({ page }) => {
    const all: string[] = []
    page.on('download', (file) => all.push(file.suggestedFilename()))
    await open(page, SERIES, LEGS)
    await expect(advice(page)).toHaveText(`Tylko na tym telefonie: 7 serii i 4 legi. ${ADVICE}`)
    const throws = await download(page, 'Zapisz kopię')
    expect(throws.suggestedFilename()).toMatch(/^rzuty-\d{4}-\d\d-\d\d\.csv$/)
    await expect(status(page)).toHaveText('Rzuty są już w pliku. Zostały legi.Zapisz legi')
    expect(all).toHaveLength(1)
    const legs = await download(page, 'Zapisz legi')
    expect(legs.suggestedFilename()).toMatch(/^legi-\d{4}-\d\d-\d\d\.csv$/)
    await expect(status(page)).toHaveText('Kopia gotowa, dwa pliki: 7 serii i 4 legi.')
    expect(await linesOf(await throws.path())).toEqual(lines(formatThrows(SERIES)))
    expect(await linesOf(await legs.path())).toEqual(lines(LEGS_TEXT))
    expect(all).toHaveLength(2)
  })

  test('same serie to jeden plik', async ({ page }) => {
    await open(page, SERIES, [])
    await expect(advice(page)).toHaveText(`Tylko na tym telefonie: 7 serii. ${ADVICE}`)
    expect((await download(page, 'Zapisz kopię')).suggestedFilename()).toMatch(/^rzuty-/)
    await expect(status(page)).toHaveText('Kopia gotowa, jeden plik: 7 serii.')
  })

  test('same legi pobierają się od razu, a trwający zostaje poza plikiem i jest w komunikacie', async ({ page }) => {
    await open(page, [], [LEGS[0], legWith('T20 S20', { id: 'trwa' })])
    await expect(advice(page)).toHaveText(`Tylko na tym telefonie: 1 leg. ${ADVICE}`)
    const file = await download(page, 'Zapisz kopię')
    expect(file.suggestedFilename()).toMatch(/^legi-/)
    expect(await linesOf(await file.path())).toEqual(lines(LEGS_TEXT).filter((line) => /^(leg_id|l1),/.test(line)))
    await expect(status(page)).toHaveText(`Kopia gotowa, jeden plik: 1 leg.${OPEN_LEG}`)
  })

  test('trwający leg bez lotki nie jest w komunikacie, a sam nie daje kopii', async ({ page }) => {
    await open(page, [], [legWith('T20', { id: 'trwa' })])
    await expect(advice(page)).toHaveText('Masz kopię? Wczytaj ją tutaj, oba pliki naraz albo po jednym.')
    await expect(button(page, 'Zapisz kopię')).toBeDisabled()
    await open(page, SERIES, [LEGS[0], legWith('', { id: 'trwa' })])
    await download(page, 'Zapisz kopię')
    await download(page, 'Zapisz legi')
    await expect(status(page)).toHaveText('Kopia gotowa, dwa pliki: 7 serii i 1 leg.')
  })

  test('kopia czeka na odczyt legów', async ({ page }) => {
    await open(page, SERIES, LEGS)
    await page.addInitScript(() => {
      const { getAll } = IDBObjectStore.prototype
      IDBObjectStore.prototype.getAll = function (...args) {
        if (this.name === 'legs') throw new DOMException('', 'AbortError')
        return getAll.apply(this, args)
      }
    })
    await page.reload()
    await expect(page.locator('.row')).toHaveCount(7)
    await expect(page.getByRole('alert')).toContainText('Przeglądarka nie daje dostępu')
    await expect(button(page, 'Zapisz kopię')).toBeDisabled()
    await expect(page.getByText('Tylko na tym telefonie'), 'bez legów liczby byłyby nieprawdziwe').toHaveCount(0)
  })
})

for (const order of ['rzuty, legi', 'legi, rzuty']) {
  test(`po wyczyszczeniu bazy oba pliki oddają te same dane bez odświeżania: ${order}`, async ({ page }) => {
    await open(page, SERIES, LEGS)
    const paths = [await (await download(page, 'Zapisz kopię')).path(), await (await download(page, 'Zapisz legi')).path()]
    await open(page, [], [])
    await expect(page.locator('.list-empty')).toHaveText('Nie ma tu jeszcze żadnej serii.')
    await expect(button(page, 'Zapisz kopię')).toBeDisabled()
    if (order === 'legi, rzuty') paths.reverse()
    await load(page, paths)
    await expect(status(page)).toHaveText('Dodano 7 serii. Dodano 4 legi.')
    await expect(advice(page)).toHaveText(`Tylko na tym telefonie: 7 serii i 4 legi. ${ADVICE}`)
    await expect(page.locator('.row')).toHaveCount(7)
    await expect(page.locator('.top-end')).toHaveText('42 lotki')
    expect(await saved(page)).toEqual(SERIES)
    expect(await savedLegs(page)).toEqual(fromFile(LEGS))
    await load(page, paths)
    await expect(status(page)).toHaveText('Wszystkie serie z tego pliku są już zapisane. Wszystkie legi z tego pliku są już zapisane.')
  })
}

test('pliki można wczytać po jednym', async ({ page }) => {
  await open(page, [], [])
  await load(page, [csvFile('legi.csv', LEGS_TEXT)])
  await expect(status(page)).toHaveText('Dodano 4 legi.')
  await expect(advice(page)).toContainText('Tylko na tym telefonie: 4 legi.')
  await load(page, [csvFile('rzuty.csv', formatThrows(SERIES))])
  await expect(status(page)).toHaveText('Dodano 7 serii.')
  await expect(advice(page)).toContainText('Tylko na tym telefonie: 7 serii i 4 legi.')
})

test('jeden zły plik nie zmienia niczego, a każdy zły ma nad błędami swoją nazwę', async ({ page }) => {
  await open(page, [SERIES[0]], [LEGS[0]])
  const before = [await saved(page), await savedLegs(page)]
  const good = { throws: formatThrows(SERIES), legs: LEGS_TEXT }
  const wrong = (name: string) => status(page).getByText(`Plik ${name} ma błędy, więc nic się nie zmieniło.`)
  const spoiled = good.legs.replace(',player,1,1,501,', ',player,1,1,500,')

  await load(page, [csvFile('rzuty.csv', good.throws), csvFile('zle-legi.csv', spoiled)])
  await expect(wrong('zle-legi.csv')).toBeVisible()
  await expect(wrong('rzuty.csv')).toHaveCount(0)
  await expect(status(page).getByRole('listitem')).toHaveText([/^Wiersz 2: score_before/])

  await load(page, [csvFile('zle-rzuty.csv', 'co to jest'), csvFile('zle-legi.csv', spoiled)])
  await expect(wrong('zle-rzuty.csv')).toBeVisible()
  await expect(wrong('zle-legi.csv')).toBeVisible()

  // Złe dopiero przy łączeniu: inna treść z tej samej chwili. Plik z legami jest dobry, więc go nie wymienia.
  const conflict = formatThrows([{ ...SERIES[0], throws: darts(2, TIME) }, SERIES[1]])
  await load(page, [csvFile('legi.csv', good.legs), csvFile('inne-rzuty.csv', conflict)])
  await expect(wrong('inne-rzuty.csv')).toBeVisible()
  await expect(wrong('legi.csv')).toHaveCount(0)
  await expect(status(page).getByRole('listitem')).toHaveText([/^Seria „s0” ma dwie różne wersje/])

  await expect(advice(page)).toContainText('1 seria i 1 leg.')
  expect([await saved(page), await savedLegs(page)]).toEqual(before)
})

test('starsza kopia nie nadpisuje nowszego lega', async ({ page }) => {
  const newer = { ...LEGS[0], updated: '2026-12-30T10:00:00.000Z' }
  await open(page, [], [newer])
  await load(page, [csvFile('legi.csv', LEGS_TEXT)])
  await expect(status(page)).toHaveText('Dodano 3 legi, bez zmian: 1.')
  expect((await savedLegs(page))[0]).toEqual(newer)
})

test.describe('iPhone', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' })

  interface Shared {
    files: { name: string; type: string; text: string }[]
    active: boolean
  }
  const shared = (page: Page) => page.evaluate(() => (window as unknown as { shared: Shared[] }).shared)

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const shared: Shared[] = []
      Object.assign(window, { shared, shareError: '' })
      Object.defineProperty(navigator, 'canShare', { value: () => true })
      Object.defineProperty(navigator, 'share', {
        value: async ({ files }: { files: File[] }) => {
          const active = navigator.userActivation?.isActive ?? true
          const { shareError } = window as unknown as { shareError: string }
          if (shareError) throw new DOMException('', shareError)
          const read = files.map(async (file) => ({ name: file.name, type: file.type, text: await file.text() }))
          shared.push({ files: await Promise.all(read), active })
        },
      })
    })
  })

  /** Na wyborze celu aplikacja udaje zainstalowaną, bo inaczej podpowiedź zasłoni go przed wpisaniem danych do bazy. */
  const openAs = async (page: Page, installed: boolean, series: Saved[], legs: StoredLeg[]) => {
    await page.addInitScript((installed) => {
      Object.defineProperty(navigator, 'standalone', { get: () => installed || location.hash === '#cel' })
    }, installed)
    await open(page, series, legs)
  }

  for (const installed of [false, true]) {
    test(`${installed ? 'aplikacja z ekranu głównego' : 'Safari'}: jedno udostępnienie z oboma plikami`, async ({ page }) => {
      let downloads = 0
      page.on('download', () => (downloads += 1))
      await openAs(page, installed, SERIES, [...LEGS, legWith('T20', { id: 'trwa' })])
      await button(page, 'Zapisz kopię').click()
      await expect(status(page)).toHaveText(`Kopia gotowa, dwa pliki: 7 serii i 4 legi.${OPEN_LEG}`)
      const calls = await shared(page)
      expect(calls).toHaveLength(1)
      expect(calls[0].active, 'iPhone pozwala udostępniać tylko od razu po dotknięciu').toBe(true)
      expect(calls[0].files.map(({ name }) => name.replace(/\d/g, '0'))).toEqual(['rzuty-0000-00-00.csv', 'legi-0000-00-00.csv'])
      expect(calls[0].files.map(({ type }) => type)).toEqual(['text/csv', 'text/csv'])
      expect(calls[0].files.map(({ text }) => text)).toEqual([formatThrows(SERIES), LEGS_TEXT])

      const fail = (name: string) => page.evaluate((name) => Object.assign(window, { shareError: name }), name)
      await fail('AbortError')
      await button(page, 'Zapisz kopię').click()
      await expect(status(page), 'zamknięcie okna to nie błąd').toHaveText('')
      await fail('NotAllowedError')
      await button(page, 'Zapisz kopię').click()
      await expect(status(page)).toHaveText('Nie udało się zapisać kopii. Spróbuj jeszcze raz.')
      expect(downloads).toBe(0)
    })
  }

  test('sam jeden rodzaj to jeden plik', async ({ page }) => {
    await openAs(page, false, [], LEGS)
    await button(page, 'Zapisz kopię').click()
    await expect(status(page)).toHaveText('Kopia gotowa, jeden plik: 4 legi.')
    expect((await shared(page)).map(({ files }) => files.map(({ name }) => name.slice(0, 5)))).toEqual([['legi-']])
  })

  test('pusta lista w aplikacji z ekranu głównego podpowiada, jak przenieść rzuty z Safari', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
    await page.goto('./#serie')
    await expect(page.locator('.list-empty')).toHaveText(
      'Nie ma tu jeszcze żadnej serii. Rzuty z Safari nie przechodzą tu same: zapisz tam kopię i wczytaj ją poniżej.',
    )
  })
})

for (const screen of [
  { width: 360, height: 740 },
  { width: 390, height: 664 },
  { width: 393, height: 793 },
  { width: 1440, height: 900 },
]) {
  test(`„Zapisz legi” mieści się i jest widoczne na ekranie ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen)
    await open(page, SERIES, LEGS)
    await download(page, 'Zapisz kopię')
    await expect(button(page, 'Zapisz legi')).toBeVisible()
    await checkLayout(page)
    const [save, next, bar] = await Promise.all(
      [button(page, 'Wczytaj kopię'), button(page, 'Zapisz legi'), link(page, 'Nowa seria')].map(async (one) => (await one.boundingBox())!),
    )
    expect([next.x, next.width], 'stoi pod „Wczytaj kopię”').toEqual([save.x, save.width])
    expect(next.y + next.height, 'dolny pasek go nie zasłania').toBeLessThanOrEqual(bar.y - 12)
    await download(page, 'Zapisz legi')
    await expect(status(page)).toHaveText('Kopia gotowa, dwa pliki: 7 serii i 4 legi.')
    await checkLayout(page)
  })
}
