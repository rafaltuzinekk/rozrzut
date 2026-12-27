// Seria na telefonie: dopisywanie, cofanie, wybór serii i łączenie z plikiem. Bez bazy i ekranu.

import { mergeSeries, sameThrow, type Series, type Throw, ThrowsError } from '../engine/throws'

/** Tyle lotek ma pełna seria. Po niej można rzucać dalej. */
export const FULL_SERIES = 99

/** Seria zapisana na telefonie. Zawsze ma chwilę ostatniej zmiany, inaczej niż w wersji publicznej. */
export type StoredSeries = Series & { updated: string }

/**
 * Chwila zmiany serii albo lega, zawsze późniejsza niż poprzednia.
 *
 * Przy łączeniu plików wygrywa późniejsza wersja, więc cofnięty zegar telefonu nie może sprawić, że
 * starsza kopia wygra z nowszą.
 */
export function changedAt(previous: string | undefined, now: Date): string {
  const after = previous === undefined ? 0 : Date.parse(`${previous.slice(0, 23)}Z`) + 1
  return new Date(Math.max(now.getTime(), after)).toISOString()
}

/** Seria z dopisaną lotką. Powtórzony zapis tej samej lotki niczego nie zmienia. */
export function withThrow(series: StoredSeries | { id: string; target: string }, one: Throw): StoredSeries {
  const { throws = [], updated } = series as Partial<StoredSeries>
  const last = throws.at(-1)
  if (updated !== undefined && last && sameThrow(last, one)) return series as StoredSeries
  return { ...series, updated: changedAt(updated, new Date(one.time)), throws: [...throws, one] }
}

/** Seria bez ostatniej lotki albo ta sama seria, gdy ostatnia lotka jest inna niż seen. */
export function withoutLast(series: StoredSeries, seen: Throw, now: Date): StoredSeries {
  const last = series.throws.at(-1)
  if (!last || !sameThrow(last, seen)) return series
  return { ...series, updated: changedAt(series.updated, now), throws: series.throws.slice(0, -1) }
}

const isUnfinished = ({ throws }: Series) => throws.length > 0 && throws.length < FULL_SERIES

const latest = (series: readonly StoredSeries[]): StoredSeries | undefined =>
  series.reduce<StoredSeries | undefined>((best, one) => (best && best.updated >= one.updated ? best : one), undefined)

/** Seria, do której wraca ekran startowy: ostatnio zmieniana, jeśli nie jest pełna. */
export function seriesToResume(all: readonly StoredSeries[]): StoredSeries | undefined {
  const last = latest(all.filter(({ throws }) => throws.length > 0))
  return last && isUnfinished(last) ? last : undefined
}

/** Niedokończona seria w ten cel, w którą rzucano dzisiaj według zegara telefonu. */
export function unfinishedToday(all: readonly StoredSeries[], target: string, now: Date): StoredSeries | undefined {
  const today = (one: StoredSeries) =>
    isUnfinished(one) && new Date(one.throws.at(-1)!.time).toDateString() === now.toDateString()
  return latest(all.filter((one) => one.target === target && today(one)))
}

export interface ImportPlan<T = StoredSeries> {
  /** Serie albo legi do zapisania. */
  changed: T[]
  added: number
  updated: number
  unchanged: number
}

/** Co zmieni wczytanie pliku, według tej samej reguły co łączenie plików. */
export function planImport(stored: readonly StoredSeries[], file: readonly Series[]): ImportPlan {
  if (file.some(({ updated }) => updated === null)) {
    const message =
      'to wersja publiczna, bez chwili ostatniej zmiany i z innymi nazwami serii. Wczytaj plik zapisany z aplikacji.'
    throw new ThrowsError([{ line: null, message }])
  }
  const winners = new Map(mergeSeries([stored, file]).map((series) => [series.id, series]))
  const before = new Map(stored.map((series) => [series.id, series]))
  const plan: ImportPlan = { changed: [], added: 0, updated: 0, unchanged: 0 }
  for (const series of file as StoredSeries[]) {
    if (winners.get(series.id) !== series) {
      plan.unchanged += 1
      continue
    }
    plan.changed.push(series)
    // Seria cofnięta do zera jest niewidoczna, więc dla gracza ta z pliku jest nowa.
    if (before.get(series.id)?.throws.length) plan.updated += 1
    else plan.added += 1
  }
  return plan
}
