import { expect, it } from 'vitest'
import { millimetres, points } from './words'

it('punkty mają przecinek i jedno miejsce po nim', () => {
  expect([44.018, 129.033, 40.95, 38].map(points)).toEqual(['44,0', '129,0', '41,0', '38,0'])
})

it('milimetry są bez miejsc po przecinku', () => {
  expect(millimetres(26.126)).toBe('26 mm')
})
