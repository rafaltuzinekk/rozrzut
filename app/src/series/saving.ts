// Trwające i nieudane zapisy lotek. Stan jest poza ekranem serii, bo gracz może z niego wyjść, zanim
// telefon odpowie, a o niezapisanej lotce i tak ma się dowiedzieć.

import { useSyncExternalStore } from 'react'
import { storageProblem } from './Problem'

/** Po tylu milisekundach bez odpowiedzi telefonu mówimy, że zapis jeszcze trwa. */
const SLOW_MS = 2000

interface Saving {
  slow: boolean
  /** Ostatni nieudany zapis, dopóki gracz go nie zamknie albo nie uda się następna próba. */
  problem: string | null
  /** Ponawia ten zapis. null, gdy gracz robi to sam, np. zaznacza lotkę jeszcze raz. */
  retry: (() => void) | null
}

let state: Saving = { slow: false, problem: null, retry: null }
let slowCount = 0
let failures = 0
const listeners = new Set<() => void>()

function publish(change: Partial<Saving>): void {
  state = { ...state, ...change }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const savingState = () => state
export const useSaving = () => useSyncExternalStore(subscribe, savingState)
export const closeProblem = () => publish({ problem: null, retry: null })

/** Pokazuje komunikat o nieudanym zapisie. */
export function reportFailure(cause: unknown, failed: string, retry?: () => void): void {
  failures += 1
  publish({ problem: `${failed} ${storageProblem(cause)}`, retry: retry ?? null })
}

/**
 * Wykonuje zapis i pilnuje komunikatów o nim. Zwraca, czy się udał.
 *
 * Zapis z ponowieniem idzie sam, bez gracza, więc po udanym znika tylko komunikat, który ma ponowienie.
 * Inny, np. o nieudanym cofnięciu, zniknąłby, zanim gracz go przeczyta.
 */
export async function save(action: () => Promise<unknown>, failed: string, retry?: () => void): Promise<boolean> {
  const failuresBefore = failures
  let slow = false
  const timer = setTimeout(() => {
    slow = true
    slowCount += 1
    publish({ slow: true })
  }, SLOW_MS)
  try {
    await action()
    // Błąd zapisu, który trwał w tym samym czasie, dotyczy innej lotki, więc zostaje.
    if (failures === failuresBefore && (!retry || state.retry)) closeProblem()
    return true
  } catch (cause) {
    reportFailure(cause, failed, retry)
    return false
  } finally {
    clearTimeout(timer)
    if (slow) {
      slowCount -= 1
      publish({ slow: slowCount > 0 })
    }
  }
}
