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

type Counts = Omit<ImportPlan, 'changed'>

function kindResult({ added, updated, unchanged }: Counts, many: (count: number) => string, all: string, none: string): string {
  if (!added && !updated) return unchanged ? `Wszystkie ${all} z tego pliku są już zapisane.` : `W tym pliku nie ma ${none}.`
  const parts = [
    added && `dodano ${many(added)}`,
    updated && `zaktualizowano ${many(updated)}`,
    unchanged && `bez zmian: ${unchanged}`,
  ]
  const text = parts.filter(Boolean).join(', ')
  return `${text[0].toUpperCase()}${text.slice(1)}.`
}

/** Wynik wczytania kopii, np. „Dodano 2 serie, bez zmian: 4. Dodano 1 lega.” null, gdy pliku tego rodzaju nie było. */
export function importResult({ series, legs }: { series: Counts | null; legs: Counts | null }): string {
  const sentences = [
    series && kindResult(series, (n) => counted(n, 'serię', 'serie', 'serii'), 'serie', 'żadnej serii'),
    legs && kindResult(legs, (n) => counted(n, 'lega', 'legi', 'legów'), 'legi', 'żadnego lega'),
  ]
  return sentences.filter(Boolean).join(' ')
}

/** Np. „7 serii i 4 legi”. Rodzaju, którego nie ma, nie wymienia. */
const contents = (series: number, legs: number) =>
  [series && counted(series, 'seria', 'serie', 'serii'), legs && counted(legs, 'leg', 'legi', 'legów')].filter(Boolean).join(' i ')

/** Co jest na telefonie i po co kopia. */
export const backupAdvice = (series: number, legs: number) =>
  series || legs
    ? `Tylko na tym telefonie: ${contents(series, legs)}. Zapisz kopię, zanim go zmienisz albo wyczyścisz przeglądarkę.`
    : 'Masz kopię? Wczytaj ją tutaj, oba pliki naraz albo po jednym.'

/** Co weszło do kopii. interrupted: trwa leg, w którym jest już lotka. */
export function backupDone(series: number, legs: number, interrupted: boolean): string {
  const done = `Kopia gotowa, ${series && legs ? 'dwa pliki' : 'jeden plik'}: ${contents(series, legs)}.`
  return interrupted ? `${done} Leg, który trwa, wejdzie do następnej kopii.` : done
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
