// Napisy o seriach po polsku.

import { FULL_SERIES, type ImportPlan } from './series'

const PLURAL = new Intl.PluralRules('pl-PL')

/** Forma zależna od liczby: 1 lotka, 2 lotki, 5 lotek. */
export function counted(count: number, one: string, few: string, many: string): string {
  const form = PLURAL.select(count)
  return `${count} ${form === 'one' ? one : form === 'few' ? few : many}`
}

export const darts = (count: number) => counted(count, 'lotka', 'lotki', 'lotek')

/** Nazwa celu na ekranie. W pliku środek to BULL. */
export const targetName = (target: string) => (target === 'BULL' ? 'Środek' : target)

/** Data według zegara telefonu, np. „23 grudnia”. Rok tylko wtedy, gdy nie jest bieżący. */
export function dayOf(time: string, now: Date): string {
  const date = new Date(time)
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  return new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', year }).format(date)
}

export function deleteQuestion(count: number, target: string, day: string): string {
  const thrown = counted(count, 'lotkę', 'lotki', 'lotek')
  return `Usunąć ${thrown} w ${target === 'BULL' ? 'środek' : target} z ${day}? Zostaną tylko w zapisanych plikach.`
}

/** Wynik wczytania pliku, np. „Dodano 2 serie, zaktualizowano 1 serię, bez zmian: 4.” */
export function importResult({ added, updated, unchanged }: Omit<ImportPlan, 'changed'>): string {
  if (!added && !updated) return unchanged ? 'Wszystkie serie z tego pliku są już zapisane.' : 'W tym pliku nie ma żadnej serii.'
  const series = (count: number) => counted(count, 'serię', 'serie', 'serii')
  const parts = [
    added && `dodano ${series(added)}`,
    updated && `zaktualizowano ${series(updated)}`,
    unchanged && `bez zmian: ${unchanged}`,
  ]
  const text = parts.filter(Boolean).join(', ')
  return `${text[0].toUpperCase()}${text.slice(1)}.`
}

/** Dwa wiersze obok licznika lotek. */
export function progressWords(count: number): [string, string] {
  if (count < FULL_SERIES) return [`z ${FULL_SERIES} lotek`, `zostało ${FULL_SERIES - count}`]
  return [count === FULL_SERIES ? `z ${FULL_SERIES} lotek` : darts(count).replace(/^\d+ /, ''), 'seria gotowa']
}
