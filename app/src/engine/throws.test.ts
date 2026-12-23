import { describe, expect, it } from 'vitest'
import cases from '../../../shared/csv_cases.json'
import { decodeThrows, formatThrows, mergeSeries, parseThrows, type Series, ThrowsError } from './throws'

interface SavedSeries {
  id: string
  target: string
  updated: string | null
  throws: (number | string | null)[][]
}
type FileCase = { name: string; text?: string; base64?: string; series?: SavedSeries[]; error_lines?: (number | null)[] }
type MergeCase = { name: string; files: string[]; series?: SavedSeries[]; errors?: number }

const FILES = cases.files as FileCase[]
const MERGES = cases.merges as MergeCase[]
const accepted = FILES.filter(({ series }) => series)

/** Silnik zapisuje zawsze 6 cyfr ułamka sekundy, a aplikacja 3, gdy tyle wystarczy. */
const time = (text: string | null) => (text?.endsWith('Z') ? `${text.slice(0, -1).padEnd(26, '0')}Z` : text)
const listed = (series: Series[]): SavedSeries[] =>
  series.map(({ id, target, updated, throws }) => ({
    id,
    target,
    updated: time(updated),
    throws: throws.map((one) => [one.x, one.y, one.segment, time(one.time)]),
  }))
// JSON ma −0.0, a dla aplikacji to zwykłe zero.
const expected = (series: SavedSeries[]): SavedSeries[] =>
  series.map((one) => ({ ...one, throws: one.throws.map((cells) => cells.map((v) => (v === 0 ? 0 : v))) }))

const read = ({ text, base64 }: FileCase) =>
  parseThrows(text ?? decodeThrows(Uint8Array.from(atob(base64!), (character) => character.charCodeAt(0))))

function issuesOf(action: () => unknown) {
  try {
    action()
  } catch (error) {
    if (error instanceof ThrowsError) return error.issues
    throw error
  }
  return null
}

describe('plik z rzutami tak jak w silniku', () => {
  it.each(FILES)('$name', (file) => {
    if (file.series) expect(listed(read(file))).toEqual(expected(file.series))
    else expect(issuesOf(() => read(file))?.map(({ line }) => line)).toEqual(file.error_lines)
  })

  it('odrzuca pole dłuższe niż w module csv, a najdłuższe dozwolone przyjmuje', () => {
    const text = accepted[0].text!
    const named = (length: number) => text.replaceAll('b2,', `${'b'.repeat(length)},`)
    expect(parseThrows(named(131_072))).toHaveLength(2)
    expect(issuesOf(() => parseThrows(named(131_073)))).toMatchObject([{ line: 7 }])
  })
})

describe('łączenie tak jak w silniku', () => {
  it.each(MERGES)('$name', ({ files, series, errors }) => {
    for (const order of [files, [...files].reverse()]) {
      const merge = () => mergeSeries(order.map(parseThrows))
      if (series) expect(listed(merge())).toEqual(expected(series))
      else expect(issuesOf(merge)).toHaveLength(errors!)
    }
  })
})

describe('zapis do pliku', () => {
  const exports = accepted.filter(({ series }) => series!.every(({ updated }) => updated !== null))

  it.each(exports)('po zapisie i ponownym odczycie są te same rzuty: $name', (file) => {
    const series = read(file)
    expect(parseThrows(formatThrows(series))).toEqual(series)
  })

  it('ma te same kolumny i zapis co dotychczasowe eksporty', () => {
    const text = accepted[0].text!
    expect(formatThrows(parseThrows(text))).toBe(text)
  })

  it('pusta seria nie trafia do pliku', () => {
    const empty: Series = { id: 'e', target: 'T20', updated: '2026-12-20T10:00:00.000Z', throws: [] }
    const [first] = parseThrows(accepted[0].text!)
    expect(parseThrows(formatThrows([empty, first]))).toEqual([first])
  })
})
