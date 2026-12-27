// Wspólne części plików CSV z rzutami i z legami: odczyt, liczby, daty, pozycja lotki i łączenie wersji.
// Reguły opisuje sekcja „Plik z rzutami” w docs/SPEC.md.

import { R_DOUBLE_OUTER, SEGMENTS, segmentAt } from './board'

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

// Krawędź tarczy 225,5 mm plus 0,1 mm na zaokrąglenie współrzędnych.
const MISS_MAX_R_MM = 225.6
// Tyle znaków w jednym polu przyjmuje moduł csv w Pythonie.
const FIELD_LIMIT = 131_072

const NUMBER = /^[+-]?\d+(\.\d+)?$/
export const POSITIVE_INT = /^[1-9]\d{0,8}$/
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?Z$/
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

// --- pojedyncze pola ---

export function parseNumber(text: string): number | null {
  if (!NUMBER.test(text)) return null
  const value = Number(text)
  // + 0 zamienia −0 na 0.
  return Number.isFinite(value) ? value + 0 : null
}

export function parseDay(text: string): string | null {
  const match = DAY.exec(text)
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  if (year < 1 || month < 1 || month > 12 || day < 1) return null
  // Rok z tego samego miejsca 400-letniego cyklu, bo Date.UTC zmienia lata poniżej 100.
  const daysInMonth = new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate()
  return day <= daysInMonth ? text : null
}

/** Chwila w jednej postaci: 3 cyfry ułamka, a 6 tylko wtedy, gdy są potrzebne. */
export function parseTimestamp(text: string): string | null {
  const match = TIMESTAMP.exec(text)
  if (!match || parseDay(match[1]) === null) return null
  const fraction = (match[2] ?? '').padEnd(6, '0')
  return `${text.slice(0, 19)}.${fraction.endsWith('000') ? fraction.slice(0, 3) : fraction}Z`
}

/** Klucz, według którego chwile ustawiają się po kolei jako teksty. */
export const timeKey = (time: string) => time.replace('Z', '').padEnd(26, '0')

export const shown = (text: string) => `„${text.length > 40 ? `${text.slice(0, 40)}…` : text}”`
export const decimal = (value: number) => String(Number(value.toFixed(3))).replace('.', ',')
export const rounded = (value: number) => Math.round(value * 1e9) / 1e9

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

// --- tabela ---

export type Report = (line: number, message: string) => void

function checkHeader(
  header: string[],
  required: readonly string[],
  optional: readonly string[],
  line: number,
  report: Report,
): void {
  if (header.length === 1 && header[0].includes(';')) {
    report(line, 'separatorem kolumn ma być przecinek, a nagłówek zawiera średniki')
    return
  }
  const seen = new Set<string>()
  for (const name of header) {
    if (seen.has(name)) report(line, `kolumna ${shown(name)} występuje więcej niż raz`)
    seen.add(name)
  }
  const unknown = header.filter((name) => !required.includes(name) && !optional.includes(name))
  if (unknown.length) report(line, `nieznane kolumny: ${unknown.map(shown).join(', ')}`)
  const missing = required.filter((name) => !seen.has(name))
  if (missing.length) report(line, `brak kolumn: ${missing.join(', ')}`)
}

/**
 * Czyta plik wiersz po wierszu. check sprawdza wiersz i mówi, czy da się go przypisać do serii albo lega.
 *
 * Zły nagłówek kończy czytanie, a błędy w wierszach zbierają się w issues. complete znaczy, że wszystkie
 * wiersze są przypisane. Jeśli nie są, luka w numerach lotek może wynikać z tych, których brakuje.
 */
export function readTable<Column extends string>(
  text: string,
  required: readonly Column[],
  optional: readonly Column[],
  check: (line: number, raw: Record<Column, string>, report: Report) => boolean,
): { issues: Issue[]; report: Report; complete: boolean } {
  const issues: Issue[] = []
  const report: Report = (line, message) => issues.push({ line, message })
  let header: string[] | null = null
  let complete = true
  try {
    for (const { line, cells } of readCsv(text.replace(/^\uFEFF/, ''))) {
      if (cells.length === 1 && cells[0] === '') continue
      if (header === null) {
        checkHeader(cells, required, optional, line, report)
        if (issues.length) throw new ThrowsError(issues)
        header = cells
      } else if (cells.length !== header.length) {
        report(line, `liczba pól to ${cells.length}, a w nagłówku ${header.length}`)
        complete = false
      } else {
        const raw = Object.fromEntries(header.map((name, i) => [name, cells[i]])) as Record<Column, string>
        if (!check(line, raw, report)) complete = false
      }
    }
  } catch (error) {
    if (!(error instanceof ThrowsError) || header === null) throw error
    throw new ThrowsError([...issues, ...error.issues])
  }
  if (header === null) throw new ThrowsError([{ line: null, message: 'plik jest pusty, brakuje nagłówka' }])
  return { issues, report, complete }
}

/** Zgłasza zebrane błędy, po kolei. */
export function throwIssues(issues: Issue[]): void {
  if (issues.length) throw new ThrowsError(issues.sort((a, b) => a.line! - b.line!))
}

export type Position = [x: number, y: number] | [null, null]

/** Pozycja i pole jednej lotki. undefined, gdy pozycji nie da się odczytać. */
export function checkPosition(
  raw: Readonly<Record<'x_mm' | 'y_mm' | 'segment', string>>,
  line: number,
  report: Report,
): Position | undefined {
  const { segment } = raw
  const known = segment === 'X' || SEGMENTS.includes(segment)
  if (!known) report(line, `nieznane pole ${shown(segment)}`)

  if ((raw.x_mm === '') !== (raw.y_mm === '')) {
    report(line, 'podana jest tylko jedna współrzędna, a mają być obie albo żadna')
    return undefined
  }
  if (raw.x_mm === '') {
    if (known && segment !== '0' && segment !== 'X') {
      report(line, `pole ${segment} nie ma pozycji, a bez niej można zapisać tylko 0 i X`)
    }
    return [null, null]
  }
  const [x, y] = (['x_mm', 'y_mm'] as const).map((name) => {
    const value = parseNumber(raw[name])
    if (value === null) report(line, `${name} ma być liczbą, a jest ${shown(raw[name])}`)
    return value
  })
  if (x === null || y === null) return undefined
  if (!known) return [x, y]

  const r = rounded(Math.hypot(x, y))
  if (segment === 'X') report(line, 'lotka odbita (X) nie może mieć pozycji')
  else if (segment === '0') {
    if (r <= R_DOUBLE_OUTER) report(line, `pudło (0) leży w polu punktowanym, ${decimal(r)} mm od środka`)
    else if (r > MISS_MAX_R_MM) report(line, `pudło (0) z pozycją leży poza tarczą, ${decimal(r)} mm od środka`)
  } else {
    const expected = segmentAt(x, y)
    if (expected !== segment) report(line, `pole ${segment} nie zgadza się ze współrzędnymi, które dają ${expected}`)
  }
  return [x, y]
}

// --- łączenie i zapis ---

/**
 * Najnowsza wersja każdej serii albo lega z kilku plików, bez względu na ich kolejność.
 *
 * Ta sama chwila zmiany przy różnej treści to błąd. label to nazwa w komunikacie.
 */
export function latestVersions<T extends { id: string; updated: string | null }>(
  all: readonly T[],
  sameContent: (a: T, b: T) => boolean,
  label: string,
): T[] {
  const versions = new Map<string, T[]>()
  for (const one of all) versions.set(one.id, [...(versions.get(one.id) ?? []), one])
  const issues: Issue[] = []
  const latest: T[] = []
  for (const [id, candidates] of versions) {
    const last = candidates.map(({ updated }) => timeKey(updated ?? '')).reduce((a, b) => (a > b ? a : b))
    const [first, ...others] = candidates.filter(({ updated }) => timeKey(updated ?? '') === last)
    if (others.some((other) => !sameContent(first, other))) {
      const message = `${label} ${shown(id)} ma dwie różne wersje z tej samej chwili (${first.updated})`
      issues.push({ line: null, message })
    } else latest.push(first)
  }
  if (issues.length) throw new ThrowsError(issues)
  return latest
}

/** Treść pliku w UTF-8, z BOM albo bez. */
export function decodeThrows(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new ThrowsError([{ line: null, message: 'plik nie jest zapisany w UTF-8' }])
  }
}

/** Liczba bez wykładnika, bo wykładnika plik nie dopuszcza: 1e-7 to 0.0000001. */
export function plainNumber(value: number | null): string {
  if (value === null) return ''
  const [digits, exponent] = String(value).split('e')
  if (exponent === undefined) return digits
  return `${value < 0 ? '-' : ''}0.${'0'.repeat(-Number(exponent) - 1)}${digits.replace(/[-.]/g, '')}`
}

export const quoted = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)
