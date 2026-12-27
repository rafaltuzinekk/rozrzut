import { useEffect } from 'react'
import { openInstead } from '../history'
import { legLink } from '../routes'
import { closeProblem, reportFailure } from '../series/saving'
import type { Side } from './rules'
import type { Session } from './session'

/**
 * Start lega z ekranu wyboru albo z końca poprzedniego: nowy leg otwiera się w miejsce tego ekranu.
 * failed to początek komunikatu, gdy się nie uda. replaces to niedokończony leg do usunięcia.
 */
export function useLegStart({ lineup, game }: Session, failed: string): (starts: Side, replaces: string | null) => Promise<void> {
  // Gra trwa dalej na następnym ekranie, więc czekający start sam by się nie odwołał.
  useEffect(() => lineup.cancel, [lineup])
  return async (starts, replaces) => {
    closeProblem()
    try {
      if (await lineup.start(starts, replaces)) openInstead(legLink(game.state().leg!.id))
    } catch (error) {
      reportFailure(error, failed)
    }
  }
}
