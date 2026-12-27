import { expect, it } from 'vitest'
import type { Series } from '../engine/throws'
import { exampleSeries } from '../profile/example'
import { SERIES_CASES } from '../profileCases'
import { readiness } from './readiness'

const time = '2026-12-20T10:00:00.000Z'
const series = (n: number, place: (i: number) => [number, number]): Series[] => [
  { id: 'a', target: 'T20', updated: time, throws: Array.from({ length: n }, (_, i) => ({ x: place(i)[0], y: place(i)[1], segment: 'T20', time })) },
]

it('gra się od 15 lotek z rozrzutem, który da się policzyć', () => {
  const wide = (i: number): [number, number] => [(i % 7) - 3, 100 + (i % 5)]
  expect(readiness([])).toEqual({ status: 'few', missing: 15 })
  expect(readiness(series(14, wide))).toEqual({ status: 'few', missing: 1 })
  expect(readiness(series(15, wide)).status).toBe('ready')
  expect(readiness(series(20, () => [1, 103]))).toMatchObject({ status: 'narrow', smallest: 0 })
})

it('bez dwóch trafień w jeden cel nie ma rozrzutu', () => {
  const singles = ['T20', 'T19', 'T18', 'T17', 'T16', 'T15', 'T14', 'T13', 'T12', 'T11', 'T10', 'T9', 'T8', 'T7', 'T6', 'T5']
  const all = singles.map((target, i) => ({ id: String(i), target, updated: time, throws: [{ x: i, y: 2 * i, segment: 'S1', time }] }))
  expect(readiness(all)).toEqual({ status: 'noSpread' })
})

it('znacznik „ty” to √((σx² + σy²) / 2) z profilu ostrożnego w pełnych milimetrach', () => {
  // Profil autora: √((691,4 + 1260,4) / 2) = 31,2 mm.
  expect(readiness(exampleSeries())).toEqual({ status: 'ready', sd: 31 })
  for (const { series } of SERIES_CASES) expect(['ready', 'few', 'noSpread', 'narrow']).toContain(readiness(series).status)
})
