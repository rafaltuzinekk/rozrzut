// Plik z rzutami: sprawdzanie, łączenie i zapis CSV, jak w engine/src/rozrzut/throws.py.
// Reguły opisuje sekcja „Plik z rzutami” w docs/SPEC.md, a zgodność sprawdza shared/csv_cases.json.

import { TARGETS, targetCenter } from './board'
import {
  checkPosition,
  decimal,
  latestVersions,
  parseDay,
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
  ThrowsError,
  timeKey,
} from './csv'

export { decodeThrows, type Issue, ThrowsError } from './csv'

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

/** Miejsce w podejściu, od 1. index to numer lotki w serii, od 0. */
export const visitOf = (index: number) => Math.floor(index / 3) + 1
export const dartOf = (index: number) => (index % 3) + 1

// --- wiersz ---

interface Row {
  line: number
  raw: Record<Column, string>
  /** Tylko wartości, które dały się odczytać. */
  target?: string
  throwNo?: number
  updated?: string
  time?: string
  position?: Position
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

  row.position = checkPosition(raw, line, report)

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
  let isExport = false
  const groups = new Map<string, Row[]>()
  const { issues, report, complete } = readTable(text, BASE_COLUMNS, [UPDATED_COLUMN], (line, raw, add) => {
    isExport = UPDATED_COLUMN in raw
    const row = checkRow(line, raw, isExport, add)
    const id = raw.session_id
    if (!id) return false
    const group = groups.get(id)
    if (group) group.push(row)
    else groups.set(id, [row])
    return true
  })
  // Gdy któregoś wiersza nie dało się przypisać do serii, luki w throw_no nie zgłaszamy.
  for (const rows of groups.values()) checkSeries(rows, complete, report)
  throwIssues(issues)
  return [...groups.values()].map(buildSeries).sort(compareSeries)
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

  return latestVersions(files.flat(), sameContent, 'seria').sort(compareSeries)
}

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
