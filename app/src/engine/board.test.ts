import { describe, expect, it } from 'vitest'
import segments from '../../../shared/control/segments.json'
import strategyControl from '../../../shared/control/strategy.json'
import phone from '../../../shared/phone_strategy.json'
import { namedAims, SEGMENTS, segmentAt, segmentScore, targetCenter } from './board'

describe('tarcza', () => {
  it.each(segments)('($x, $y) to $segment', ({ x, y, segment }) => {
    expect(segmentAt(x, y)).toBe(segment)
  })

  it.each([[NaN, 0], [0, NaN], [NaN, NaN]])('odrzuca współrzędne, które nie są liczbą: ($0, $1)', (x, y) => {
    expect(() => segmentAt(x, y)).toThrow('współrzędne')
  })

  it('ma pola w tej samej kolejności co silnik', () => {
    expect(SEGMENTS).toEqual(phone.segments)
  })

  it('liczy punkty za pole', () => {
    expect(['T20', 'D16', 'S7', 'SB', 'DB', '0', 'X'].map(segmentScore)).toEqual([60, 32, 7, 25, 50, 0, 0])
    expect(() => segmentScore('T21')).toThrow('nieznane pole')
  })

  it('ma 81 środków pól z wartości kontrolnych', () => {
    const aims = namedAims()
    const expected: Record<string, number[]> = strategyControl.aims
    expect(Object.keys(aims).sort()).toEqual(Object.keys(expected).sort())
    for (const [name, point] of Object.entries(expected)) {
      expect(Math.hypot(aims[name][0] - point[0], aims[name][1] - point[1])).toBeLessThan(1e-5)
    }
  })

  it('odrzuca nieznany cel', () => {
    expect(() => targetCenter('S20')).toThrow('nieznany cel')
    expect(() => targetCenter('T0')).toThrow('nieznany cel')
    expect(() => targetCenter('T05')).toThrow('nieznany cel')
  })
})
