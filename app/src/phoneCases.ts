// Przypadki z shared/phone_strategy.json dla testów zgodności i strony pomiarowej.

import file from '../../shared/phone_strategy.json'
import type { Profile, Targets } from './engine/profile'

export interface PhoneCase {
  name: string
  shared: Profile
  targets: Targets
  points: { point: number[]; profile: number[]; probabilities: number[] }[]
  /** Listy zaczynają się od wyniku 2. */
  grid8: { visits: number[]; darts: number[] }
  referenceVisits: number[]
}

const toProfile = ([x, y, xx, xy, yy]: number[]): Profile => ({ shift: [x, y], cov: [xx, xy, yy] })

export const K = file.k
export const H_MM = file.h_mm
export const RADIUS_MM = file.radius_mm
export const MAX_SCORE = file.max_score

export const CASES: PhoneCase[] = Object.entries(file.cases).map(([name, value]) => ({
  name,
  shared: toProfile(value.shared),
  targets: Object.fromEntries(
    Object.entries(value.targets as Record<string, number[]>).map(([target, [n, ...numbers]]) => [
      target,
      { n, profile: toProfile(numbers) },
    ]),
  ),
  points: value.points,
  grid8: value.grid_8_mm,
  referenceVisits: value.reference_visits,
}))
