// Napisy o seriach po polsku.

import { FULL_SERIES } from './series'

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

/** Dwa wiersze obok licznika lotek. */
export function progressWords(count: number): [string, string] {
  if (count < FULL_SERIES) return [`z ${FULL_SERIES} lotek`, `zostało ${FULL_SERIES - count}`]
  return [count === FULL_SERIES ? `z ${FULL_SERIES} lotek` : darts(count).replace(/^\d+ /, ''), 'seria gotowa']
}
