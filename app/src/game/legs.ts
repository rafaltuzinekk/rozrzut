// Leg na telefonie: dopisywanie i cofanie lotek, bilans i łączenie z plikiem. Bez bazy i ekranu.

import type { Point } from '../engine/board'
import { latestVersions, timeKey } from '../engine/csv'
import type { PlayerProfile } from '../engine/legEngine'
import { sameThrow, type Throw } from '../engine/throws'
import type { Mark } from '../series/marks'
import { changedAt, type ImportPlan } from '../series/series'
import { type Course, followLeg, lastPlayerDart, otherSide, type Side } from './rules'

export interface LegDart extends Throw {
  /** Nazwa celu i punkt celowania w mm. */
  aim: { name: string; x: number; y: number }
  /** Szansa gracza na lega przed rzutem. */
  chance: number
  /** Szansa rzucającego na zejście w tym podejściu przed rzutem. */
  finish: number
}

/** Duch ma profil gracza, a poziom rozrzut sd w mm, równy w obu osiach. */
export type Rival = { kind: 'ghost' } | { kind: 'level'; sd: number }

/** Kto rzucał, wyniki i zwycięzca wynikają z lotek (courseOf), więc ich tu nie ma. */
export interface StoredLeg {
  id: string
  /** Początek i ostatnia zmiana w UTC. */
  start: string
  updated: string
  starts: Side
  rival: Rival
  darts: LegDart[]
  /** Ziarno i profil gracza z początku lega. Leg z pliku ich nie ma, więc nie da się go grać dalej. */
  play?: { seed: number; profile: PlayerProfile }
  /** Tylko niedokończony leg. Baza dopuszcza najwyżej jeden taki. */
  open?: 1
}

/** Leg zmienił się w międzyczasie, np. w drugiej karcie, i ta lotka już do niego nie pasuje. */
export class LegChangedError extends Error {}

export const courseOf = ({ starts, darts }: Pick<StoredLeg, 'starts' | 'darts'>): Course =>
  followLeg(starts, darts.map(({ segment }) => segment))

// + 0 zamienia −0 na 0.
const roundTo = (value: number, scale: number) => Math.round(value * scale) / scale + 0

/** Lotka do zapisu, z dokładnością taką jak w pliku. Bez tego plik i telefon miałyby różną treść. */
export const legDart = (
  mark: Mark,
  time: string,
  aim: { name: string; point: Point },
  chance: number,
  finish: number,
): LegDart => ({
  ...mark,
  time,
  aim: { name: aim.name, x: roundTo(aim.point[0], 100), y: roundTo(aim.point[1], 100) },
  chance: roundTo(chance, 1e6),
  finish: roundTo(finish, 1e6),
})

/**
 * Leg z lotką na miejscu index, od 0. seen to chwila zmiany lega, dla którego policzono jej cel i szansę.
 *
 * Ta sama lotka zapisana drugi raz niczego nie zmienia. Lotkę rywala każda karta losuje tak samo, więc
 * jej chwila nie ma znaczenia. Inna lotka w zajętym miejscu to LegChangedError, a nowa także wtedy, gdy leg
 * zmienił się od seen: po cofnięciu i innym rzucie lotek może być tyle samo.
 */
export function withDart(leg: StoredLeg, index: number, dart: LegDart, seen: string): StoredLeg {
  const saved = leg.darts.at(index)
  if (saved) {
    const time = courseOf(leg).steps[index].side === 'rival' ? saved.time : dart.time
    if (sameThrow(saved, { ...dart, time })) return leg
    throw new LegChangedError()
  }
  if (index !== leg.darts.length || leg.updated !== seen || courseOf(leg).winner) throw new LegChangedError()
  const { open: _, ...rest } = leg
  const next: StoredLeg = { ...rest, updated: changedAt(leg.updated, new Date(dart.time)), darts: [...leg.darts, dart] }
  return courseOf(next).winner ? next : { ...next, open: 1 }
}

/**
 * Leg bez ostatniej lotki gracza i lotek rywala po niej. Zakończony znów trwa.
 *
 * Ten sam leg, gdy ostatnia lotka gracza jest inna niż seen na miejscu index albo leg jest z pliku.
 */
export function withoutLastDart(leg: StoredLeg, index: number, seen: LegDart, now: Date): StoredLeg {
  if (!leg.play || lastPlayerDart(courseOf(leg)) !== index || !sameThrow(leg.darts[index], seen)) return leg
  return { ...leg, updated: changedAt(leg.updated, now), darts: leg.darts.slice(0, index), open: 1 }
}

/** Niedokończony leg. Baza dopuszcza najwyżej jeden. */
export const openLeg = (legs: readonly StoredLeg[]) => legs.find(({ open }) => open)

/** Przerwany leg, do którego gracz może chcieć wrócić. Bez żadnej lotki nie ma do czego. */
export function interruptedLeg(legs: readonly StoredLeg[]): StoredLeg | undefined {
  const leg = openLeg(legs)
  return leg?.darts.length ? leg : undefined
}

export const sameRival = (a: Rival, b: Rival) =>
  a.kind === 'level' && b.kind === 'level' ? a.sd === b.sd : a.kind === b.kind

/** Zakończone legi z tym rywalem, które zaczęły się dzisiaj według zegara telefonu, od najstarszego. */
function finishedToday(legs: readonly StoredLeg[], rival: Rival, now: Date): StoredLeg[] {
  const today = ({ start }: StoredLeg) => new Date(start).toDateString() === now.toDateString()
  return legs.filter((leg) => !leg.open && sameRival(leg.rival, rival) && today(leg)).sort(compareLegs)
}

/** Dzisiejsze legi wygrane przez obie strony. */
export function balance(legs: readonly StoredLeg[], rival: Rival, now: Date): Record<Side, number> {
  const won = { player: 0, rival: 0 }
  for (const leg of finishedToday(legs, rival, now)) won[courseOf(leg).winner!] += 1
  return won
}

/** Kogo podpowiadamy na początek: na zmianę w ciągu dnia, a pierwszego lega zaczyna gracz. */
export function suggestedStarter(legs: readonly StoredLeg[], rival: Rival, now: Date): Side {
  const last = finishedToday(legs, rival, now).at(-1)
  return last ? otherSide(last.starts) : 'player'
}

/** Kolejność legów: początek, a przy remisie nazwa. */
export function compareLegs(a: StoredLeg, b: StoredLeg): number {
  const [keyA, keyB] = [timeKey(a.start), timeKey(b.start)]
  if (keyA !== keyB) return keyA < keyB ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

const sameDart = (a: LegDart, b: LegDart) =>
  sameThrow(a, b) &&
  a.aim.name === b.aim.name &&
  a.aim.x === b.aim.x &&
  a.aim.y === b.aim.y &&
  a.chance === b.chance &&
  a.finish === b.finish

const sameContent = (a: StoredLeg, b: StoredLeg) =>
  a.start === b.start &&
  a.starts === b.starts &&
  sameRival(a.rival, b.rival) &&
  a.darts.length === b.darts.length &&
  a.darts.every((dart, i) => sameDart(dart, b.darts[i]))

/** Łączy legi z kilku plików jak serie: wygrywa późniejsza zmiana, a kolejność plików nie ma znaczenia. */
export const mergeLegs = (files: readonly (readonly StoredLeg[])[]): StoredLeg[] =>
  latestVersions(files.flat(), sameContent, 'leg').sort(compareLegs)

/** Co zmieni wczytanie pliku. Leg, który jest też na telefonie, zachowuje swoje ziarno i profil. */
export function planLegs(stored: readonly StoredLeg[], file: readonly StoredLeg[]): ImportPlan<StoredLeg> {
  const winners = new Map(mergeLegs([stored, file]).map((leg) => [leg.id, leg]))
  const before = new Map(stored.map((leg) => [leg.id, leg]))
  const plan: ImportPlan<StoredLeg> = { changed: [], added: 0, updated: 0, unchanged: 0 }
  for (const leg of file) {
    const old = before.get(leg.id)
    if (winners.get(leg.id) !== leg) plan.unchanged += 1
    else {
      plan.changed.push(old?.play ? { ...leg, play: old.play } : leg)
      if (old) plan.updated += 1
      else plan.added += 1
    }
  }
  return plan
}
