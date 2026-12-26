import { expect, it } from 'vitest'
import type { Circle } from '../engine/estimate'
import { axisMax, chartScale, cloudScale, daysOf } from './scales'

it('chmura ma największą skalę, przy której elipsa sięga najwyżej 120 px', () => {
  const scale = (sd: number) => cloudScale([sd * sd, 0, sd * sd]).scale
  // Półoś elipsy to 1,5 odchylenia: 120 px to 20, 40, 80 i 160 mm.
  expect([5, 13.3, 13.4, 26.6, 26.7, 53.3, 53.4, 200].map(scale)).toEqual([6, 6, 3, 3, 1.5, 1.5, 0.75, 0.75])
  expect(cloudScale([600, 0, 1200]).rings).toEqual([25, 50, 75, 100])
  expect(cloudScale([4, 0, 4]).rings).toEqual([5, 10, 15, 20, 25])
  expect(cloudScale([400, 0, 400]).rings).toEqual([10, 20, 30, 40, 50])
  expect(cloudScale([9000, 0, 400]).rings, 'liczy się dłuższa oś').toEqual([50, 100, 150, 200])
  expect(cloudScale(null).scale, 'bez elipsy').toBe(1.5)
})

it('oś rośnie dwukrotnie, gdy nie mieści się sam wynik', () => {
  expect([[26, 35], [60, 12], [61, 12], [45, 130], [0, 0]].map((values) => axisMax(values, 60))).toEqual([60, 60, 120, 240, 60])
  expect(axisMax([-31, 2], 30)).toBe(60)
})

const circle = (value: number, low: number, high: number, time = '2026-12-22'): Circle => ({
  id: `${value}`,
  target: 'T20',
  time,
  value,
  ci: { low, high },
})

it('wykres serii dobiera krok do kręgów', () => {
  const author = [circle(86.5, 76.5, 97.7), circle(99.9, 90, 110.9), circle(83.9, 73.8, 95.4)]
  expect(chartScale(author)).toEqual({ base: 60, step: 20 })
  expect(chartScale([circle(24, 22, 27), circle(26, 23, 29)]), 'zawodowiec').toEqual({ base: 20, step: 5 })
  expect(chartScale([circle(170, 150, 190), circle(120, 105, 140)])).toEqual({ base: 100, step: 50 })
  // Pasek z kilku podejść bywa dziesiątki razy dłuższy niż krąg i nie może spłaszczyć wykresu.
  expect(chartScale([circle(80, 1, 6000), circle(90, 80, 100)])).toEqual({ base: 0, step: 100 })
  expect(chartScale([{ ...circle(80, 0, 0), ci: null }, circle(90, 85, 95)])).toEqual({ base: 80, step: 10 })
  for (const value of [3, 30, 300, 900]) {
    const { base, step } = chartScale([circle(value, value, value), circle(value * 1.2, value, value * 1.4)])
    expect(base).toBeLessThanOrEqual(value)
    expect(value * 1.4).toBeLessThanOrEqual(base + 2.8 * step)
  }
})

it('daty stoją nad pierwszą serią dnia, a gdy pełna się nie mieści, są skrócone', () => {
  const now = new Date(2026, 11, 26)
  const at = (...times: string[]) => daysOf(times.map((time) => ({ ...circle(80, 70, 90), time })), now)
  expect(at('2026-12-22', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-24')).toEqual([
    { first: 0, label: '22 grudnia' },
    { first: 2, label: '23.12' },
    { first: 3, label: '24 grudnia' },
  ])
  expect(at('2026-10-30', '2026-10-30')[0].label).toBe('30.10')
  expect(at('2026-10-30', '2026-10-30', '2026-10-30')[0].label).toBe('30 października')
})
