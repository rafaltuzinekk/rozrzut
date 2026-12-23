// Strona pomiarowa: czas strategii w Web Workerze i to, czy strona w tym czasie reaguje na dotyk.
// Limity są w docs/SPEC.md, punkt „Strategia 501”.

import type { StrategyReply, StrategyRequest } from './engine/strategy.worker'
import { CASES, H_MM, K, type PhoneCase } from './phoneCases'

const REPEATS = 5
const LIMIT_MS = 3000
const LIMIT_FRAME_MS = 100
const SCORE = 170

const LABELS: Record<string, string> = {
  author: 'profil autora',
  '9x7_drift': '9 × 7 mm ze znoszeniem',
  '40x50': '40 × 50 mm',
  '10x20_drift': '10 × 20 mm ze znoszeniem',
}

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const startButton = element<HTMLButtonElement>('start')
const tapButton = element<HTMLButtonElement>('tap')
const status = element('status')
const report = element<HTMLTextAreaElement>('report')

let measuring = false
let taps = 0
let slowestTap = 0
let slowestFrame = 0
let wasHidden = false

tapButton.addEventListener('pointerdown', (event) => {
  taps += 1
  tapButton.textContent = `Dotknięcia: ${taps}`
  if (measuring) slowestTap = Math.max(slowestTap, performance.now() - event.timeStamp)
})
document.addEventListener('visibilitychange', () => {
  if (measuring && document.hidden) wasHidden = true
})

function watchFrames(): void {
  let last = performance.now()
  const frame = () => {
    const now = performance.now()
    slowestFrame = Math.max(slowestFrame, now - last)
    last = now
    if (measuring) requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

/**
 * Czas 3 mln mnożeń w głównym wątku w ms. Z kompilacją JIT to kilka ms, bez niej kilkadziesiąt razy
 * więcej. Bez JIT działa np. Safari 27 na stronach http:// i każde Safari w Trybie blokady.
 */
function speedProbe(): number {
  const numbers = Float64Array.from({ length: 1000 }, (_, i) => 1 / (i + 1))
  const begin = performance.now()
  let sum = 0
  for (let repeat = 0; repeat < 3000; repeat++) {
    for (let i = 0; i < numbers.length; i++) sum += numbers[i] * numbers[999 - i]
  }
  // Warunek używa sumy, żeby kompilator nie usunął pętli.
  return sum > 0 ? performance.now() - begin : NaN
}

interface Run {
  probabilities: number
  programming: number
  /** Od utworzenia Workera do odebrania wyniku. */
  total: number
  visits: number
}

/** Jedno liczenie w nowym Workerze, tak jak po otwarciu aplikacji. */
function run({ shared, targets }: PhoneCase): Promise<Run> {
  return new Promise((resolve, reject) => {
    const begin = performance.now()
    const worker = new Worker(new URL('./engine/strategy.worker.ts', import.meta.url), { type: 'module' })
    const finish = (settle: () => void) => {
      worker.terminate()
      settle()
    }
    worker.onerror = (event) => finish(() => reject(new Error(event.message || 'Worker nie wystartował')))
    worker.onmessage = ({ data }: MessageEvent<StrategyReply>) =>
      finish(() => {
        if ('error' in data) return reject(new Error(data.error))
        const { milliseconds, visits } = data.solution
        resolve({ ...milliseconds, total: performance.now() - begin, visits: visits[SCORE] })
      })
    const request: StrategyRequest = { shared, targets, options: { k: K, h: H_MM } }
    worker.postMessage(request)
  })
}

const whole = (values: number[]) => values.map((value) => Math.round(value)).join(' ')
const decimal = (value: number) => value.toFixed(3).replace('.', ',')
const verdict = (ok: boolean) => (ok ? 'mieści się' : 'NIE MIEŚCI SIĘ')

async function measure(probe: number): Promise<string> {
  const lines = [
    navigator.userAgent,
    `Rdzenie: ${navigator.hardwareConcurrency}. Czasy w ms, ${REPEATS} powtórzeń.`,
    `Adres: ${location.protocol}//, bezpieczny kontekst: ${isSecureContext ? 'tak' : 'nie'}.`,
    `Próba szybkości: ${Math.round(probe)} ms. WebAssembly: ${typeof WebAssembly === 'undefined' ? 'brak' : 'jest'}.`,
  ]
  let slowest = 0
  for (const item of CASES) {
    const runs: Run[] = []
    for (let i = 1; i <= REPEATS; i++) {
      status.textContent = `Liczę: ${LABELS[item.name] ?? item.name}, ${i} z ${REPEATS}`
      runs.push(await run(item))
    }
    const totals = runs.map(({ total }) => total)
    slowest = Math.max(slowest, ...totals)
    lines.push(
      '',
      LABELS[item.name] ?? item.name,
      `  prawdopodobieństwa: ${whole(runs.map(({ probabilities }) => probabilities))}`,
      `  programowanie: ${whole(runs.map(({ programming }) => programming))}`,
      `  razem z Workerem: ${whole(totals)}`,
      `  podejścia od ${SCORE}: ${decimal(runs[0].visits)}, siatka 1 mm: ${decimal(item.referenceVisits[SCORE - 2])}`,
    )
  }
  lines.push(
    '',
    `Najwolniejsze: ${Math.round(slowest)} ms, limit ${LIMIT_MS}: ${verdict(slowest <= LIMIT_MS)}`,
    `Przerwa między klatkami: ${Math.round(slowestFrame)} ms, limit ${LIMIT_FRAME_MS}: ${verdict(slowestFrame <= LIMIT_FRAME_MS)}`,
    `Dotknięcia: ${taps}, największe opóźnienie: ${Math.round(slowestTap)} ms`,
  )
  if (wasHidden) lines.push('UWAGA: strona była w tle, powtórz pomiar.')
  return lines.join('\n')
}

if (!isSecureContext) {
  status.textContent = 'Uwaga: strona nie działa przez HTTPS. Safari może liczyć wtedy kilkadziesiąt razy wolniej.'
}

startButton.addEventListener('click', async () => {
  startButton.disabled = true
  report.value = ''
  taps = slowestTap = slowestFrame = 0
  tapButton.textContent = 'Dotknięcia: 0'
  wasHidden = document.hidden
  const probe = speedProbe() // przed pomiarem klatek, bo blokuje stronę
  measuring = true
  watchFrames()
  try {
    report.value = await measure(probe)
    status.textContent = 'Koniec. Skopiuj wynik.'
  } catch (error) {
    status.textContent = `Błąd: ${error instanceof Error ? error.message : String(error)}`
  } finally {
    measuring = false
    startButton.disabled = false
  }
})
