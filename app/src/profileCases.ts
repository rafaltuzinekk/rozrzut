// Przypadki z shared/phone_profile.json i shared/control/profile_ci.json jako serie z telefonu.

import control from '../../shared/control/profile_ci.json'
import file from '../../shared/phone_profile.json'
import { segmentAt } from './engine/board'
import type { Series } from './engine/throws'

/** [x, y] w mm, „X” odbita albo „0” pudło bez pozycji. Kolejne trójki to podejścia. */
export type Dart = readonly number[] | string

export interface ExpectedTarget {
  n: number
  positioned: number
  censored: number
  bounced: number
  visits: number
  profile: number[] | null
  ci: number[][] | null
}

export interface ExpectedProfile {
  targets: Record<string, ExpectedTarget>
  shared: number[]
  shared_ci: number[][] | null
  cautious: number[]
}

export function seriesOf(target: string, darts: readonly Dart[]): Series {
  const throws = darts.map((dart) =>
    typeof dart === 'string'
      ? { x: null, y: null, segment: dart, time: '2026-12-25' }
      : { x: dart[0], y: dart[1], segment: segmentAt(dart[0], dart[1]), time: '2026-12-25' },
  )
  return { id: `s-${target}`, target, updated: null, throws }
}

const allSeries = (darts: Record<string, readonly Dart[]>) =>
  Object.entries(darts).map(([target, thrown]) => seriesOf(target, thrown))

/** Krąg serii: [średnica] albo [średnica, dół, góra] w mm. null, gdy serii brakuje rozrzutu. */
export type ExpectedCircle = number[] | null

export const SERIES_CASES = file.series.map(({ name, darts, expected, circles }) => ({
  name,
  series: allSeries(darts as unknown as Record<string, Dart[]>),
  /** null, gdy z tych lotek profilu nie da się policzyć. */
  expected: expected as unknown as ExpectedProfile | null,
  circles: circles as unknown as Record<string, ExpectedCircle>,
}))

export const CONTROL_CASES = control.cases.map(({ name, tolerance, visits_by_target, expected }) => ({
  name,
  tolerance,
  series: allSeries(
    Object.fromEntries(
      Object.entries(visits_by_target as unknown as Record<string, Dart[][]>).map(([t, visits]) => [t, visits.flat()]),
    ),
  ),
  expected: expected as unknown as {
    targets: Record<string, ControlValues>
    shared: ControlValues
    cautious: { shift: number[]; cov: number[] }
  },
}))

type ControlInterval = { value: number; low: number; high: number }
export type ControlValues = { n: number; visits: number } & Record<
  'shift_x' | 'shift_y' | 'sd_x' | 'sd_y' | 'corr' | 'circle',
  ControlInterval
>

export const T_975 = Object.entries(file.t_975).map(([dof, t]) => [Number(dof), t] as const)
export const AUTHOR = file.author as unknown as ExpectedProfile & {
  best: { point: number[]; expected: number }
  circles: Record<string, number[]>
}
export const MAP_POINTS = file.map_points
export const MAPS = file.maps as unknown as Record<
  string,
  { best: { point: number[]; expected: number }; expected: number[]; visits: Record<string, number[]> }
>
