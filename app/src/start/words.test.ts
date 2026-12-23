import { expect, it } from 'vitest'
import { drift, millimetres, points } from './words'

it('punkty mają przecinek i jedno miejsce po nim', () => {
  expect([44.018, 129.033, 40.95, 38].map(points)).toEqual(['44,0', '129,0', '41,0', '38,0'])
})

it('milimetry są bez miejsc po przecinku', () => {
  expect(millimetres(26.126)).toBe('26 mm')
})

it('znoszenie podaje kierunek słowami, a pomija oś bez znoszenia', () => {
  expect(drift([-8.92, 3.95])).toBe('9 mm w lewo, 4 mm w górę')
  expect(drift([2.6, -7])).toBe('3 mm w prawo, 7 mm w dół')
  expect(drift([0.3, -7])).toBe('7 mm w dół')
  expect(drift([0.3, -0.2])).toBe('brak')
})
