import { expect, it } from 'vitest'
import { backupAdvice, backupDone, darts, dayOf, deleteQuestion, importResult, progressWords, targetName } from './words'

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

it('pyta o usunięcie', () => {
  expect(deleteQuestion(99, 'T19', '23 grudnia')).toBe(
    'Usunąć 99 lotek w T19 z 23 grudnia? Zostaną tylko w zapisanych plikach.',
  )
  expect(deleteQuestion(1, 'BULL', '2 maja')).toMatch(/^Usunąć 1 lotkę w środek z 2 maja\?/)
})

it('wynik wczytania ma osobne zdanie dla serii i dla legów', () => {
  const plan = (added: number, updated = 0, unchanged = 0) => ({ added, updated, unchanged })
  const series = (...counts: [number, number?, number?]) => importResult({ series: plan(...counts), legs: null })
  const legs = (...counts: [number, number?, number?]) => importResult({ series: null, legs: plan(...counts) })
  expect(series(2, 1, 4)).toBe('Dodano 2 serie, zaktualizowano 1 serię, bez zmian: 4.')
  expect(series(0, 5)).toBe('Zaktualizowano 5 serii.')
  expect(series(0, 0, 7)).toBe('Wszystkie serie z tego pliku są już zapisane.')
  expect(series(0)).toBe('W tym pliku nie ma żadnej serii.')
  expect([1, 2, 5].map((n) => legs(n))).toEqual(['Dodano 1 lega.', 'Dodano 2 legi.', 'Dodano 5 legów.'])
  expect(legs(0, 1, 3)).toBe('Zaktualizowano 1 lega, bez zmian: 3.')
  expect(legs(0, 0, 4)).toBe('Wszystkie legi z tego pliku są już zapisane.')
  expect(legs(0)).toBe('W tym pliku nie ma żadnego lega.')
  expect(importResult({ series: plan(7), legs: plan(4, 0, 1) })).toBe('Dodano 7 serii. Dodano 4 legi, bez zmian: 1.')
})

it('mówi, co jest tylko na telefonie i co weszło do kopii', () => {
  const rest = ' Zapisz kopię, zanim go zmienisz albo wyczyścisz przeglądarkę.'
  expect(backupAdvice(7, 4)).toBe(`Tylko na tym telefonie: 7 serii i 4 legi.${rest}`)
  expect(backupAdvice(1, 0)).toBe(`Tylko na tym telefonie: 1 seria.${rest}`)
  expect(backupAdvice(0, 5)).toBe(`Tylko na tym telefonie: 5 legów.${rest}`)
  expect(backupAdvice(0, 0)).toBe('Masz kopię? Wczytaj ją tutaj, oba pliki naraz albo po jednym.')
  expect(backupDone(7, 4, false)).toBe('Kopia gotowa, dwa pliki: 7 serii i 4 legi.')
  expect(backupDone(7, 0, false)).toBe('Kopia gotowa, jeden plik: 7 serii.')
  expect(backupDone(0, 1, true)).toBe('Kopia gotowa, jeden plik: 1 leg. Leg, który trwa, wejdzie do następnej kopii.')
})

it('środek ma polską nazwę', () => {
  expect(['BULL', 'D16'].map(targetName)).toEqual(['Środek', 'D16'])
})
