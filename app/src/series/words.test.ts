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
  // Dane publiczne mają samą datę. W Ameryce północ UTC to jeszcze poprzedni dzień.
  expect(dayOf('2026-12-22', new Date(2026, 11, 31))).toBe('22 grudnia')
})

it('mówi, ile zostało do pełnej serii', () => {
  expect(progressWords(23, 99)).toEqual(['z 99 lotek', 'zostało 76'])
  expect(progressWords(99, 594)).toEqual(['z 99 lotek', 'seria gotowa'])
  expect(progressWords(103, 103)).toEqual(['lotki', 'seria gotowa'])
})

it('dopóki lotek do profilu jest mniej niż 99, mówi o następnym etapie całego profilu', () => {
  const next = (count: number, profile: number) => progressWords(count, profile)[1]
  expect([0, 14, 15, 29, 30, 58, 98].map((n) => next(n, n))).toEqual([
    'od 15 profil wstępny',
    'od 15 profil wstępny',
    'od 30 profil podstawowy',
    'od 30 profil podstawowy',
    'do dokładnego: 69',
    'do dokładnego: 41',
    'do dokładnego: 1',
  ])
  expect(next(0, 58), 'liczą się też inne serie').toBe('do dokładnego: 41')
  // W pełnej serii 3 lotki się odbiły, więc profil czeka jeszcze na 3.
  expect(progressWords(99, 96)).toEqual(['z 99 lotek', 'do dokładnego: 3'])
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
