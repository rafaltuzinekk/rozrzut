// Strona pomiarowa: czas od żądania ekranu do profilu i mapy, czas zmiany wyniku, czas przygotowania
// gracza do lega i szansy po lotce oraz to, czy strona w tym czasie reaguje na dotyk. Limity są
// w docs/SPEC.md, punkty „Gdzie celować”, „Strategia 501” i „Szansa na lega”.

import authorCsv from '../../data/public/rzuty.csv?raw'
import { type AimingState, createAiming } from './engine/aiming'
import type { Timing } from './engine/aimingEngine'
import { R_BOARD_EDGE, segmentAt, targetCenter } from './engine/board'
import { createLeg } from './engine/leg'
import type { LegState, PlayerTiming } from './engine/legEngine'
import { parseThrows, type Series, type Throw } from './engine/throws'

const REPEATS = 5
const LIMIT_MS = 3000
const LIMIT_SCORE_MS = 100
const LIMIT_PLAYER_MS = 3000
const LIMIT_DART_MS = 50
const LIMIT_FRAME_MS = 100
// Po mapie dla 501. Pierwsza zmiana jest najwolniejsza, bo kod nie jest jeszcze skompilowany.
const SCORES = [170, 100, 40, 32, 2, 501]
// Stany po kolejnych lotkach, od początku lega do końca, na zmianę u obu graczy.
const LEG_STATES: LegState[] = [
  { thrower: 0, scores: [501, 501], remaining: 501, darts: 3 },
  { thrower: 0, scores: [501, 501], remaining: 441, darts: 2 },
  { thrower: 0, scores: [501, 501], remaining: 381, darts: 1 },
  { thrower: 1, scores: [181, 170], remaining: 170, darts: 3 },
  { thrower: 1, scores: [181, 170], remaining: 110, darts: 2 },
  { thrower: 0, scores: [181, 121], remaining: 121, darts: 2 },
  { thrower: 0, scores: [181, 121], remaining: 61, darts: 1 },
  { thrower: 0, scores: [48, 121], remaining: 48, darts: 3 },
  { thrower: 0, scores: [48, 121], remaining: 32, darts: 2 },
  { thrower: 1, scores: [16, 2], remaining: 2, darts: 3 },
]

// „Zmień cel” z trzema lotkami w ręce, czyli najdłuższa lista.
const CHOICE_STATES = LEG_STATES.filter(({ darts }) => darts === 3)

/** Zawsze te same liczby losowe od 0 do 1 (mulberry32). */
function randomNumbers(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

/** Seria 99 lotek w cel. Lotka za krawędzią tarczy to pudło bez pozycji. */
function randomSeries(target: string, [sx, sy]: number[], [dx, dy]: number[], corr: number, seed: number): Series {
  const random = randomNumbers(seed)
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
  const [cx, cy] = targetCenter(target)
  const throws = Array.from({ length: 99 }, (): Throw => {
    const [a, b] = [normal(), normal()]
    const x = Math.round((cx + dx + sx * a) * 10) / 10
    const y = Math.round((cy + dy + sy * (corr * a + Math.sqrt(1 - corr * corr) * b)) * 10) / 10
    const time = '2026-12-25'
    return Math.hypot(x, y) <= R_BOARD_EDGE
      ? { x, y, segment: segmentAt(x, y), time }
      : { x: null, y: null, segment: '0', time }
  })
  return { id: `${target}-${seed}`, target, updated: null, throws }
}

const BEGINNER_TARGETS = ['D20', 'D16', 'D8', 'D4', 'D10', 'T20', 'T19']
const CASES: { label: string; series: readonly Series[] }[] = [
  { label: 'autor, 495 lotek', series: parseThrows(authorCsv) },
  { label: '9 × 7 mm ze znoszeniem, 99 lotek', series: [randomSeries('BULL', [9, 7], [-6, 4], 0.3, 1)] },
  { label: '40 × 50 mm, 99 lotek', series: [randomSeries('BULL', [40, 50], [0, 0], 0, 2)] },
  { label: '10 × 20 mm ze znoszeniem, 99 lotek', series: [randomSeries('BULL', [10, 20], [-5, 5], 0.5, 3)] },
  {
    label: '45 × 60 mm, 7 celów i dużo pudeł, 693 lotki',
    series: BEGINNER_TARGETS.map((target, i) => randomSeries(target, [45, 60], [5, -10], 0, 10 + i)),
  },
]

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

interface Run extends Timing {
  /** Od żądania ekranu do profilu i do mapy, razem ze startem Workera. */
  profileShown: number
  total: number
  /** Od zmiany wyniku do nowej mapy, dla SCORES. */
  scores: number[]
}

/** Jedno liczenie w nowym Workerze, tak jak po otwarciu ekranu, a potem zmiany wyniku. */
function run(series: readonly Series[]): Promise<Run> {
  return new Promise((resolve, reject) => {
    let begin = performance.now()
    let profileShown = NaN
    let first: (Timing & { total: number }) | null = null
    const scores: number[] = []
    const aiming = createAiming((state: AimingState) => {
      const elapsed = performance.now() - begin
      if (state.status === 'computing') {
        if (state.estimate) profileShown = elapsed
        return
      }
      if (state.status !== 'ready') {
        aiming.dispose()
        return reject(new Error(state.status === 'error' ? state.message : `brak mapy: ${state.status}`))
      }
      if (first) scores.push(elapsed)
      else first = { ...state.milliseconds, total: elapsed }
      if (scores.length === SCORES.length) {
        aiming.dispose()
        return resolve({ ...first, profileShown, scores })
      }
      begin = performance.now()
      aiming.setScore(SCORES[scores.length])
    })
    aiming.request(series, 501)
  })
}

interface LegRun extends PlayerTiming {
  /** Od żądania do gotowego gracza, razem z profilem i startem Workera. */
  total: number
  /** Od pytania do szansy, drogi i planu B, dla LEG_STATES. */
  darts: number[]
  /** Od pytania do listy pól przy zmianie celu, dla CHOICE_STATES. */
  choices: number[]
}

/** Przygotowanie w nowym Workerze, tak jak przed legiem. Rywal ma ten sam profil, więc liczy się raz. */
async function runLeg(series: readonly Series[]): Promise<LegRun> {
  const leg = createLeg()
  try {
    const begin = performance.now()
    const timings = (await leg.prepare([{ series }, { series }]))?.milliseconds
    const total = performance.now() - begin
    if (timings?.length !== 1) throw new Error('przygotowanie nie policzyło jednego gracza')
    const darts: number[] = []
    for (const state of LEG_STATES) {
      const asked = performance.now()
      await leg.view(state)
      darts.push(performance.now() - asked)
    }
    const choices: number[] = []
    for (const state of CHOICE_STATES) {
      const asked = performance.now()
      await leg.choices(state)
      choices.push(performance.now() - asked)
    }
    return { ...timings[0], total, darts, choices }
  } finally {
    leg.dispose()
  }
}

const whole = (values: number[]) => values.map((value) => Math.round(value)).join(' ')
const verdict = (ok: boolean) => (ok ? 'mieści się' : 'NIE MIEŚCI SIĘ')

async function measure(probe: number): Promise<string> {
  const lines = [
    navigator.userAgent,
    `Rdzenie: ${navigator.hardwareConcurrency}. Czasy w ms, ${REPEATS} powtórzeń.`,
    `Adres: ${location.protocol}//, bezpieczny kontekst: ${isSecureContext ? 'tak' : 'nie'}.`,
    `Próba szybkości: ${Math.round(probe)} ms. WebAssembly: ${typeof WebAssembly === 'undefined' ? 'brak' : 'jest'}.`,
  ]
  let slowest = 0
  let slowestScore = 0
  let slowestPlayer = 0
  let slowestDart = 0
  for (const { label, series } of CASES) {
    const runs: Run[] = []
    const legs: LegRun[] = []
    for (let i = 1; i <= REPEATS; i++) {
      status.textContent = `Liczę: ${label}, ${i} z ${REPEATS}`
      runs.push(await run(series))
      legs.push(await runLeg(series))
    }
    const each = (pick: (one: Run) => number) => whole(runs.map(pick))
    const longest = (one: Run) => Math.max(...one.scores)
    const eachLeg = (pick: (one: LegRun) => number) => whole(legs.map(pick))
    const longestDart = (one: LegRun) => Math.max(...one.darts)
    slowest = Math.max(slowest, ...runs.map(({ total }) => total))
    slowestScore = Math.max(slowestScore, ...runs.map(longest))
    slowestPlayer = Math.max(slowestPlayer, ...legs.map(({ total }) => total))
    slowestDart = Math.max(slowestDart, ...legs.map(longestDart))
    lines.push(
      '',
      label,
      `  profil: ${each(({ profile }) => profile)}, na ekranie: ${each(({ profileShown }) => profileShown)}`,
      `  strategia: ${each(({ strategy }) => strategy)}`,
      `  mapa: ${each(({ map }) => map)}`,
      `  od żądania do mapy: ${each(({ total }) => total)}`,
      `  zmiana wyniku, najdłuższa: ${each(longest)}`,
      `  gracz do lega: ${eachLeg(({ total }) => total)}, w tym rozkład podejść: ${eachLeg(({ visits }) => visits)}`,
      `  szansa po lotce, najdłuższa: ${eachLeg(longestDart)}`,
      `  lista pól na trzy lotki, pierwsza: ${eachLeg(({ choices }) => choices[0])}, najdłuższa: ${eachLeg(({ choices }) => Math.max(...choices))}`,
    )
  }
  lines.push(
    '',
    `Do mapy najwolniej: ${Math.round(slowest)} ms, limit ${LIMIT_MS}: ${verdict(slowest <= LIMIT_MS)}`,
    `Zmiana wyniku: ${Math.round(slowestScore)} ms, limit ${LIMIT_SCORE_MS}: ${verdict(slowestScore <= LIMIT_SCORE_MS)}`,
    `Przygotowanie gracza: ${Math.round(slowestPlayer)} ms, limit ${LIMIT_PLAYER_MS}: ${verdict(slowestPlayer <= LIMIT_PLAYER_MS)}`,
    `Szansa po lotce: ${Math.round(slowestDart)} ms, limit ${LIMIT_DART_MS}: ${verdict(slowestDart <= LIMIT_DART_MS)}`,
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
