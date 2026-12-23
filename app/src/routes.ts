// Ekran wybiera część adresu po #, więc działa „wstecz”, odświeżenie i link prosto do ekranu.

import { useSyncExternalStore } from 'react'
import { TARGETS } from './engine/board'

export type Route =
  | { screen: 'start' | 'example' | 'list' }
  /** Wybór celu. forceNew: zawsze nowa seria, nawet gdy dzisiejsza jest niedokończona. */
  | { screen: 'target'; forceNew: boolean }
  /** Seria. draft to cel serii, która nie ma jeszcze żadnej lotki, więc nie ma jej w bazie. */
  | { screen: 'series'; id: string; draft?: string }

export const seriesLink = (id: string) => `#seria/${encodeURIComponent(id)}`
export const draftLink = (id: string, target: string) => `#seria/nowa/${target}/${encodeURIComponent(id)}`

export function parseRoute(hash: string): Route {
  if (hash === '#przyklad') return { screen: 'example' }
  if (hash === '#serie') return { screen: 'list' }
  if (hash === '#cel' || hash === '#nowa-seria') return { screen: 'target', forceNew: hash === '#nowa-seria' }
  try {
    const [first, ...rest] = hash.split('/').map(decodeURIComponent)
    if (first === '#seria' && rest.length === 1 && rest[0]) return { screen: 'series', id: rest[0] }
    if (first === '#seria' && rest.length === 3 && rest[0] === 'nowa' && TARGETS.includes(rest[1]) && rest[2]) {
      return { screen: 'series', id: rest[2], draft: rest[1] }
    }
  } catch {
    // Uszkodzony adres prowadzi na start.
  }
  return { screen: 'start' }
}

function subscribe(changed: () => void): () => void {
  addEventListener('hashchange', changed)
  return () => removeEventListener('hashchange', changed)
}

export const useHash = () => useSyncExternalStore(subscribe, () => location.hash)
