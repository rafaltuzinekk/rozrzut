// Plik z legami: sprawdzanie i zapis CSV. Reguły opisuje sekcja „Plik z legami” w docs/SPEC.md.
//
// Leg w aplikacji to sama lista lotek, a plik ma też to, co z niej wynika: kto rzucał, wyniki i szansę
// po lotce. Przy zapisie liczymy to z zasad, a przy odczycie sprawdzamy, czy się zgadza.

import { R_BOARD_EDGE, SEGMENTS } from '../engine/board'
import {
  checkPosition,
  parseNumber,
  parseTimestamp,
  plainNumber,
  type Position,
  POSITIVE_INT,
  quoted,
  readTable,
  type Report,
  shown,
  throwIssues,
} from '../engine/csv'
import { MAX_SD, MIN_SD } from '../start/startData'
import { compareLegs, courseOf, type LegDart, type Rival, type StoredLeg } from './legs'
import { followToWin, type Side } from './rules'

const COLUMNS = [
  'leg_id',
  'leg_start_iso',
  'leg_updated_iso',
  'starts',
  'rival',
  'rival_sd_mm',
  'throw_no',
  'thrower',
  'visit',
  'dart',
  'score_before',
  'score_after',
  'aim',
  'aim_x_mm',
  'aim_y_mm',
  'x_mm',
  'y_mm',
  'segment',
  'chance_before',
  'chance_after',
  'finish_before',
  'time_iso',
] as const
type Column = (typeof COLUMNS)[number]
type Raw = Readonly<Record<Column, string>>

/** Wartości, które mają być takie same w każdym wierszu lega. */
const SHARED: Partial<Record<Column, (read: NonNullable<Row['read']>) => unknown>> = {
  leg_start_iso: ({ start }) => start,
  leg_updated_iso: ({ updated }) => updated,
  starts: ({ starts }) => starts,
  rival: ({ rival }) => rival.kind,
  rival_sd_mm: ({ rival }) => (rival.kind === 'level' ? rival.sd : null),
}
const SCORE = /^\d{1,3}$/
const TOO_PRECISE = /\.\d{7,}$/
// Punkt celowania jest zaokrąglony do 0,01 mm, więc może wyjść odrobinę za krawędź.
const MAX_AIM_MM = R_BOARD_EDGE + 0.01

interface Row {
  line: number
  raw: Raw
  throwNo?: number
  /** Reszta tylko wtedy, gdy wszystkie pola wiersza są poprawne. */
  read?: {
    start: string
    updated: string
    starts: Side
    rival: Rival
    /** Wartości, które mają się zgadzać z przebiegiem lega. */
    claimed: { thrower: Side; visit: number; dart: number; score_before: number; score_after: number }
    chanceAfter: number
    dart: LegDart
  }
}

function checkRow(line: number, raw: Raw, report: Report): Row {
  let valid = true
  const wrong: Report = (at, message) => {
    valid = false
    report(at, message)
  }
  const fail = (name: Column, expected: string) => wrong(line, `${name} ma być ${expected}, a jest ${shown(raw[name])}`)
  const moment = (name: Column) => {
    const value = parseTimestamp(raw[name])
    if (value === null) fail(name, 'chwilą w postaci RRRR-MM-DDTGG:MM:SS.sssZ')
    return value!
  }
  const side = (name: Column) => {
    if (raw[name] !== 'player' && raw[name] !== 'rival') fail(name, 'player albo rival')
    return raw[name] as Side
  }
  const whole = (name: Column, pattern: RegExp, expected: string) => {
    if (!pattern.test(raw[name])) fail(name, expected)
    return Number(raw[name])
  }
  const millimetres = (name: Column) => {
    const value = parseNumber(raw[name])
    if (value === null) fail(name, 'liczbą')
    return value!
  }
  const chance = (name: Column) => {
    const value = parseNumber(raw[name])
    if (value === null || value < 0 || value > 1 || TOO_PRECISE.test(raw[name])) {
      fail(name, 'liczbą od 0 do 1, najwyżej z 6 cyframi po przecinku')
    }
    return value!
  }

  if (!raw.leg_id) wrong(line, 'pusty leg_id')
  const [start, updated] = [moment('leg_start_iso'), moment('leg_updated_iso')]
  const starts = side('starts')
  const rival = checkRival(raw, fail)
  const throwNo = whole('throw_no', POSITIVE_INT, 'dodatnią liczbą całkowitą')
  const claimed = {
    thrower: side('thrower'),
    visit: whole('visit', POSITIVE_INT, 'dodatnią liczbą całkowitą'),
    dart: whole('dart', POSITIVE_INT, 'dodatnią liczbą całkowitą'),
    score_before: whole('score_before', SCORE, 'wynikiem od 0 do 501'),
    score_after: whole('score_after', SCORE, 'wynikiem od 0 do 501'),
  }
  // „0” to pudło, więc nikt w nie nie celuje.
  if (raw.aim === '0' || !SEGMENTS.includes(raw.aim)) wrong(line, `nieznany cel ${shown(raw.aim)}`)
  const [aimX, aimY] = [millimetres('aim_x_mm'), millimetres('aim_y_mm')]
  if (Math.hypot(aimX ?? 0, aimY ?? 0) > MAX_AIM_MM) wrong(line, 'punkt celowania leży poza tarczą')
  let position: Position | undefined
  if (raw.segment === 'X') wrong(line, 'lotkę odbitą (X) leg zapisuje jako 0 bez pozycji')
  else position = checkPosition(raw, line, wrong)
  const [before, after, finish] = [chance('chance_before'), chance('chance_after'), chance('finish_before')]
  const time = moment('time_iso')

  const row: Row = { line, raw, throwNo: Number.isInteger(throwNo) && throwNo > 0 ? throwNo : undefined }
  if (valid) {
    const [x, y] = position!
    const aim = { name: raw.aim, x: aimX, y: aimY }
    const dart: LegDart = { x, y, segment: raw.segment, time, aim, chance: before, finish }
    row.read = { start, updated, starts, rival: rival!, claimed, chanceAfter: after, dart }
  }
  return row
}

function checkRival(raw: Raw, fail: (name: Column, expected: string) => void): Rival | undefined {
  if (raw.rival === 'ghost') {
    if (raw.rival_sd_mm !== '') fail('rival_sd_mm', 'puste przy rywalu ghost')
    return { kind: 'ghost' }
  }
  if (raw.rival !== 'level') {
    fail('rival', 'ghost albo level')
    return undefined
  }
  const sd = parseNumber(raw.rival_sd_mm)
  if (sd === null || !Number.isInteger(sd) || sd < MIN_SD || sd > MAX_SD) {
    fail('rival_sd_mm', `liczbą całkowitą od ${MIN_SD} do ${MAX_SD}`)
    return undefined
  }
  return { kind: 'level', sd }
}

/** Leg z wierszy albo null, gdy któryś ma błąd. Niezgodność z zasadami zgłasza tylko pierwszą. */
function checkLeg(rows: Row[], complete: boolean, report: Report): StoredLeg | null {
  const first = rows[0]
  let valid = rows.every(({ read }) => read)
  const wrong: Report = (line, message) => {
    valid = false
    report(line, message)
  }
  // Wzorem jest pierwszy poprawny wiersz, bo zły ma już własny błąd.
  const [model, ...others] = rows.filter(({ read }) => read)
  for (const { line, raw, read } of others) {
    for (const name of Object.keys(SHARED) as Column[]) {
      const value = SHARED[name]!
      if (value(read!) === value(model.read!)) continue
      wrong(line, `${name} ${shown(raw[name])} jest inne niż ${shown(model.raw[name])} w wierszu ${model.line} tego samego lega`)
    }
  }
  if (rows.some(({ throwNo }) => throwNo === undefined)) return null
  const lines = new Map<number, number>()
  for (const { throwNo, line } of rows) {
    const before = lines.get(throwNo!)
    if (before === undefined) lines.set(throwNo!, line)
    else wrong(line, `throw_no ${throwNo} powtarza się, pierwszy raz jest w wierszu ${before}`)
  }
  if (!complete) return null
  const ordered = [...rows].sort((a, b) => a.throwNo! - b.throwNo!)
  if (lines.size === rows.length) {
    const gap = ordered.findIndex(({ throwNo }, i) => throwNo !== i + 1)
    if (gap >= 0) wrong(ordered[gap].line, `throw_no ma być kolejny od 1, a zamiast ${gap + 1} jest ${ordered[gap].throwNo}`)
  }
  if (!valid) return null

  const { start, updated, starts, rival } = first.read!
  const broken = brokenRule(starts, ordered)
  if (broken) {
    report(broken.line, broken.message)
    return null
  }
  return { id: first.raw.leg_id, start, updated, starts, rival, darts: ordered.map(({ read }) => read!.dart) }
}

/** Pierwszy wiersz, który nie zgadza się z zasadami 501. */
function brokenRule(starts: Side, rows: readonly Row[]): { line: number; message: string } | null {
  const { steps, winner } = followToWin(starts, rows.map(({ read }) => read!.dart.segment))
  for (const [i, { line, read }] of rows.entries()) {
    const step = steps.at(i)
    if (!step) return { line, message: 'lotka po wygranej' }
    const { claimed, chanceAfter } = read!
    const expected = { thrower: step.side, visit: step.visit, dart: step.dart, score_before: step.before, score_after: step.after }
    for (const name of Object.keys(expected) as (keyof typeof expected)[]) {
      if (claimed[name] === expected[name]) continue
      return { line, message: `${name} ma być ${expected[name]} według zasad i poprzednich lotek, a jest ${claimed[name]}` }
    }
    const isLast = i === rows.length - 1
    if (isLast && !winner) return { line, message: 'leg nie ma zwycięzcy, a plik zawiera tylko zakończone' }
    if (i === steps.length - 1) {
      const result = winner === 'player' ? 1 : 0
      if (chanceAfter !== result) return { line, message: `chance_after po ostatniej lotce ma być ${result}, a jest ${chanceAfter}` }
    } else if (chanceAfter !== rows[i + 1].read!.dart.chance) {
      return { line, message: 'chance_after jest inne niż chance_before następnej lotki' }
    }
  }
  return null
}

/** Wczytuje i sprawdza cały plik. Przy błędach rzuca ThrowsError ze wszystkimi naraz. */
export function parseLegs(text: string): StoredLeg[] {
  const groups = new Map<string, Row[]>()
  const { issues, report, complete } = readTable(text, COLUMNS, [], (line, raw, add) => {
    const row = checkRow(line, raw, add)
    if (!raw.leg_id) return false
    const group = groups.get(raw.leg_id)
    if (group) group.push(row)
    else groups.set(raw.leg_id, [row])
    return true
  })
  const legs = [...groups.values()].map((rows) => checkLeg(rows, complete, report))
  throwIssues(issues)
  // Bez błędów każdy leg się wczytał.
  return (legs as StoredLeg[]).sort(compareLegs)
}

/** Eksport CSV wszystkich zakończonych legów. */
export function formatLegs(legs: readonly StoredLeg[]): string {
  const lines = [COLUMNS.join(',')]
  for (const leg of legs.filter(({ open }) => !open).sort(compareLegs)) {
    const { steps, winner } = courseOf(leg)
    const { id, start, updated, starts, rival, darts } = leg
    const shared = [quoted(id), start, updated, starts, rival.kind, rival.kind === 'level' ? rival.sd : '']
    for (const [i, { side, visit, dart, before, after }] of steps.entries()) {
      const { aim, x, y, segment, chance, finish, time } = darts[i]
      const chanceAfter = darts.at(i + 1)?.chance ?? (winner === 'player' ? 1 : 0)
      const points = [aim.x, aim.y, x, y].map(plainNumber)
      const chances = [chance, chanceAfter, finish].map((value) => value.toFixed(6))
      lines.push([...shared, i + 1, side, visit, dart, before, after, aim.name, ...points, segment, ...chances, time].join(','))
    }
  }
  return `${lines.join('\n')}\n`
}
