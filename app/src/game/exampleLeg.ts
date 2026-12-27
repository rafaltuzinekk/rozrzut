// Leg autora z Duchem o ziarnie 267, na którym narysowano wzór ekranów gry. Dla testów wykresów i napisów.

import type { PlayerProfile } from '../engine/legEngine'
import type { LegDart, StoredLeg } from './legs'

/** Trafione pola od pierwszej lotki. Zaczyna gracz i wygrywa w 12. podejściu. */
const SEGMENTS =
  'S19 S7 S19 S8 D19 S19 S7 S7 S7 S3 T19 T19 S7 S7 S7 0 0 S3 S16 S7 S19 S7 S7 S19 S3 S19 T7 S7 T19 S19 S7 S19 S16 S19 S3 S7 D7 S19 S19 S7 S7 T3 S7 S19 S7 S19 S19 S19 S16 S7 S19 S17 S8 S11 T3 S19 S19 S19 S1 S19 S19 S19 S19 0 0 0 S16 D20'.split(' ')

/** Szansa gracza przed każdą lotką. */
const CHANCES = [
  0.528, 0.534, 0.524, 0.529, 0.538, 0.508, 0.503, 0.493, 0.483, 0.473, 0.488, 0.434, 0.382, 0.373, 0.364, 0.355, 0.372,
  0.389, 0.403, 0.404, 0.395, 0.4, 0.409, 0.418, 0.413, 0.399, 0.404, 0.411, 0.421, 0.369, 0.364, 0.355, 0.359, 0.361,
  0.355, 0.369, 0.378, 0.377, 0.381, 0.386, 0.396, 0.405, 0.412, 0.402, 0.407, 0.398, 0.392, 0.386, 0.381, 0.382, 0.373,
  0.378, 0.375, 0.383, 0.384, 0.377, 0.382, 0.387, 0.364, 0.408, 0.399, 0.404, 0.411, 0.42, 0.439, 0.465, 0.486, 0.508,
]

const START = '2026-12-27T17:00:00.000Z'

const dart = (segment: string, i: number): LegDart => ({
  x: null, y: null, segment, time: START, aim: { name: 'T19', x: -38, y: -95 }, chance: CHANCES[i], finish: 0,
})

/** Pierwszych count lotek tego lega. */
export function exampleLeg(count = SEGMENTS.length, profile: PlayerProfile = { shared: { shift: [0, 0], cov: [400, 0, 400] }, targets: {} }): StoredLeg {
  const leg: StoredLeg = {
    id: 'wzór', start: START, updated: START, starts: 'player', rival: { kind: 'ghost' },
    darts: SEGMENTS.slice(0, count).map(dart), play: { seed: 267, profile },
  }
  return count < SEGMENTS.length ? { ...leg, open: 1 } : leg
}

/** Szanse do wykresu, gdy rzucono już count lotek. */
export const exampleChances = (count: number) => (count < CHANCES.length ? CHANCES.slice(0, count + 1) : [...CHANCES, 1])
