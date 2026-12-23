import { expect, it } from 'vitest'
import { darts, dayOf, deleteQuestion, importResult, progressWords, targetName } from './words'

it('odmienia lotki', () => {
  expect([0, 1, 2, 5, 12, 22, 99, 693].map(darts)).toEqual([
    '0 lotek',
    '1 lotka',
    '2 lotki',
    '5 lotek',
    '12 lotek',
    '22 lotki',
    '99 lotek',
    '693 lotki',
  ])
})

it('podaje dzień, a rok tylko wtedy, gdy jest inny', () => {
  const noon = new Date(2026, 11, 23, 12).toISOString()
  expect(dayOf(noon, new Date(2026, 11, 31))).toBe('23 grudnia')
  expect(dayOf(noon, new Date(2027, 0, 1))).toMatch(/^23 grudnia 2026/)
})

it('mówi, ile zostało do pełnej serii', () => {
  expect(progressWords(23)).toEqual(['z 99 lotek', 'zostało 76'])
  expect(progressWords(99)).toEqual(['z 99 lotek', 'seria gotowa'])
  expect(progressWords(103)).toEqual(['lotki', 'seria gotowa'])
})

it('pyta o usunięcie i podaje wynik wczytania pliku', () => {
  expect(deleteQuestion(99, 'T19', '23 grudnia')).toBe(
    'Usunąć 99 lotek w T19 z 23 grudnia? Zostaną tylko w zapisanych plikach.',
  )
  expect(deleteQuestion(1, 'BULL', '2 maja')).toMatch(/^Usunąć 1 lotkę w środek z 2 maja\?/)
  expect(importResult({ added: 2, updated: 1, unchanged: 4 })).toBe('Dodano 2 serie, zaktualizowano 1 serię, bez zmian: 4.')
  expect(importResult({ added: 0, updated: 5, unchanged: 0 })).toBe('Zaktualizowano 5 serii.')
  expect(importResult({ added: 0, updated: 0, unchanged: 7 })).toBe('Wszystkie serie z tego pliku są już zapisane.')
  expect(importResult({ added: 0, updated: 0, unchanged: 0 })).toBe('W tym pliku nie ma żadnej serii.')
})

it('środek ma polską nazwę', () => {
  expect(['BULL', 'D16'].map(targetName)).toEqual(['Środek', 'D16'])
})
