import { expect, it } from 'vitest'
import { marksWithPlayer } from './sliderMarks'

const names = (sd: number) => marksWithPlayer(sd).map(({ name }) => name)

it('znacznik „ty” stoi w miejscu gracza', () => {
  expect(marksWithPlayer(31).find(({ name }) => name === 'ty')).toEqual({ name: 'ty', sd: 31 })
  expect(names(31)).toEqual(['zawodowiec', 'ty', 'początkujący'])
})

it('podpis, na który by zachodził, znika', () => {
  expect(names(8)).toEqual(['ty', 'początkujący'])
  expect(names(20)).toEqual(['ty', 'początkujący'])
  expect(names(26)).toEqual(['zawodowiec', 'ty', 'początkujący'])
  expect(names(39)).toEqual(['zawodowiec', 'ty', 'początkujący'])
  expect(names(45)).toEqual(['zawodowiec', 'ty'])
  expect(names(60)).toEqual(['zawodowiec', 'ty', 'początkujący'])
})

it('poza suwakiem go nie ma', () => {
  for (const sd of [4, 61]) expect(names(sd)).toEqual(['zawodowiec', 'początkujący'])
})
