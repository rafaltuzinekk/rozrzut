// Napisy o seriach po polsku.

import { STAGES } from '../engine/estimate'
import { FULL_SERIES, type ImportPlan } from './series'

const PLURAL = new Intl.PluralRules('pl-PL')

/** Forma zależna od liczby: 1 lotka, 2 lotki, 5 lotek. */
export function counted(count: number, one: string, few: string, many: string): string {
  const form = PLURAL.select(count)
  return `${count} ${form === 'one' ? one : form === 'few' ? few : many}`
}

export const darts = (count: number) => counted(count, 'lotka', 'lotki', 'lotek')

/** Cele, w które rzuca się najczęściej, w kolejności na ekranach. */
export const FAVOURITES = ['BULL', 'T20', 'T19', 'D20', 'D16']

/** Nazwa celu na ekranie. W pliku środek to BULL. */
export const targetName = (target: string) => (target === 'BULL' ? 'Środek' : target)

/**
 * Data według zegara telefonu, np. „23 grudnia”. Rok tylko wtedy, gdy nie jest bieżący. Skrócona to „23.12”.
 *
 * Dane publiczne mają samą datę. Jest już dniem rzutów, więc jej nie przeliczamy na strefę telefonu.
 */
export function dayOf(time: string, now: Date, length: 'full' | 'short' = 'full'): string {
  const date = new Date(time.length === 10 ? `${time}T00:00` : time)
  if (length === 'short') return new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: '2-digit' }).format(date)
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

/** Następny etap profilu albo null, gdy profil jest już dokładny. */
function nextStage(profile: number): string | null {
  if (profile < STAGES.initial) return `od ${STAGES.initial} profil wstępny`
  if (profile < STAGES.basic) return `od ${STAGES.basic} profil podstawowy`
  return profile < STAGES.full ? `do dokładnego: ${STAGES.full - profile}` : null
}

/** Dwa wiersze obok licznika lotek. profile to lotki do profilu ze wszystkich serii. */
export function progressWords(count: number, profile: number): [string, string] {
  const goal = count <= FULL_SERIES ? `z ${FULL_SERIES} lotek` : darts(count).replace(/^\d+ /, '')
  const left = count < FULL_SERIES ? `zostało ${FULL_SERIES - count}` : 'seria gotowa'
  return [goal, nextStage(profile) ?? left]
}
