import { describe, expect, it } from 'vitest'
import control from '../../../shared/control/profile.json'
import { targetCenter } from './board'
import { censoredFit, likelihood, normalTail } from './censored'

const { censored } = control

describe('największa wiarygodność z pudłami bez pozycji', () => {
  it('zgadza się z wartością kontrolną', () => {
    const { profile } = censoredFit(targetCenter(censored.target), censored.throws, censored.misses_without_position)
    const { shift, sd, corr } = censored.max_likelihood
    const [xx, xy, yy] = profile.cov
    const found = [Math.sqrt(xx), Math.sqrt(yy)]
    for (const i of [0, 1]) {
      expect(Math.abs(profile.shift[i] - shift[i])).toBeLessThan(censored.tolerance_shift_mm)
      expect(Math.abs(found[i] - sd[i])).toBeLessThan(censored.tolerance_sd_mm)
    }
    expect(Math.abs(xy / found[0] / found[1] - corr)).toBeLessThan(0.001)
  })

  it('gradient zgadza się z różnicami, także daleko od maksimum', () => {
    const value = likelihood(targetCenter('D20'), censored.throws, 4)
    const points = [[0, 0, 3.4, 3.6, 0], [-1.2, 0.8, 3, 4, 0.7], [2, -3, 1, 2, -1.2], [0.5, 10, 3.5, 3.5, 0.2]]
    for (const at of points) {
      const { gradient } = value(at)
      at.forEach((_, i) => {
        const moved = (by: number) => value(at.map((v, j) => (j === i ? v + by : v))).value
        const h = 1e-5
        const slope = (8 * (moved(h) - moved(-h)) - (moved(2 * h) - moved(-2 * h))) / (12 * h)
        expect(Math.abs(gradient[i] - slope)).toBeLessThan(1e-5 * Math.max(1, Math.abs(slope)))
      })
    }
  })

  it('ogon rozkładu normalnego jest dokładny względnie', () => {
    // Wartości z tablic: Φ(−t).
    const known = [[0, 0.5], [1, 0.15865525393145707], [2.9, 0.0018658133003840378], [3.1, 0.0009676032132183569]]
    known.push([6, 9.865876450376981e-10], [20, 2.7536241186062337e-89], [-1, 0.8413447460685429])
    for (const [t, expected] of known) expect(Math.abs(normalTail(t) / expected - 1)).toBeLessThan(1e-12)
  })

  it('wymaga 3 lotek z pozycją', () => {
    expect(() => censoredFit([0, 0], [[1, 2], [3, 4]], 1)).toThrow('3 lotki')
  })
})
