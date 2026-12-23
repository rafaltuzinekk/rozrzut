// Plik z rzutami: sprawdzanie, łączenie i zapis CSV, jak w engine/src/rozrzut/throws.py.
// Reguły opisuje sekcja „Plik z rzutami” w docs/SPEC.md, a zgodność sprawdza shared/csv_cases.json.

import { R_DOUBLE_OUTER, SEGMENTS, segmentAt, TARGETS, targetCenter } from './board'

export interface Throw {
  /** Pozycja w mm. Lotka odbita i pudło poza tarczą nie mają żadnej współrzędnej. */
  x: number | null
  y: number | null
  segment: string
  /** Chwila zapisu w UTC, w wersji publicznej sama data. */
  time: string
}

export interface Series {
  id: string
  target: string
  /** Ostatnia zmiana w UTC. Wersja publiczna jej nie ma. */
  updated: string | null
  throws: Throw[]
}

export interface Issue {
  /** Numer wiersza w pliku. null, gdy błąd dotyczy całego pliku. */
  line: number | null
  message: string
}

/** Plik ma błędy albo nie da się go połączyć. issues zawiera wszystkie, po kolei. */
export class ThrowsError extends Error {
  readonly issues: readonly Issue[]

  constructor(issues: readonly Issue[]) {
    super(issues.map(({ line, message }) => (line === null ? message : `wiersz ${line}: ${message}`)).join('\n'))
    this.name = 'ThrowsError'
    this.issues = issues
  }
}

const BASE_COLUMNS = [
  'session_id',
  'target',
  'target_x_mm',
  'target_y_mm',
  'throw_no',
  'visit',
  'dart',
  'x_mm',
  'y_mm',
  'segment',
  'time_iso',
] as const
const UPDATED_COLUMN = 'session_updated_iso'
const COLUMNS = [...BASE_COLUMNS, UPDATED_COLUMN] as const
type Column = (typeof COLUMNS)[number]

const TARGET_TOLERANCE_MM = 0.01
// Krawędź tarczy 225,5 mm plus 0,1 mm na zaokrąglenie współrzędnych.
const MISS_MAX_R_MM = 225.6
// Tyle znaków w jednym polu przyjmuje moduł csv w Pythonie.
const FIELD_LIMIT = 131_072

const NUMBER = /^[+-]?\d+(\.\d+)?$/
const POSITIVE_INT = /^[1-9]\d{0,8}$/
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?Z$/
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** Miejsce w podejściu, od 1. index to numer lotki w serii, od 0. */
export const visitOf = (index: number) => Math.floor(index / 3) + 1
export const dartOf = (index: number) => (index % 3) + 1

// --- pojedyncze pola ---

function parseNumber(text: string): number | null {
  if (!NUMBER.test(text)) return null
  const value = Number(text)
  // + 0 zamienia −0 na 0.
  return Number.isFinite(value) ? value + 0 : null
}

function parseDay(text: string): string | null {
  const match = DAY.exec(text)
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  if (year < 1 || month < 1 || month > 12 || day < 1) return null
  // Rok z tego samego miejsca 400-letniego cyklu, bo Date.UTC zmienia lata poniżej 100.
  const daysInMonth = new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate()
  return day <= daysInMonth ? text : null
}

/** Chwila w jednej postaci: 3 cyfry ułamka, a 6 tylko wtedy, gdy są potrzebne. */
function parseTimestamp(text: string): string | null {
  const match = TIMESTAMP.exec(text)
  if (!match || parseDay(match[1]) === null) return null
  const fraction = (match[2] ?? '').padEnd(6, '0')
  return `${text.slice(0, 19)}.${fraction.endsWith('000') ? fraction.slice(0, 3) : fraction}Z`
}

/** Klucz, według którego chwile ustawiają się po kolei jako teksty. */
const timeKey = (time: string) => time.replace('Z', '').padEnd(26, '0')

const shown = (text: string) => `„${text.length > 40 ? `${text.slice(0, 40)}…` : text}”`
const decimal = (value: number) => String(Number(value.toFixed(3))).replace('.', ',')
const rounded = (value: number) => Math.round(value * 1e9) / 1e9

// --- CSV ---

interface CsvRecord {
  /** Linia, w której zaczyna się rekord. Pole w cudzysłowie może mieć ich kilka. */
  line: number
  cells: string[]
}

/** Rekordy CSV odczytane tak jak w module csv w Pythonie, razem z niedokładnymi cudzysłowami. */
function* readCsv(text: string): Generator<CsvRecord> {
  let line = 1
  let at = 0
  while (at < text.length) {
    const record: CsvRecord = { line, cells: [] }
    let cell = ''
    let state: 'start' | 'plain' | 'quoted' | 'closed' = 'start'
    let ended = false
    const add = (character: string) => {
      if (cell.length >= FIELD_LIMIT) {
        throw new ThrowsError([{ line: record.line, message: `pole ma więcej niż ${FIELD_LIMIT} znaków` }])
      }
      cell += character
    }
    while (at < text.length && !ended) {
      const character = text[at++]
      const newline = character === '\n' || (character === '\r' && text[at] !== '\n')
      if (newline) line += 1
      if (state === 'quoted') {
        if (character === '"') state = 'closed'
        else add(character)
      } else if (character === '"' && state !== 'plain') {
        if (state === 'closed') add(character)
        state = 'quoted'
      } else if (character === ',') {
        record.cells.push(cell)
        cell = ''
        state = 'start'
      } else if (character === '\n' || character === '\r') {
        ended = newline
      } else {
        add(character)
        state = 'plain'
      }
    }
    record.cells.push(cell)
    yield record
  }
}

// --- wiersz ---

interface Row {
  line: number
  raw: Record<Column, string>
  /** Tylko wartości, które dały się odczytać. */
  target?: string
  throwNo?: number
  updated?: string
  time?: string
  position?: [x: number, y: number] | [null, null]
}

type Report = (line: number, message: string) => void

function checkHeader(header: string[], line: number, report: Report): void {
  if (header.length === 1 && header[0].includes(';')) {
    report(line, 'separatorem kolumn ma być przecinek, a nagłówek zawiera średniki')
    return
  }
  const seen = new Set<string>()
  for (const name of header) {
    if (seen.has(name)) report(line, `kolumna ${shown(name)} występuje więcej niż raz`)
    seen.add(name)
  }
  const unknown = header.filter((name) => !(COLUMNS as readonly string[]).includes(name))
  if (unknown.length) report(line, `nieznane kolumny: ${unknown.map(shown).join(', ')}`)
  const missing = BASE_COLUMNS.filter((name) => !seen.has(name))
  if (missing.length) report(line, `brak kolumn: ${missing.join(', ')}`)
}

function checkRow(line: number, raw: Record<Column, string>, isExport: boolean, report: Report): Row {
  const row: Row = { line, raw }
  if (!raw.session_id) report(line, 'pusty session_id')

  const [throwNo, visit, dart] = (['throw_no', 'visit', 'dart'] as const).map((name) => {
    if (POSITIVE_INT.test(raw[name])) return Number(raw[name])
    report(line, `${name} ma być dodatnią liczbą całkowitą, a jest ${shown(raw[name])}`)
    return undefined
  })
  row.throwNo = throwNo

  const [targetX, targetY] = (['target_x_mm', 'target_y_mm'] as const).map((name) => {
    const value = parseNumber(raw[name])
    if (value === null) report(line, `${name} ma być liczbą, a jest ${shown(raw[name])}`)
    return value
  })
  if (!TARGETS.includes(raw.target)) {
    report(line, `nieznany cel ${shown(raw.target)}`)
  } else {
    row.target = raw.target
    const [x, y] = targetCenter(raw.target)
    const known = targetX !== null && targetY !== null
    if (known && Math.hypot(targetX - x, targetY - y) > TARGET_TOLERANCE_MM + 1e-9) {
      report(line, `środek celu ${raw.target} ma być w (${decimal(x)}; ${decimal(y)}), a jest w innym miejscu`)
    }
  }

  if (throwNo !== undefined && visit !== undefined && dart !== undefined) {
    for (const [name, value, expected] of [
      ['visit', visit, visitOf(throwNo - 1)],
      ['dart', dart, dartOf(throwNo - 1)],
    ] as const) {
      if (value !== expected) {
        report(line, `${name} ${value} nie pasuje do throw_no ${throwNo}, powinno być ${expected}`)
      }
    }
  }

  checkPosition(row, report)

  const time = isExport ? parseTimestamp(raw.time_iso) : parseDay(raw.time_iso)
  if (time !== null) row.time = time
  else if (isExport) report(line, `time_iso ma mieć postać RRRR-MM-DDTGG:MM:SS.sssZ, a jest ${shown(raw.time_iso)}`)
  else {
    report(line, `time_iso w pliku bez ${UPDATED_COLUMN} ma być datą RRRR-MM-DD, a jest ${shown(raw.time_iso)}`)
  }
  if (isExport) {
    const updated = parseTimestamp(raw[UPDATED_COLUMN])
    if (updated !== null) row.updated = updated
    else {
      report(line, `${UPDATED_COLUMN} ma mieć postać RRRR-MM-DDTGG:MM:SS.sssZ, a jest ${shown(raw[UPDATED_COLUMN])}`)
    }
  }
  return row
}

function checkPosition(row: Row, report: Report): void {
  const { line, raw } = row
  const { segment } = raw
  const known = segment === 'X' || SEGMENTS.includes(segment)
  if (!known) report(line, `nieznane pole ${shown(segment)}`)

  if ((raw.x_mm === '') !== (raw.y_mm === '')) {
    report(line, 'podana jest tylko jedna współrzędna, a mają być obie albo żadna')
    return
  }
  if (raw.x_mm === '') {
    row.position = [null, null]
    if (known && segment !== '0' && segment !== 'X') {
      report(line, `pole ${segment} nie ma pozycji, a bez niej można zapisać tylko 0 i X`)
    }
    return
  }
  const [x, y] = (['x_mm', 'y_mm'] as const).map((name) => {
    const value = parseNumber(raw[name])
    if (value === null) report(line, `${name} ma być liczbą, a jest ${shown(raw[name])}`)
    return value
  })
  if (x === null || y === null) return
  row.position = [x, y]
  if (!known) return

  const r = rounded(Math.hypot(x, y))
  if (segment === 'X') report(line, 'lotka odbita (X) nie może mieć pozycji')
  else if (segment === '0') {
    if (r <= R_DOUBLE_OUTER) report(line, `pudło (0) leży w polu punktowanym, ${decimal(r)} mm od środka`)
    else if (r > MISS_MAX_R_MM) report(line, `pudło (0) z pozycją leży poza tarczą, ${decimal(r)} mm od środka`)
  } else {
    const expected = segmentAt(x, y)
    if (expected !== segment) report(line, `pole ${segment} nie zgadza się ze współrzędnymi, które dają ${expected}`)
  }
}

// --- seria ---

function checkSeries(rows: Row[], checkGaps: boolean, report: Report): void {
  // Wiersz ze złym celem albo złą datą ma już własny błąd. Wzorem jest pierwszy poprawny wiersz.
  for (const [name, label] of [['target', 'cel'], ['updated', UPDATED_COLUMN]] as const) {
    const [first, ...others] = rows.filter((row) => row[name] !== undefined)
    for (const row of others) {
      if (row[name] === first[name]) continue
      report(row.line, `${label} ${row[name]} jest inny niż ${first[name]} w wierszu ${first.line} tej samej serii`)
    }
  }

  const lines = new Map<number, number>()
  if (rows.some((row) => row.throwNo === undefined)) return
  for (const { throwNo, line } of rows) {
    const first = lines.get(throwNo!)
    if (first === undefined) lines.set(throwNo!, line)
    else report(line, `throw_no ${throwNo} powtarza się, pierwszy raz jest w wierszu ${first}`)
  }
  if (!checkGaps) return
  const numbers = [...lines.keys()].sort((a, b) => a - b)
  const gap = numbers.findIndex((number, i) => number !== i + 1)
  if (gap >= 0) {
    report(lines.get(numbers[gap])!, `throw_no ma być kolejny od 1, a zamiast ${gap + 1} jest ${numbers[gap]}`)
  }
}

function buildSeries(rows: Row[]): Series {
  const ordered = [...rows].sort((a, b) => a.throwNo! - b.throwNo!)
  return {
    id: rows[0].raw.session_id,
    target: rows[0].target!,
    updated: rows[0].updated ?? null,
    throws: ordered.map(({ raw, position, time }) => ({
      x: position![0],
      y: position![1],
      segment: raw.segment,
      time: time!,
    })),
  }
}

/** Kolejność serii: początek, a przy remisie nazwa. Pusta seria jest na końcu. */
export function compareSeries(a: Series, b: Series): number {
  const [keyA, keyB] = [a, b].map(({ throws }) => (throws.length ? timeKey(throws[0].time) : '~'))
  if (keyA !== keyB) return keyA < keyB ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

// --- API ---

/** Wczytuje i sprawdza cały plik. Przy błędach rzuca ThrowsError ze wszystkimi naraz. */
export function parseThrows(text: string): Series[] {
  const issues: Issue[] = []
  const report: Report = (line, message) => issues.push({ line, message })
  let header: Column[] | null = null
  let isExport = false
  // Czy każdy wiersz dał się przypisać do serii. Jeśli nie, luka w throw_no może wynikać z tego
  // wiersza, więc jej nie zgłaszamy.
  let complete = true
  const groups = new Map<string, Row[]>()
  try {
    for (const { line, cells } of readCsv(text.replace(/^\uFEFF/, ''))) {
      if (cells.length === 1 && cells[0] === '') continue
      if (header === null) {
        checkHeader(cells, line, report)
        if (issues.length) throw new ThrowsError(issues)
        header = cells as Column[]
        isExport = header.includes(UPDATED_COLUMN)
        continue
      }
      if (cells.length !== header.length) {
        report(line, `liczba pól to ${cells.length}, a w nagłówku ${header.length}`)
        complete = false
        continue
      }
      const raw = Object.fromEntries(header.map((name, i) => [name, cells[i]])) as Record<Column, string>
      const row = checkRow(line, raw, isExport, report)
      if (!raw.session_id) {
        complete = false
        continue
      }
      const group = groups.get(raw.session_id)
      if (group) group.push(row)
      else groups.set(raw.session_id, [row])
    }
  } catch (error) {
    if (!(error instanceof ThrowsError) || header === null) throw error
    throw new ThrowsError([...issues, ...error.issues])
  }
  if (header === null) throw new ThrowsError([{ line: null, message: 'plik jest pusty, brakuje nagłówka' }])

  for (const rows of groups.values()) checkSeries(rows, complete, report)
  if (issues.length) throw new ThrowsError(issues.sort((a, b) => a.line! - b.line!))
  return [...groups.values()].map(buildSeries).sort(compareSeries)
}

/** Treść pliku w UTF-8, z BOM albo bez. */
export function decodeThrows(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new ThrowsError([{ line: null, message: 'plik nie jest zapisany w UTF-8' }])
  }
}

function sameContent(a: Series, b: Series): boolean {
  return (
    a.target === b.target &&
    a.throws.length === b.throws.length &&
    a.throws.every((one, i) => sameThrow(one, b.throws[i]))
  )
}

export const sameThrow = (a: Throw, b: Throw) =>
  a.x === b.x && a.y === b.y && a.segment === b.segment && a.time === b.time

/**
 * Łączy serie z kilku plików. Wynik nie zależy od kolejności plików.
 *
 * Dla każdej serii wygrywa wersja z najpóźniejszą zmianą. Ta sama chwila przy różnej treści to błąd.
 * Wersji publicznej nie łączymy z niczym, bo te same rzuty mają w niej inne nazwy serii.
 */
export function mergeSeries(files: readonly (readonly Series[])[]): Series[] {
  const publicFiles = files.filter((file) => file.some(({ updated }) => updated === null)).length
  const exports = files.filter((file) => file.some(({ updated }) => updated !== null)).length
  if (publicFiles && exports) {
    const message = 'wersji publicznej nie można łączyć z eksportem, bo te same rzuty policzyłyby się dwa razy'
    throw new ThrowsError([{ line: null, message }])
  }
  if (publicFiles > 1) throw new ThrowsError([{ line: null, message: 'wersja publiczna to jeden plik, a jest ich kilka' }])

  const versions = new Map<string, Series[]>()
  for (const series of files.flat()) versions.set(series.id, [...(versions.get(series.id) ?? []), series])
  const issues: Issue[] = []
  const merged: Series[] = []
  for (const [id, candidates] of versions) {
    const latest = candidates.map(({ updated }) => timeKey(updated ?? '')).reduce((a, b) => (a > b ? a : b))
    const [first, ...others] = candidates.filter(({ updated }) => timeKey(updated ?? '') === latest)
    if (others.some((other) => !sameContent(first, other))) {
      const message = `seria ${shown(id)} ma dwie różne wersje z tej samej chwili (${first.updated})`
      issues.push({ line: null, message })
    } else merged.push(first)
  }
  if (issues.length) throw new ThrowsError(issues)
  return merged.sort(compareSeries)
}

/** Liczba bez wykładnika, bo wykładnika plik nie dopuszcza: 1e-7 to 0.0000001. */
function plainNumber(value: number | null): string {
  if (value === null) return ''
  const [digits, exponent] = String(value).split('e')
  if (exponent === undefined) return digits
  return `${value < 0 ? '-' : ''}0.${'0'.repeat(-Number(exponent) - 1)}${digits.replace(/[-.]/g, '')}`
}

const quoted = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)

/** Eksport CSV wszystkich niepustych serii. */
export function formatThrows(series: readonly Series[]): string {
  const lines = [COLUMNS.join(',')]
  for (const { id, target, updated, throws } of [...series].sort(compareSeries)) {
    const [x, y] = targetCenter(target).map((value) => value.toFixed(2))
    throws.forEach((one, i) => {
      const position = [plainNumber(one.x), plainNumber(one.y)]
      const numbers = [i + 1, visitOf(i), dartOf(i)]
      lines.push([quoted(id), target, x, y, ...numbers, ...position, one.segment, one.time, updated].join(','))
    })
  }
  return `${lines.join('\n')}\n`
}
