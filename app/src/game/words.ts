// Napisy ekranów gry.

import type { AimChoice, LegView } from '../engine/legEngine'
import { STAGES } from '../engine/estimate'
import { missingWords, NO_SPREAD, percent, tooNarrow } from '../profile/words'
import { dayOf } from '../series/words'
import { points } from '../start/words'
import { courseOf, type Rival, type StoredLeg } from './legs'
import type { Unready } from './readiness'
import type { Side } from './rules'
import { currentScores } from './stats'

/** „Duch” to imię, a „rywal” nie. */
const NAMES = {
  ghost: { alone: 'Duch', inside: 'Duch', with: 'Duchem' },
  level: { alone: 'Rywal', inside: 'rywal', with: 'rywalem' },
}

/** Dlaczego nie da się jeszcze grać. thrown to wszystkie lotki gracza. */
export function unreadyWords(reason: Unready, thrown: number): string {
  if (reason.status === 'noSpread') return NO_SPREAD
  if (reason.status === 'narrow') return tooNarrow(reason.smallest, 'szanse')
  if (!thrown) return `Szanse liczymy z twoich rzutów. Potrzeba co najmniej ${STAGES.initial} lotek.`
  return `Do gry brakuje ${missingWords(reason.missing)}.`
}

export const rivalName = ({ kind }: Rival) => NAMES[kind].alone

export const throwsWords = ({ kind }: Rival) => `Rzuca ${NAMES[kind].inside}`

/** Przerwany leg na starcie, np. „Leg z Duchem: ty 113, Duch 36”. */
export function legWords(leg: StoredLeg): string {
  const { player, rival } = currentScores(courseOf(leg))
  const names = NAMES[leg.rival.kind]
  return `Leg z ${names.with}: ty ${player}, ${names.inside} ${rival}`
}

export function replaceQuestion(leg: StoredLeg): string {
  const { player, rival } = currentScores(courseOf(leg))
  return `Przerwany leg z ${NAMES[leg.rival.kind].with}, ${player} do ${rival}, zostanie usunięty.`
}

/** Podpis bilansu z dnia, w którym leg się zaczął. */
export function balanceWords({ start, rival }: StoredLeg, now: Date): string {
  const today = new Date(start).toDateString() === now.toDateString()
  return `${today ? 'Dziś' : dayOf(start, now)} z ${NAMES[rival.kind].with}`
}

/** Szansa gracza i rywala w pełnych procentach. Razem zawsze 100%. */
export function shares(chance: number): [player: string, rival: string] {
  const own = Math.round(100 * chance)
  return [`${own}%`, `${100 - own}%`]
}

interface WayWords {
  value: string
  label: string
  /** Koniec napisu, który przy trzech polach drogi na wąskim ekranie słyszy tylko czytnik. */
  rest?: string
}

const NO_GAIN = 'bez różnicy'

/** Różnica szansy na lega w punktach procentowych. */
export function gainWords(gain: number): string {
  const tenths = Math.round(1000 * Math.abs(gain))
  return tenths ? `${gain < 0 ? '−' : '+'}${points(tenths / 10)} pp` : NO_GAIN
}

export interface AimTile {
  name: string
  note: string
  /** Obecny cel. */
  chosen: boolean
}

const TILES = 6

/**
 * Pola do wyboru: pole programu i następne od największej szansy. Obecny cel spoza szóstki zajmuje ostatnie miejsce.
 * null to puste miejsce, dopóki lista się liczy.
 */
export function aimTiles({ route: [{ name: current }], instead }: LegView, choices: readonly AimChoice[] | null): (AimTile | null)[] {
  const others = (choices ?? []).slice(0, TILES - 1)
  const tiles: (AimTile | null)[] = [
    { name: instead?.name ?? current, note: 'zalecany', chosen: !instead },
    ...others.map(({ name, gain }) => ({ name, note: gainWords(gain), chosen: name === current })),
  ]
  while (tiles.length < TILES) tiles.push(null)
  if (instead && !tiles.some((tile) => tile?.chosen)) tiles[TILES - 1] = { name: current, note: gainWords(instead.gain), chosen: true }
  return tiles
}

const NO_CHANCE = percent(0)

/** Tekst obok drogi. average to średnia gracza w tym legu. null: nic do powiedzenia. */
export function wayWords({ finish, leaves, endsInBust, instead }: LegView, side: Side, average: number | null): WayWords | null {
  if (instead) {
    const value = `zamiast ${instead.name}`
    const gain = gainWords(instead.gain)
    return gain === NO_GAIN ? { value, label: gain } : { value, label: `${gain} szansy`, rest: ' na lega' }
  }
  const mine = side === 'player'
  if (leaves === null) return mine && average !== null ? { value: points(average), label: 'średnia w tym legu' } : null
  const chance = percent(finish)
  if (chance !== NO_CHANCE) return { value: chance, label: 'szansa na zejście' }
  if (endsInBust) return { value: `${mine ? 'Wracasz' : 'Wraca'} do ${leaves}`, label: 'celowy „bust”' }
  if (leaves === 0) return { value: 'poniżej 0,1%', label: 'szansa na zejście' }
  return { value: `${mine ? 'Ustawiasz' : 'Ustawia'} ${leaves}`, label: 'na następne podejście' }
}

/** Cele po innym trafieniu, oprócz tego, który i tak jest następny na drodze. */
export const planBWords = ({ route: [, second], planB }: LegView): { after: string; aim: string }[] =>
  planB
    .filter(({ next }) => next.name !== second?.name)
    .map(({ points, next }) => ({ after: points ? `po ${points}` : 'po pudle', aim: next.name }))
