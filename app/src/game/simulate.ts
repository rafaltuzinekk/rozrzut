// Lotka wylosowana z profilu: rywala w grze, a w pokazie także gracza.

import type { Point } from '../engine/board'
import type { PlayerInput, PlayerProfile, Players } from '../engine/legEngine'
import { spreadAt } from '../engine/profile'
import type { Series } from '../engine/throws'
import { type Mark, markAt, OFF_BOARD } from '../series/marks'
import type { Rival } from './legs'
import { type DartPlace, dartNormals } from './random'

/** Rywal z suwaka: rozrzut w mm równy w obu osiach, bez przesunięcia. */
export const levelProfile = (sd: number): PlayerProfile => ({
  shared: { shift: [0, 0], cov: [sd * sd, 0, sd * sd] },
  targets: {},
})

/** Gracz z serii i jego rywal. Duch to ten sam obiekt, żeby jego profil nie liczył się drugi raz. */
export function playersOf(series: readonly Series[], rival: Rival): Players {
  const player: PlayerInput = { series }
  return [player, rival.kind === 'ghost' ? player : levelProfile(rival.sd)]
}

/** Trafienie lotki rzuconej w punkt aim. Zaokrąglenie i pole są takie jak przy lotce zaznaczonej palcem. */
export function simulateDart({ shared, targets }: PlayerProfile, aim: Point, place: DartPlace): Mark {
  const {
    shift: [dx, dy],
    cov: [xx, xy, yy],
  } = spreadAt(aim, shared, targets)
  const [a, b] = dartNormals(place)
  const sx = Math.sqrt(xx)
  const along = sx > 0 ? xy / sx : 0
  const x = aim[0] + dx + sx * a
  const y = aim[1] + dy + along * a + Math.sqrt(Math.max(yy - along * along, 0)) * b
  return markAt([x, y]) ?? OFF_BOARD
}
