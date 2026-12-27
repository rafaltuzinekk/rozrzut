// Ekran wybiera część adresu po #, więc działa „wstecz”, odświeżenie i link prosto do ekranu.

import { TARGETS } from './engine/board'

export type Route =
  | { screen: 'start' | 'list' | 'rival' }
  /** Profil i mapa: gracza albo autora z przykładu. */
  | { screen: 'profile' | 'aim'; example: boolean }
  /** Wybór celu. forceNew: zawsze nowa seria, nawet gdy dzisiejsza jest niedokończona. */
  | { screen: 'target'; forceNew: boolean }
  /** Seria. draft to cel serii, która nie ma jeszcze żadnej lotki, więc nie ma jej w bazie. */
  | { screen: 'series'; id: string; draft?: string }
  | { screen: 'leg'; id: string }

export const seriesLink = (id: string) => `#seria/${encodeURIComponent(id)}`
export const legLink = (id: string) => `#leg/${encodeURIComponent(id)}`
export const draftLink = (id: string, target: string) => `#seria/nowa/${target}/${encodeURIComponent(id)}`

export function parseRoute(hash: string): Route {
  if (hash === '#przyklad') return { screen: 'profile', example: true }
  if (hash === '#przyklad/gdzie-celowac') return { screen: 'aim', example: true }
  if (hash === '#profil') return { screen: 'profile', example: false }
  if (hash === '#gdzie-celowac') return { screen: 'aim', example: false }
  if (hash === '#serie') return { screen: 'list' }
  if (hash === '#gra') return { screen: 'rival' }
  if (hash === '#cel' || hash === '#nowa-seria') return { screen: 'target', forceNew: hash === '#nowa-seria' }
  try {
    const [first, ...rest] = hash.split('/').map(decodeURIComponent)
    if (first === '#leg' && rest.length === 1 && rest[0]) return { screen: 'leg', id: rest[0] }
    if (first === '#seria' && rest.length === 1 && rest[0]) return { screen: 'series', id: rest[0] }
    if (first === '#seria' && rest.length === 3 && rest[0] === 'nowa' && TARGETS.includes(rest[1]) && rest[2]) {
      return { screen: 'series', id: rest[2], draft: rest[1] }
    }
  } catch {
    // Uszkodzony adres prowadzi na start.
  }
  return { screen: 'start' }
}
