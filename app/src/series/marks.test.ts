import { expect, it } from 'vitest'
import { loupePlace } from '../board/Loupe'
import { segmentAt } from '../engine/board'
import { formatThrows, parseThrows } from '../engine/throws'
import { markAt, type Mark, segmentName } from './marks'

it('zaokrągla do 0,1 mm, a pole wyznacza z zaokrąglonego punktu', () => {
  // Przed zaokrągleniem punkt leży za drutem potrójnej, po zaokrągleniu na drucie.
  expect(segmentAt(0, 107.04)).toBe('S20')
  expect(markAt([0, 107.04])).toEqual({ x: 0, y: 107, segment: 'T20' })
  expect(markAt([-0.04, -103.26])).toEqual({ x: 0, y: -103.3, segment: 'T3' })
})

it('za krawędzią tarczy nie ma lotki', () => {
  expect(markAt([0, 225.5])).toEqual({ x: 0, y: 225.5, segment: '0' })
  expect(markAt([0, -225.56])).toBeNull()
  expect(markAt([160, 160])).toBeNull()
})

it('każdy zaznaczony punkt daje poprawny plik', () => {
  const marks: Mark[] = []
  // Gęsto przy drutach i krawędzi, bo tam zaokrąglenie mogłoby zmienić pole.
  for (const r of [6.35, 15.9, 99, 107, 162, 170, 225.5]) {
    for (let i = 0; i < 400; i++) {
      const [angle, radius] = [i * 0.9 + 0.013 * r, r + ((i % 9) - 4) * 0.02]
      const mark = markAt([radius * Math.sin((angle * Math.PI) / 180), radius * Math.cos((angle * Math.PI) / 180)])
      if (mark) marks.push(mark)
    }
  }
  expect(marks.length).toBeGreaterThan(2500)
  const time = '2026-12-24T10:00:00.000Z'
  const series = { id: 'a', target: 'BULL', updated: time, throws: marks.map((mark) => ({ ...mark, time })) }
  expect(parseThrows(formatThrows([series]))).toEqual([series])
})

it('pokazuje polskie nazwy lotek bez punktów', () => {
  expect(['T20', 'DB', '0', 'X'].map(segmentName)).toEqual(['T20', 'DB', 'pudło', 'odbita'])
})

it('lupa stoi nad palcem, obok niego i w całości na ekranie', () => {
  expect(loupePlace(100, 500, 390)).toEqual({ left: 130, top: 310 })
  expect(loupePlace(300, 500, 390)).toEqual({ left: 120, top: 310 })
  expect(loupePlace(200, 60, 390)).toEqual({ left: 20, top: 4 })
  for (let x = 0; x <= 360; x += 10) {
    const { left } = loupePlace(x, 20, 360)
    expect(left).toBeGreaterThanOrEqual(4)
    expect(left + 150).toBeLessThanOrEqual(356)
  }
})
