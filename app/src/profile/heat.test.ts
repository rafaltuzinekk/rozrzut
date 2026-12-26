import { expect, it } from 'vitest'
import type { Advice } from '../engine/aimMap'
import { MAP_RADIUS_MM, MAP_SIZE } from '../engine/mapGrid'
import { heatPixels, heatRange, mapValue } from './heat'

/** Mapa, w której wartość zależy od miejsca. */
function advice(kind: Advice['kind'], best: number, at: (x: number, y: number) => number): Advice {
  const map = new Float32Array(MAP_SIZE * MAP_SIZE).fill(NaN)
  for (let x = -190; x <= 190; x++) {
    for (let y = -190; y <= 190; y++) if (Math.hypot(x, y) <= 190) map[(x + 190) * MAP_SIZE + y + 190] = at(x, y)
  }
  const aim = { point: [0, 0] as const, name: 'DB', value: best }
  return { score: kind === 'points' ? 501 : 40, kind, best: aim, simple: aim, map } as Advice
}

/** Barwa w miejscu tarczy: na obrazie y rośnie w dół. */
function colourAt(one: Advice, x: number, y: number): number[] {
  const pixels = heatPixels(one)
  const i = 4 * ((MAP_RADIUS_MM - y) * MAP_SIZE + x + MAP_RADIUS_MM)
  return [...pixels.slice(i, i + 4)]
}

const [DARK, BRIGHT] = [[31, 5, 11, 255], [243, 230, 200, 255]]

it('punkty: najciemniej jest od 12 punktów poniżej najlepszego celu', () => {
  const one = advice('points', 44, (x) => 44 - Math.abs(x) / 10)
  expect(heatRange(one)).toEqual({ worst: 32, best: 44 })
  expect(colourAt(one, 0, 0)).toEqual(BRIGHT)
  expect(colourAt(one, 120, 0)).toEqual(DARK)
  expect(colourAt(one, -180, 10)).toEqual(DARK)
  // W połowie skali jest środkowa barwa #a35a5c.
  expect(colourAt(one, 60, 0).slice(0, 3).map((v, i) => Math.abs(v - [163, 90, 92][i])).every((d) => d <= 2)).toBe(true)
})

it('podejścia: jaśniej znaczy mniej, a skala obejmuje całą mapę', () => {
  const one = advice('visits', 7.4, (_, y) => 7.4 + (y + 190) / 380)
  const { worst, best } = heatRange(one)
  expect([worst, best]).toEqual([expect.closeTo(8.4, 5), 7.4])
  expect(colourAt(one, 0, -190)).toEqual(BRIGHT)
  expect(colourAt(one, 0, 190)).toEqual(DARK)
})

it('mapa bez różnic ma jedną barwę, a nie błąd', () => {
  expect(colourAt(advice('visits', 2, () => 2), 5, 5)).toEqual(BRIGHT)
})

it('piksele za kołem mają barwę najbliższego miejsca w kole, żeby brzeg nie ciemniał', () => {
  const one = advice('points', 44, (x) => (x > 0 ? 44 : 20))
  expect(colourAt(one, 190, 190)).toEqual(BRIGHT)
  expect(colourAt(one, 136, 136)).toEqual(BRIGHT)
  expect(colourAt(one, -190, 190)).toEqual(DARK)
})

it('wartość pod palcem jest z najbliższego milimetra, także na samym brzegu', () => {
  const one = advice('points', 44, (x, y) => x + y / 1000)
  expect(mapValue(one.map, [10.4, -20.6])).toBeCloseTo(10 - 0.021, 4)
  for (let degrees = 0; degrees < 360; degrees++) {
    const [x, y] = [190 * Math.cos((degrees * Math.PI) / 180), 190 * Math.sin((degrees * Math.PI) / 180)]
    expect(Math.abs(mapValue(one.map, [x, y]) - x), `${degrees}`).toBeLessThan(1.3)
  }
})
