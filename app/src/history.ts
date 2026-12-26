// Historia ekranów: adres, strzałka „Wstecz” i przewinięcie, do którego wraca ekran.

import { useSyncExternalStore } from 'react'

/** Stan wpisu w historii przeglądarki. */
interface Entry {
  /** Ile ekranów tej aplikacji jest w historii przed tym. */
  depth: number
  /** Poprzedni ekran, część adresu po #. */
  from: string | null
  /** Co było wybrane na tym ekranie. */
  choice?: string
}

const entry = (): Entry => (history.state as Entry | null) ?? { depth: 0, from: null }

const listeners = new Set<() => void>()
const scrolls: number[] = []
let depth = entry().depth

function notify(): void {
  for (const listener of listeners) listener()
}

// Pierwszy wpis też dostaje stan. Bez tego powrót na niego wygląda jak nowy ekran i strzałka przestaje działać.
history.replaceState(entry(), '')
history.scrollRestoration = 'manual'
addEventListener('hashchange', (event) => {
  scrolls[depth] = scrollY
  if (history.state === null) {
    // Nowy wpis: link albo ręcznie zmieniony adres.
    history.replaceState({ depth: depth + 1, from: new URL(event.oldURL).hash } satisfies Entry, '')
    scrolls.length = depth + 1
  }
  depth = entry().depth
  notify()
})

export const useHash = () =>
  useSyncExternalStore(
    (changed) => {
      listeners.add(changed)
      return () => listeners.delete(changed)
    },
    () => location.hash,
  )

/** Gdzie był przewinięty ten ekran, gdy gracz z niego wychodził. */
export const savedScroll = () => scrolls[depth] ?? 0

/** Wybór na tym ekranie, do którego gracz wróci razem z ekranem. */
export const savedChoice = () => entry().choice
export const saveChoice = (choice: string) => history.replaceState({ ...entry(), choice } satisfies Entry, '')

/** Adres ekranu, na który prowadzi strzałka, albo null, gdy nie ma go w historii. */
export const previousHash = () => (entry().depth > 0 ? entry().from : null)

/** Otwiera ekran w miejsce obecnego, bez nowego wpisu w historii. */
export function openInstead(link: string): void {
  const { from } = entry()
  // Nie location.replace, bo ono czyści stan wpisu.
  history.replaceState({ depth, from } satisfies Entry, '', link)
  // Wpis zostaje ten sam, ale przewinięcie poprzedniego ekranu nic nie znaczy dla nowego.
  scrolls[depth] = 0
  notify()
}

/** Wraca na poprzedni ekran, a gdy go nie ma, otwiera nadrzędny. */
export function goBack(parent: string): void {
  if (entry().depth > 0) history.back()
  else openInstead(parent)
}
