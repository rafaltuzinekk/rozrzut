import { describe, expect, it } from 'vitest'
import { endChart, legChart } from './charts'
import { exampleChances, exampleLeg } from './exampleLeg'
import { courseOf } from './legs'

const numbers = (path: string) => path.slice(1).split('L').map((point) => point.split(' ').map(Number))

describe('wykres w legu', () => {
  it('rysuje to samo co wzór', () => {
    const { line, end } = legChart(exampleChances(25))!
    expect(line.startsWith('M20.0 56.2L23.6 55.2L27.1 56.9L30.6 56.0L34.2 54.5L37.8 59.6')).toBe(true)
    expect(line.endsWith('98.1 76.7L101.6 75.1L105.2 76.0L108.8 78.4')).toBe(true)
    expect(end.x).toBeCloseTo(108.75, 6)
    expect(end.y).toBeCloseTo(78.372, 6)
  })

  it('cały leg mieści się na szerokość', () => {
    const { line } = legChart(Array.from({ length: 200 }, () => 0.5))!
    expect(numbers(line).at(-1)).toEqual([288, 61])
    expect(numbers(legChart([0.5, 0.5])!.line)[1][0]).toBeCloseTo(23.6, 1)
  })

  it('skala to 50% ± 25 punktów, a po wyjściu poza nią 0–100%', () => {
    const y = (chances: number[]) => numbers(legChart(chances)!.line).map((point) => point[1])
    expect(y([0.5, 0.75, 0.25])).toEqual([61, 18, 104])
    expect(y([0.5, 0.751, 0.25])).toEqual([61, 39.4, 82.5])
    expect(y([0.5, 1, 0])).toEqual([61, 18, 104])
  })

  it('pole zamyka się na linii 50%, a bez szans nie ma wykresu', () => {
    const { line, area } = legChart([0.5, 0.6])!
    expect(area).toBe(`${line}L23.6 61L20 61Z`)
    expect(legChart([])).toBeNull()
    expect(legChart([0.6])!.line).toBe('M20.0 43.8')
  })
})

describe('wykres po legu', () => {
  const won = endChart(courseOf(exampleLeg()), exampleChances(68), 'D20')

  it('rysuje to samo co wzór', () => {
    expect(won.line.startsWith('M24.0 116.8L29.0 115.9L34.1 117.4L39.1 1')).toBe(true)
    expect(won.line.endsWith('L355.9 123.1L361.0 119.8L366.0 46.0')).toBe(true)
    expect(won.area).toBe(`${won.line}L366 196L24 196Z`)
    expect(won.start).toMatchObject({ point: { x: 24 }, x: 20, y: 66, name: 'Start', value: '53%', stem: [108.8, 94] })
    expect(won.extreme).toMatchObject({ name: 'Dołek', value: '36%' })
    expect(won.extreme!.point.x).toBeCloseTo(99.441, 2)
    expect(won.extreme!.point.y).toBeCloseTo(142.75, 6)
    expect(won.extreme!.y).toBeCloseTo(166.75, 6)
    expect(won.last).toMatchObject({ point: { x: 366, y: 46 }, x: 352, y: 44, name: 'D20', value: '100%' })
    expect(won.axis).toEqual(['podejście 1', '6', '12'])
  })

  it('po przegranej pokazuje szczyt i 0%', () => {
    const chances = [0.5, 0.52, 0.61, 0.58, 0.4, 0.3, 0]
    const lost = endChart(courseOf(exampleLeg(6)), chances, 'D16')
    expect(lost.extreme).toMatchObject({ name: 'Szczyt', value: '61%' })
    expect(lost.extreme!.point.x).toBeCloseTo(24 + (2 * 342) / 6, 6)
    expect(lost.extreme!.y).toBeLessThan(lost.extreme!.point.y)
    expect(lost.last).toMatchObject({ point: { x: 366, y: 196 }, name: 'D16', value: '0%' })
  })

  it('gdy najniższy albo najwyższy punkt to start, zostaje sam start', () => {
    const course = courseOf(exampleLeg(3))
    expect(endChart(course, [0.5, 0.6, 0.7, 1], 'D1').extreme).toBeNull()
    expect(endChart(course, [0.5, 0.4, 0.3, 0], 'D1').extreme).toBeNull()
  })

  it('krótki leg nie powtarza numerów podejść na osi', () => {
    expect(endChart(courseOf(exampleLeg(3)), exampleChances(3), 'D1').axis).toEqual(['podejście 1', '', ''])
    expect(endChart(courseOf(exampleLeg(8)), exampleChances(8), 'D1').axis).toEqual(['podejście 1', '', '2'])
  })

  /** Pole napisu: nazwa 16 px i wartość 25 px pod nią albo obie w jednym wierszu. */
  const box = ({ x, y, anchor, inline }: typeof won.last & { inline?: boolean }) => {
    const width = inline ? 88 : 48
    const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2
    return { left, right: left + width, top: y - 13, bottom: inline ? y + 4 : y + 22 }
  }

  it.each([
    ['wysoka szansa przed wygraną', [0.5, 0.55, 0.48, 0.6, 0.8, 0.9, 0.95, 0.97, 1]],
    ['wysoka od początku', [0.93, 0.92, 0.94, 0.91, 0.95, 0.97, 0.98, 1]],
    ['niska od początku', [0.05, 0.04, 0.06, 0.03, 0.02, 0.01, 0]],
    ['niska przed przegraną', [0.5, 0.52, 0.4, 0.3, 0.2, 0.1, 0.05, 0.03, 0]],
    ['szczyt tuż po starcie', [0.5, 0.54, 0.5, 0.48, 0.4, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.2, 0]],
    ['szczyt tuż przed końcem', [0.5, 0.5, 0.45, 0.48, 0.5, 0.55, 0.5, 0.6, 0.62, 0.9, 0.05, 0]],
    ['dołek na samym dole', [0.5, 0.4, 0.2, 0.05, 0.02, 0.1, 0.3, 0.5, 1]],
  ])('napisy nie zachodzą na siebie ani na oś: %s', (_, chances) => {
    const { start, extreme, last } = endChart(courseOf(exampleLeg(chances.length - 1)), chances, 'D20')
    const boxes = [box(start), box(last), ...(extreme ? [box({ ...extreme, inline: true })] : [])]
    for (const [i, a] of boxes.entries()) {
      expect(a.left).toBeGreaterThanOrEqual(8)
      expect(a.right).toBeLessThanOrEqual(382)
      expect(a.top).toBeGreaterThanOrEqual(0)
      expect(a.bottom).toBeLessThanOrEqual(196)
      for (const b of boxes.slice(i + 1)) {
        const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
        expect(apart, JSON.stringify([a, b])).toBe(true)
      }
    }
  })
})
