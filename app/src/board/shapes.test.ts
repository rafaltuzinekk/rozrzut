import { expect, it } from 'vitest'
import type { Cov } from '../engine/profile'
import { spreadEllipse } from './shapes'

it('okrąg i elipsa bez korelacji mają półosie 1,5 odchylenia standardowego', () => {
  const circle = spreadEllipse([400, 0, 400])
  expect([circle.rx, circle.ry]).toEqual([30, 30])
  const tall = spreadEllipse([26 ** 2, 0, 36 ** 2])
  expect([tall.rx, tall.ry].sort((a, b) => a - b)).toEqual([39, 54])
})

it('punkty elipsy leżą 1,5 odchylenia od środka, także przy korelacji', () => {
  const cov: Cov = [682.6, -400, 1269.3]
  const { rx, ry, degrees } = spreadEllipse(cov)
  const [xx, xy, yy] = cov
  const angle = (degrees * Math.PI) / 180
  for (const t of [0, 0.7, 1.6, 3, 4.4]) {
    // Obrót SVG jest zgodny z ruchem wskazówek zegara, bo y rośnie w dół. W tarczy y rośnie w górę.
    const [u, v] = [rx * Math.cos(t), ry * Math.sin(t)]
    const x = u * Math.cos(angle) - v * Math.sin(angle)
    const y = -(u * Math.sin(angle) + v * Math.cos(angle))
    const squared = (yy * x * x - 2 * xy * x * y + xx * y * y) / (xx * yy - xy * xy)
    expect(Math.sqrt(squared)).toBeCloseTo(1.5, 9)
  }
})
