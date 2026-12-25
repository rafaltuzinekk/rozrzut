// Mapa podejść i strategia dla każdego wyniku od 2 do 170. Osobny plik, bo liczy się kilkadziesiąt sekund,
// a pliki z testami idą równolegle.

import { expect, it } from 'vitest'
import { CASES, H_MM, K } from '../phoneCases'
import { adviceFor, prepareMap, valueAt, visitsMap } from './aimMap'
import { bestStrategy } from './strategy'

it.each(CASES)('w najlepszym celu równa się strategii i nigdzie nie jest mniejsza: $name', ({ shared, targets }) => {
  const model = prepareMap(shared, targets, bestStrategy(shared, targets, { k: K, h: H_MM }))
  for (let score = 2; score <= 170; score++) {
    const expected = model.solution.visits[score]
    const { kind, best, map } = adviceFor(model, score)
    expect(kind).toBe('visits')
    expect(best.value).toBe(expected)
    expect(Math.abs(valueAt(model, score, best.point) / expected - 1)).toBeLessThan(1e-8)
    let smallest = Infinity
    for (const value of map) if (value < smallest) smallest = value
    expect(smallest).toBeGreaterThanOrEqual(Math.fround(expected))
    // Przed przycięciem: strategia ma cele co 2 mm, więc obok trafia się punkt odrobinę lepszy.
    let raw = Infinity
    for (const value of visitsMap(model, score)) if (value < raw) raw = value
    expect(expected - raw).toBeLessThan(0.005)
  }
})
