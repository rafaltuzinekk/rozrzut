// Czy z rzutów gracza da się zagrać lega, a jeśli nie, to czego brakuje. Te same warunki ma mapa.

import { playerProfile, profileDarts, STAGES } from '../engine/estimate'
import { isTooNarrow, smallestSpread } from '../engine/strategy'
import type { Series } from '../engine/throws'

export type Unready =
  /** Ile lotek brakuje do profilu. */
  | { status: 'few'; missing: number }
  | { status: 'noSpread' }
  /** Lotki leżą za blisko siebie. smallest to najmniejszy rozrzut w mm. */
  | { status: 'narrow'; smallest: number }

/** sd to celność gracza na skali suwaka, w pełnych mm. */
export type Readiness = { status: 'ready'; sd: number } | Unready

export function readiness(series: readonly Series[]): Readiness {
  const missing = STAGES.initial - profileDarts(series)
  if (missing > 0) return { status: 'few', missing }
  const { cautious, targets } = playerProfile(series)
  if (!cautious?.cov) return { status: 'noSpread' }
  const smallest = smallestSpread(cautious, targets)
  if (isTooNarrow(smallest)) return { status: 'narrow', smallest }
  const [xx, , yy] = cautious.cov
  return { status: 'ready', sd: Math.round(Math.sqrt((xx + yy) / 2)) }
}
