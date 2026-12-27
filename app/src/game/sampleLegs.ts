// Całe legi do testów zapisu i pliku. Rzuca prosta zasada z profilem z suwaka, a szanse są wymyślone,
// bo te testy sprawdzają, czy nic nie ginie, a nie samą szansę.

import { simpleAim } from '../engine/strategy'
import { courseOf, legDart, type StoredLeg } from './legs'
import { levelProfile, simulateDart } from './simulate'

interface SampleOptions {
  id?: string
  seed?: number
  starts?: StoredLeg['starts']
  rival?: StoredLeg['rival']
  start?: string
}

/** Leg rozegrany do końca. Każda lotka jest sekundę po poprzedniej. */
export function sampleLeg({
  id = 'leg-1',
  seed = 1,
  starts = 'player',
  rival = { kind: 'level', sd: 20 },
  start = '2026-12-27T18:00:00.000Z',
}: SampleOptions = {}): StoredLeg {
  const profile = levelProfile(20)
  const leg: StoredLeg = { id, start, updated: start, starts, rival, darts: [], play: { seed, profile } }
  for (;;) {
    const { side, visit, darts, remaining, winner } = courseOf(leg)
    if (winner) return leg
    const point = simpleAim(remaining)
    const time = new Date(Date.parse(start) + 1000 * (leg.darts.length + 1)).toISOString()
    const chance = ((seed * 7919 + leg.darts.length * 104_729) % 999_983) / 1e6
    const mark = simulateDart(profile, point, { seed, side, visit, dart: 4 - darts })
    leg.darts.push(legDart(mark, time, { name: 'T20', point }, chance, remaining > 170 ? 0 : chance / 2))
    leg.updated = time
  }
}
