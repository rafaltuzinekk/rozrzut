// Ostatnio wybrany rywal i poziom. Zostają na telefonie, a bez dostępu do pamięci zaczynamy od Ducha.

import { MAX_SD, MIN_SD } from '../start/startData'
import type { Rival } from './legs'

/** sd to ostatni poziom z suwaka w mm. Zostaje także wtedy, gdy rywalem jest Duch. */
export interface LastRival {
  kind: Rival['kind']
  sd: number
}

const FIRST: LastRival = { kind: 'ghost', sd: 20 }
const KEY = 'rozrzut-rywal'

export function readLastRival(): LastRival {
  try {
    const [kind, level] = (localStorage.getItem(KEY) ?? '').split(' ')
    const sd = Number(level)
    if ((kind !== 'ghost' && kind !== 'level') || !Number.isInteger(sd) || sd < MIN_SD || sd > MAX_SD) return FIRST
    return { kind, sd }
  } catch {
    return FIRST
  }
}

export function saveLastRival({ kind, sd }: LastRival): void {
  try {
    localStorage.setItem(KEY, `${kind} ${sd}`)
  } catch {
    // Przeglądarka blokuje pamięć. Wybór zostaje do zamknięcia ekranu.
  }
}
