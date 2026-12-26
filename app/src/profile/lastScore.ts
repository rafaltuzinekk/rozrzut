// Ostatnio wybrany wynik na mapie gracza. Zostaje na telefonie, a bez dostępu do pamięci zaczynamy od 501.

import { parseScore } from './words'

export const START_SCORE = 501
const KEY = 'rozrzut-wynik'

export function readLastScore(): number {
  try {
    return parseScore(localStorage.getItem(KEY) ?? '') ?? START_SCORE
  } catch {
    return START_SCORE
  }
}

export function saveLastScore(score: number): void {
  try {
    localStorage.setItem(KEY, String(score))
  } catch {
    // Przeglądarka blokuje pamięć. Wynik zostaje do zamknięcia ekranu.
  }
}
