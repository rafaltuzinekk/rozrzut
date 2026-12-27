// Najlepsza strategia do 181, jak w engine/src/rozrzut/strategy.py.
//
// Stan to (wynik na początku podejścia s, obecny wynik r, lotki w ręce d). V(s) to oczekiwana liczba
// podejść od s. Wyniki liczymy rosnąco, więc nieznane jest tylko v = V(s), do którego wraca „bust”.
// Najlepsze cele dla danego v dają wartość α + βv, a z niej v = α / (1 − β), i tak do zbieżności.

import { namedAims, type Point, R_BOARD_EDGE, SEGMENTS, segmentScore } from './board'
import { segmentProbabilities } from './fields'
import { H_DEFAULT_MM, K_DEFAULT, type Profile, profilesAt, smallestSd, type Targets } from './profile'

/** Od 181 w dół można w jednym podejściu zejść do 170 lub niżej i zrobić „bust” (SPEC). */
export const MAX_SCORE = 181
export const PHONE_STEPS_MM: readonly number[] = [8, 4, 2]

export const START_SCORE = 501
/** Od tego wyniku w dół gracz celuje według strategii, a wyżej w maksimum punktów. */
export const TOP_FINISH = 170
export const MIN_SCORE = 2
const MAX_DART = 60
// Od tego wyniku jedna lotka nie daje „bust”.
const NO_BUST = MAX_DART + MIN_SCORE
// Różnica do tej wartości to remis: wygrywa cel bliżej środka tarczy.
const TIE_VISITS = 1e-9
const CONVERGED = 1e-8
const MAX_ITERATIONS = 100
const MIN_LEAVE = 1e-12
const LARGE_VISITS = 1e9
// Szerokość przedziału v przy odrzucaniu celów, największe v, dla którego je stosujemy, i zapas na
// zaokrąglenia i remisy.
const INTERVAL_VISITS = 0.5
const MAX_INTERVAL_VISITS = 1000
const SLACK_VISITS = 1e-8
// Gdy krok zagęszczania ma najwyżej tyle celów, każdy stan sprawdza wszystkie. Dobrane pomiarem:
// przy 10 × 20 mm z korelacją 0,5 granica 1200 daje stratę 1,28%, a 3000 już 0,18%.
const FEW_AIMS = 3000
// Najwęższy kierunek, na jaki pozwalają ograniczenia szacowania: 2 · √(1 − 0,9) mm.
const MIN_GRID_SD_MM = 2 * Math.sqrt(1 - 0.9)

// Pola o tej samej liczbie punktów dają ten sam wynik, więc łączymy je w jedną kolumnę. Podwójne
// i DB są w niej razem z innymi, a osobno tylko dla lotki, która kończy lega.
export const DART_SCORES: readonly number[] = [...new Set(SEGMENTS.map(segmentScore))].sort((a, b) => a - b)
export const COLUMNS = DART_SCORES.length // 44, podzielne przez 4
const FINISHES = SEGMENTS.filter((name) => name.startsWith('D'))
export const WIDTH = COLUMNS + FINISHES.length
const SCORE_COLUMN = SEGMENTS.map((name) => DART_SCORES.indexOf(segmentScore(name)))
const FINISH_COLUMN = SEGMENTS.map((name) => (name.startsWith('D') ? COLUMNS + FINISHES.indexOf(name) : -1))

export interface Options {
  k?: number
  h?: number
  maxScore?: number
}

export interface GridOptions extends Options {
  /** Kroki siatki w mm: pierwszy na całej tarczy, następne wokół użytych punktów. */
  steps?: readonly number[]
  fewAims?: number
}

/** Same dane. Cel dla stanu podaje aimAt, a wartość pierwszej lotki w dowolnym punkcie firstDart. */
export interface Solution {
  /** Oczekiwane podejścia i lotki do zera; indeks to wynik, dla 0 i 1 jest NaN. */
  visits: Float64Array
  darts: Float64Array
  /** Cele [x0, y0, x1, y1, …] w mm. */
  points: Float64Array
  /** Prawdopodobieństwa celów z points: WIDTH liczb na cel, jak w groupedProbabilities. */
  grouped: Float64Array
  /** Numer celu dla stanu, −1 gdy do stanu nie da się dojść. */
  index: Int32Array
  /** Czas obu części obliczeń w ms. */
  milliseconds: { probabilities: number; programming: number }
}

/** Lista celów i wiersz grouped dla każdego z nich, od celu najbliższego środkowi tarczy. */
interface Aims {
  points: Float64Array
  grouped: Float64Array
}

/** Cele do sprawdzenia w stanie; null to wszystkie. */
type Candidates = (state: number) => Int32Array | null

/** Koniec przedziału v: ostatnia lotka dla wyników do 61 i druga lotka dla wszystkich celów. */
interface End {
  v: number
  value: Float64Array
  slope: Float64Array
  two: SecondDart[]
}

interface SecondDart {
  values: Float64Array
  smallest: number
  slope: number
}

type Table = Pick<Solution, 'visits' | 'darts' | 'index'>

/** Miejsce stanu w Solution.index; size to liczba wyników, od 0. */
export const stateNumber = (size: number, start: number, remaining: number, darts: number) =>
  (start * size + remaining) * 4 + darts

/** Punkty co step mm na całej tarczy i 81 środków pól: [x0, y0, x1, y1, …]. */
export function gridAims(step: number): Float64Array {
  const half = Math.floor(R_BOARD_EDGE / step)
  const out: number[] = []
  for (let i = -half; i <= half; i++) {
    for (let j = -half; j <= half; j++) {
      if (Math.hypot(i * step, j * step) <= R_BOARD_EDGE) out.push(i * step, j * step)
    }
  }
  for (const [x, y] of Object.values(namedAims())) out.push(x, y)
  return Float64Array.from(out)
}

const pointKey = (x: number, y: number) => `${Math.round(x * 1e6)},${Math.round(y * 1e6)}`

/** Cele bez powtórzeń, od najbliższego środkowi: przy remisie wygrywa pierwszy. */
function sortedAims(points: Float64Array): Float64Array {
  const unique = new Map<string, Point>()
  for (let i = 0; i < points.length; i += 2) {
    const key = pointKey(points[i], points[i + 1])
    if (!unique.has(key)) unique.set(key, [points[i], points[i + 1]])
  }
  const radius = ([x, y]: Point) => Math.round(Math.hypot(x, y) * 1e9)
  const sorted = [...unique.values()].sort((a, b) => radius(a) - radius(b) || a[0] - b[0] || a[1] - b[1])
  return Float64Array.from(sorted.flat())
}

/** Prawdopodobieństwa celu: kolumny DART_SCORES, potem FINISHES. */
export function groupedProbabilities(
  points: Float64Array,
  shared: Profile,
  targets: Targets,
  k = K_DEFAULT,
  h = H_DEFAULT_MM,
): Float64Array {
  const probabilities = segmentProbabilities(points, profilesAt(points, shared, targets, k, h))
  const count = points.length / 2
  const out = new Float64Array(count * WIDTH)
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < SEGMENTS.length; j++) {
      const p = probabilities[i * SEGMENTS.length + j]
      out[i * WIDTH + SCORE_COLUMN[j]] += p
      if (FINISH_COLUMN[j] >= 0) out[i * WIDTH + FINISH_COLUMN[j]] = p
    }
  }
  return out
}

/** Kolumna FINISHES, która kończy lega z tego wyniku, albo −1. */
export function finishColumn(remaining: number): number {
  const finish = FINISHES.findIndex((name) => segmentScore(name) === remaining)
  return finish < 0 ? -1 : COLUMNS + finish
}

/** Wyniki, które można mieć w podejściu od start: [z 1 lotką, z 2 lotkami]. */
export function reachable(start: number): [number[], number[]] {
  const next = (scores: number[]) =>
    [...new Set(scores.flatMap((r) => DART_SCORES.map((points) => r - points)))].filter((r) => r >= MIN_SCORE)
  const two = next([start])
  return [next(two), two]
}

/** Czy w podejściu od start można mieć ten wynik z tyloma lotkami w ręce. */
export function canReach(start: number, remaining: number, darts: number): boolean {
  return darts === 3 ? remaining === start : reachable(start)[darts - 1].includes(remaining)
}

function program({ points, grouped }: Aims, maxScore: number, candidates: Candidates, guess?: Float64Array): Table {
  const count = points.length / 2
  const size = maxScore + 1
  const index = new Int32Array(size * size * 4).fill(-1)
  const finish = Array.from({ length: size }, (_, r) => finishColumn(r))
  // [lotki w ręce][wynik]: wartość, jej nachylenie względem v i lotki, gdy powrót do s kosztuje 0.
  const level = () => Array.from({ length: 4 }, () => new Float64Array(size))
  const [value, slope, darts] = [level(), level(), level()]
  // Ostatnia lotka przy wszystkich celach: dla każdego celu prosta stała + nachylenie · v. Dla
  // wyniku niższego niż początek podejścia od niego nie zależy, więc liczymy ją raz.
  const lines: { constant: Float64Array; slope: Float64Array }[] = []
  const next = new Float64Array(COLUMNS)
  const values = new Float64Array(count)
  let v = 0

  /** Wartość następnego stanu po każdej liczbie punktów; „bust” to bust. */
  function setNext(from: Float64Array, remaining: number, bust: number): void {
    for (let j = 0; j < COLUMNS; j++) {
      const left = remaining - DART_SCORES[j]
      next[j] = left >= MIN_SCORE ? from[left] : bust
    }
  }

  /** Σ p · next dla jednego celu; kończąca podwójna ma wartość 0 zamiast „bust”. */
  function expected(aim: number, winning: number, bust: number): number {
    const row = aim * WIDTH
    // Cztery niezależne sumy: procesor liczy je równolegle, a to najdroższa pętla programu.
    let [a, b, c, d] = [0, 0, 0, 0]
    for (let j = 0; j < COLUMNS; j += 4) {
      a += grouped[row + j] * next[j]
      b += grouped[row + j + 1] * next[j + 1]
      c += grouped[row + j + 2] * next[j + 2]
      d += grouped[row + j + 3] * next[j + 3]
    }
    const sum = a + b + (c + d)
    return winning < 0 ? sum : sum - grouped[row + winning] * bust
  }

  function setLines(remaining: number): void {
    const line = { constant: new Float64Array(count), slope: new Float64Array(count) }
    setNext(value[0], remaining, 0)
    for (let aim = 0; aim < count; aim++) line.constant[aim] = expected(aim, -1, 0)
    setNext(slope[0], remaining, 1)
    for (let aim = 0; aim < count; aim++) line.slope[aim] = expected(aim, finish[remaining], 1)
    lines[remaining] = line
  }

  // Druga lotka przy wyniku niższym niż początek podejścia: wartość celu jest wklęsłą funkcją v, tą
  // samą dla każdego początku. Wszystkie cele liczymy tylko na końcach przedziału v. W środku wartość
  // celu leży nad cięciwą, a najmniejsza pod stycznymi najlepszych celów z obu końców. Cel, którego
  // cięciwa jest wszędzie nad stycznymi, nie może wygrać, więc odrzucenie go nie zmienia wyniku.
  const ends = new Map<number, End>()
  const shortlists = new Map<number, Int32Array>()

  function endAt(number: number): End {
    let end = ends.get(number)
    if (!end) {
      end = { v: number * INTERVAL_VISITS, value: new Float64Array(NO_BUST).fill(NaN), slope: new Float64Array(NO_BUST), two: [] }
      ends.set(number, end)
    }
    return end
  }

  /** Najlepsza ostatnia lotka przy v z końca przedziału, dla wyniku, od którego „bust” jest możliwy. */
  function fillLast(end: End, remaining: number): void {
    const line = lines[remaining]
    let smallest = Infinity
    let best = 0
    for (let aim = 0; aim < count; aim++) {
      const found = line.constant[aim] + end.v * line.slope[aim]
      if (found < smallest) {
        smallest = found
        best = aim
      }
    }
    end.value[remaining] = smallest
    end.slope[remaining] = line.slope[best]
  }

  function secondDart(end: End, remaining: number): SecondDart {
    if (end.two[remaining]) return end.two[remaining]
    const winning = finish[remaining]
    const slopes = new Float64Array(COLUMNS)
    for (let j = 0; j < COLUMNS; j++) {
      const left = remaining - DART_SCORES[j]
      if (left >= MIN_SCORE && left < NO_BUST && Number.isNaN(end.value[left])) fillLast(end, left)
      next[j] = left < MIN_SCORE ? end.v : left < NO_BUST ? end.value[left] : value[1][left]
      slopes[j] = left < MIN_SCORE ? 1 : left < NO_BUST ? end.slope[left] : 0
    }
    const found = new Float64Array(count)
    let best = 0
    for (let aim = 0; aim < count; aim++) {
      found[aim] = expected(aim, winning, end.v)
      if (found[aim] < found[best]) best = aim
    }
    next.set(slopes)
    return (end.two[remaining] = { values: found, smallest: found[best], slope: expected(best, winning, 1) })
  }

  /** Cele, które mogą być najlepsze dla v z przedziału, do którego należy obecne v. */
  function shortlist(remaining: number): Int32Array {
    const number = Math.floor(v / INTERVAL_VISITS)
    const key = number * NO_BUST * 2 + remaining
    let list = shortlists.get(key)
    if (!list) {
      const low = secondDart(endAt(number), remaining)
      const high = secondDart(endAt(number + 1), remaining)
      // Styczne przecinają się w ułamku u przedziału i tam ograniczenie jest najsłabsze.
      const bend = (low.slope - high.slope) * INTERVAL_VISITS
      const rise = high.smallest - low.smallest - high.slope * INTERVAL_VISITS
      const u = bend > 0 ? Math.min(Math.max(rise / bend, 0), 1) : 0
      const bound = low.smallest + low.slope * INTERVAL_VISITS * u + SLACK_VISITS
      const kept: number[] = []
      for (let aim = 0; aim < count; aim++) {
        const [a, b] = [low.values[aim], high.values[aim]]
        if (
          a + (b - a) * u <= bound ||
          a <= low.smallest + SLACK_VISITS ||
          b <= high.smallest + SLACK_VISITS
        ) kept.push(aim)
      }
      list = Int32Array.from(kept)
      shortlists.set(key, list)
    }
    return list
  }

  /** Najlepszy cel w stanie i jego wartość, nachylenie i lotki. */
  function improve(start: number, remaining: number, inHand: number): void {
    const state = stateNumber(size, start, remaining, inHand)
    const winning = finish[remaining]
    const list =
      candidates(state) ?? (inHand === 2 && remaining < start && v < MAX_INTERVAL_VISITS ? shortlist(remaining) : null)
    const length = list ? list.length : count
    let smallest = Infinity
    if (!list && inHand === 1) {
      const line = lines[remaining]
      for (let i = 0; i < length; i++) {
        const found = (values[i] = line.constant[i] + v * line.slope[i])
        if (found < smallest) smallest = found
      }
    } else {
      setNext(value[inHand - 1], remaining, v)
      for (let i = 0; i < length; i++) {
        const found = (values[i] = expected(list ? list[i] : i, winning, v))
        if (found < smallest) smallest = found
      }
    }
    let best = 0
    while (values[best] > smallest + TIE_VISITS) best++
    const aim = list ? list[best] : best
    index[state] = aim
    value[inHand][remaining] = values[best]
    setNext(slope[inHand - 1], remaining, 1)
    slope[inHand][remaining] = expected(aim, winning, 1)
    setNext(darts[inHand - 1], remaining, 0)
    darts[inHand][remaining] = 1 + expected(aim, winning, 0)
  }

  for (let start = MIN_SCORE; start <= maxScore; start++) {
    const [one, two] = reachable(start)
    const free: [number[], number[]] = [[], []]
    for (const [i, scores] of [one, two].entries()) {
      for (const remaining of scores) {
        // Bez możliwego „bust” stan nie zależy od początku podejścia, jeśli ten jest wyższy.
        if (remaining < start && remaining >= (i + 1) * MAX_DART + MIN_SCORE) {
          index[stateNumber(size, start, remaining, i + 1)] = index[stateNumber(size, remaining, remaining, i + 1)]
        } else free[i].push(remaining)
      }
    }
    v = guess ? guess[start] : value[0][start - 1] + 5
    let converged = false
    for (let iteration = 0; iteration < MAX_ITERATIONS && !converged; iteration++) {
      value[0][start] = v
      slope[0][start] = 1
      darts[0][start] = 0
      if (iteration === 0 && !candidates(stateNumber(size, start, start, 1))) {
        value[0][start] = 0
        setLines(start)
        value[0][start] = v
      }
      for (const remaining of free[0]) improve(start, remaining, 1)
      for (const remaining of free[1]) improve(start, remaining, 2)
      improve(start, start, 3)
      const leave = 1 - slope[3][start]
      if (leave < MIN_LEAVE) {
        if (v >= LARGE_VISITS) {
          throw new Error(`z wyniku ${start} nie da się skończyć lega przy tych celach i tym profilu`)
        }
        // Za małe v wybiera powrót do start. Duże v wybiera cele, które z niego wychodzą.
        v = LARGE_VISITS
        continue
      }
      const previous = v
      v = (1 + value[3][start] - slope[3][start] * v) / leave
      converged = Math.abs(v - previous) <= CONVERGED * v
    }
    if (!converged) throw new Error(`strategia od wyniku ${start} nie zbiegła się`)
    const dartsToEnd = darts[3][start] / (1 - slope[3][start])
    // Od teraz start jest zwykłym, znanym wynikiem.
    for (const inHand of [1, 2]) {
      darts[inHand][start] += slope[inHand][start] * dartsToEnd
      slope[inHand][start] = 0
    }
    value[0][start] = v
    slope[0][start] = 0
    darts[0][start] = dartsToEnd
    if (lines[start] && start < NO_BUST) setLines(start)
  }
  value[0].fill(NaN, 0, MIN_SCORE)
  darts[0].fill(NaN, 0, MIN_SCORE)
  return { visits: value[0], darts: darts[0], index }
}

/** Punkt celowania dla stanu. Powyżej najwyższego policzonego startu tylko tam, gdzie „bust” jest niemożliwy. */
export function aimAt({ visits, points, index }: Solution, visitStart: number, remaining: number, dartsInHand: number): Point {
  const size = visits.length
  let row = -1
  const integers = [visitStart, remaining, dartsInHand].every(Number.isInteger)
  if (integers && remaining >= MIN_SCORE && remaining < size && dartsInHand >= 1 && dartsInHand <= 3) {
    const noBust = remaining >= dartsInHand * MAX_DART + MIN_SCORE
    if (visitStart < size) {
      if (visitStart >= remaining) row = index[stateNumber(size, visitStart, remaining, dartsInHand)]
    } else if (visitStart <= START_SCORE && noBust && canReach(visitStart, remaining, dartsInHand)) {
      row = index[stateNumber(size, remaining, remaining, dartsInHand)]
    }
  }
  if (row < 0) {
    throw new Error(
      `do tego stanu nie da się dojść: początek podejścia ${visitStart}, wynik ${remaining}, ` +
        `lotki w ręce ${dartsInHand}`,
    )
  }
  return [points[2 * row], points[2 * row + 1]]
}

/** Wartość każdego wyniku lotki: [liczba punktów] i osobno wygrana, w układzie kolumn grouped. */
export interface DartValues {
  scores: Float64Array
  /** Kolumna podwójnej, która kończy lega, i poprawka do jej wartości; −1, gdy takiej nie ma. */
  finish: number
  correction: number
}

/** Oczekiwane punkty jednej lotki jako DartValues. */
export const POINTS: DartValues = { scores: Float64Array.from(DART_SCORES), finish: -1, correction: 0 }

/** Σ p · wartość dla każdego wiersza grouped. */
export function dartExpectation(grouped: Float64Array, { scores, finish, correction }: DartValues): Float64Array {
  const out = new Float64Array(grouped.length / WIDTH)
  for (let i = 0, row = 0; i < out.length; i++, row += WIDTH) {
    // Cztery niezależne sumy, jak w program.
    let [a, b, c, d] = [0, 0, 0, 0]
    for (let j = 0; j < COLUMNS; j += 4) {
      a += grouped[row + j] * scores[j]
      b += grouped[row + j + 1] * scores[j + 1]
      c += grouped[row + j + 2] * scores[j + 2]
      d += grouped[row + j + 3] * scores[j + 3]
    }
    out[i] = a + b + (c + d) + (finish < 0 ? 0 : grouped[row + finish] * correction)
  }
  return out
}

/**
 * Podejścia do zera po pierwszej lotce od score, gdy każda następna idzie w swój najlepszy cel.
 *
 * Dla punktu celowania ich średnia, dartExpectation, plus 1 to wartość mapy dla wyniku. W najlepszym
 * celu to dokładnie visits[score].
 */
export function firstDart({ visits, index, grouped }: Solution, score: number): DartValues {
  const size = visits.length
  if (!(Number.isInteger(score) && score >= MIN_SCORE && score < size)) throw new Error(`wynik poza strategią: ${score}`)
  const bust = visits[score]
  const after = (remaining: number, from: Float64Array): DartValues => ({
    scores: Float64Array.from(DART_SCORES, (points) => (remaining - points >= MIN_SCORE ? from[remaining - points] : bust)),
    finish: finishColumn(remaining),
    correction: -bust,
  })
  let from = visits
  for (const [i, scores] of reachable(score).entries()) {
    const next = new Float64Array(size)
    for (const remaining of scores) {
      const row = index[stateNumber(size, score, remaining, i + 1)] * WIDTH
      next[remaining] = dartExpectation(grouped.subarray(row, row + WIDTH), after(remaining, from))[0]
    }
    from = next
  }
  return after(score, from)
}

/** Prosta zasada z shared/control/leg.json: środek pola na pierwszą lotkę. */
export function simpleAim(score: number): Point {
  const aims = namedAims()
  if (score > 60) return aims.T20
  if (score > 40) return aims[`S${score - 40}`]
  if (score % 2 === 0) return aims[`D${score / 2}`]
  return aims[`S${score - [32, 16, 8, 4, 2].find((left) => left < score && score - left <= 20)!}`]
}

/** Najmniejszy rozrzut w dowolnym kierunku na siatce celów. */
export const smallestSpread = (shared: Profile, targets: Targets, k = K_DEFAULT, h = H_DEFAULT_MM) =>
  smallestSd(profilesAt(gridAims(PHONE_STEPS_MM[0]), shared, targets, k, h))

/** Czy rozrzut jest za mały na strategię i mapę. */
export const isTooNarrow = (smallest: number) => smallest < MIN_GRID_SD_MM * (1 - 1e-9)

const EVERY: Candidates = () => null

/** Najlepsza strategia, gdy celować wolno tylko w punkty aims: [x0, y0, x1, y1, …]. */
export function solve(aims: Float64Array, shared: Profile, targets: Targets, options: Options = {}): Solution {
  const { k = K_DEFAULT, h = H_DEFAULT_MM, maxScore = MAX_SCORE } = options
  if (!aims.length) throw new Error('brak celów')
  const begin = performance.now()
  const points = sortedAims(aims)
  const all = { points, grouped: groupedProbabilities(points, shared, targets, k, h) }
  const middle = performance.now()
  const table = program(all, maxScore, EVERY)
  const milliseconds = { probabilities: middle - begin, programming: performance.now() - middle }
  return { ...table, points, grouped: all.grouped, milliseconds }
}

interface Refined {
  aims: Aims
  /** Dla każdego celu z poprzedniego kroku: on sam i jego sąsiedzi w nowej liście. */
  around: Int32Array[]
}

/** Użyte cele i ich 8 sąsiadów co step mm na tarczy. */
function refine(aims: Aims, index: Int32Array, step: number, grouped: (points: Float64Array) => Float64Array): Refined {
  const used = [...new Set(index)].filter((row) => row >= 0)
  const rows = new Map(used.map((row) => [pointKey(aims.points[2 * row], aims.points[2 * row + 1]), row]))
  const candidates: number[] = []
  const neighbours = used.map((row) => {
    const keys: string[] = []
    for (const dx of [0, -step, step]) {
      for (const dy of [0, -step, step]) {
        const [x, y] = [aims.points[2 * row] + dx, aims.points[2 * row + 1] + dy]
        if (Math.hypot(x, y) > R_BOARD_EDGE) continue
        candidates.push(x, y)
        keys.push(pointKey(x, y))
      }
    }
    return keys
  })
  const points = sortedAims(Float64Array.from(candidates))
  const numbers = new Map<string, number>()
  for (let i = 0; i < points.length / 2; i++) numbers.set(pointKey(points[2 * i], points[2 * i + 1]), i)

  // Punkty z poprzedniego kroku mają już prawdopodobieństwa.
  const fresh = [...numbers].filter(([key]) => !rows.has(key))
  const computed = grouped(Float64Array.from(fresh.flatMap(([, i]) => [points[2 * i], points[2 * i + 1]])))
  const all = new Float64Array((points.length / 2) * WIDTH)
  for (const [j, [, i]] of fresh.entries()) all.set(computed.subarray(j * WIDTH, (j + 1) * WIDTH), i * WIDTH)
  for (const [key, row] of rows) {
    all.set(aims.grouped.subarray(row * WIDTH, (row + 1) * WIDTH), numbers.get(key)! * WIDTH)
  }

  const around: Int32Array[] = []
  for (const [i, row] of used.entries()) {
    // Rosnąco, bo przy remisie wygrywa cel bliższy środkowi, a tak są ułożone.
    around[row] = Int32Array.from(neighbours[i], (key) => numbers.get(key)!).sort()
  }
  return { aims: { points, grouped: all }, around }
}

/**
 * Najlepsza strategia z celami na całej tarczy, na siatce coraz gęstszej wokół użytych punktów.
 *
 * Przy zagęszczaniu stan sprawdza tylko swój poprzedni cel i jego 8 sąsiadów. Przy małym rozrzucie
 * to za mało, ale wtedy użytych punktów jest niewiele i każdy stan może sprawdzić wszystkie.
 */
export function bestStrategy(shared: Profile, targets: Targets, options: GridOptions = {}): Solution {
  const { k = K_DEFAULT, h = H_DEFAULT_MM, maxScore = MAX_SCORE, steps = PHONE_STEPS_MM, fewAims = FEW_AIMS } = options
  let last = performance.now()
  const milliseconds = { probabilities: 0, programming: 0 }
  const lap = (part: keyof typeof milliseconds) => {
    const now = performance.now()
    milliseconds[part] += now - last
    last = now
  }
  const grouped = (points: Float64Array) => groupedProbabilities(points, shared, targets, k, h)

  const points = sortedAims(gridAims(steps[0]))
  if (isTooNarrow(smallestSd(profilesAt(points, shared, targets, k, h)))) {
    throw new Error('strategię na siatce liczymy od rozrzutu 0,63 mm w każdym kierunku')
  }
  let aims: Aims = { points, grouped: grouped(points) }
  lap('probabilities')
  let table = program(aims, maxScore, EVERY)
  lap('programming')
  for (const step of steps.slice(1)) {
    const previous = table.index
    const refined = refine(aims, previous, step, grouped)
    aims = refined.aims
    lap('probabilities')
    const few = aims.points.length / 2 <= fewAims
    table = program(aims, maxScore, few ? EVERY : (state) => refined.around[previous[state]], table.visits)
    lap('programming')
  }
  return { ...table, points: aims.points, grouped: aims.grouped, milliseconds }
}
