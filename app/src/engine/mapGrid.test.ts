import { expect, it } from 'vitest'
import { namedAims } from './board'
import { nearestField } from './mapGrid'

it('każdy z 81 środków wskazuje swoje pole', () => {
  for (const [name, point] of Object.entries(namedAims())) {
    expect(nearestField(point)).toBe(name === 'BULL' ? 'SB' : name.toUpperCase())
  }
})

it.each([
  [[0, 82], 'T20'], // pole S20, ale do środka potrójnej jest najbliżej
  [[0, 78], 'S20'],
  [[0, 120], 'S20'],
  [[0, 149], 'S20'],
  [[0, 152], 'D20'],
  [[0, -189.9], 'D3'], // za drutem podwójnych
  [[20, 5], 'SB'],
  [[-130, -94], 'D16'],
] as const)('%o to %s', (point, field) => {
  expect(nearestField(point)).toBe(field)
})

it('dalej niż 190 mm nie ma pola', () => {
  expect(nearestField([0, 190])).toBe('D20')
  expect(nearestField([0, 190.1])).toBeNull()
  expect(nearestField([150, -150])).toBeNull()
})
