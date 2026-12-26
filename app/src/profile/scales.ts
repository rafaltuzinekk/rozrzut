// Skale chmury, osi i wykresu na ekranie profilu.

import { spreadEllipse } from '../board/shapes'
import type { Circle } from '../engine/estimate'
import type { Cov } from '../engine/profile'
import { dayOf } from '../series/words'

const CLOUD_REACH_PX = 120
// Największy krąg ma zawsze 150 px.
const CLOUDS = [
  { scale: 6, rings: [5, 10, 15, 20, 25] },
  { scale: 3, rings: [10, 20, 30, 40, 50] },
  { scale: 1.5, rings: [25, 50, 75, 100] },
  { scale: 0.75, rings: [50, 100, 150, 200] },
]

/** Skala chmury w px na mm: największa, przy której elipsa sięga najwyżej 120 px od swojego środka. */
export function cloudScale(cov: Cov | null): (typeof CLOUDS)[number] {
  if (!cov) return CLOUDS[2]
  const { rx } = spreadEllipse(cov)
  return CLOUDS.find(({ scale }) => rx * scale <= CLOUD_REACH_PX) ?? CLOUDS[3]
}

/** Koniec osi w mm: first albo dwa, cztery… razy tyle, żeby zmieściły się same wyniki. */
export function axisMax(values: readonly number[], first: number): number {
  const largest = Math.max(...values.map(Math.abs))
  let max = first
  while (largest > max) max *= 2
  return max
}

const CHART_STEPS = [5, 10, 20, 50, 100, 200, 500]
/** Nad trzema kreskami wykresu mieści się jeszcze 0,8 kroku. */
export const CHART_TOP_STEPS = 2.8

/** Najniższa kreska wykresu i odstęp między kreskami w mm. */
export function chartScale(circles: readonly Circle[]): { base: number; step: number } {
  // Przedział z kilku podejść bywa ogromny. Jego dalszą część ucinamy, żeby nie spłaszczył wykresu.
  const low = Math.min(...circles.map(({ value, ci }) => Math.max(ci?.low ?? value, value / 2)))
  const high = Math.max(...circles.map(({ value, ci }) => Math.min(ci?.high ?? value, value * 2)))
  const baseFor = (step: number) => Math.floor(low / step) * step
  const step = CHART_STEPS.find((step) => high <= baseFor(step) + CHART_TOP_STEPS * step) ?? CHART_STEPS.at(-1)!
  return { base: baseFor(step), step }
}

/** Odstęp między seriami na wykresie w px. */
export const CHART_COLUMN = 47
// Średnia szerokość znaku w dacie 15 px, z zapasem.
const LETTER = 7

/** Kolejne dni na wykresie: numer pierwszej serii i data, skrócona, gdy pełna weszłaby na następną. */
export function daysOf(circles: readonly Circle[], now: Date): { first: number; label: string }[] {
  const days: { first: number; label: string; time: string }[] = []
  circles.forEach(({ time }, first) => {
    const label = dayOf(time, now)
    if (days.at(-1)?.label !== label) days.push({ first, label, time })
  })
  return days.map(({ first, label, time }, i) => {
    const count = (days[i + 1]?.first ?? circles.length) - first
    return { first, label: label.length * LETTER <= count * CHART_COLUMN ? label : dayOf(time, now, 'short') }
  })
}
