// Napisy ekranów gry.

import type { LegView } from '../engine/legEngine'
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

export const lastWords = (last: number | 'bust' | null) =>
  last === null ? '' : `ostatnio ${last === 'bust' ? '„bust”' : last}`

/** Szansa gracza i rywala w pełnych procentach. Razem zawsze 100%. */
export function shares(chance: number): [player: string, rival: string] {
  const own = Math.round(100 * chance)
  return [`${own}%`, `${100 - own}%`]
}

interface WayWords {
  value: string
  label: string
}

const NO_CHANCE = percent(0)

/** Tekst obok drogi. average to średnia gracza w tym legu. null: nic do powiedzenia. */
export function wayWords({ finish, leaves, endsInBust }: LegView, side: Side, average: number | null): WayWords | null {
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
