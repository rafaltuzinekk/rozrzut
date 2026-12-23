import { describe, expect, it } from 'vitest'
import { type Throw, ThrowsError } from '../engine/throws'
import { planImport, seriesToResume, type StoredSeries, unfinishedToday, withoutLast, withThrow } from './series'

const at = (time: string) => `2026-12-24T${time}.000Z`
const hit = (time: string, y = 103): Throw => ({ x: 0, y, segment: 'T20', time: at(time) })
const series = (id: string, darts: number, time = '10:00:00', target = 'T20'): StoredSeries => ({
  id,
  target,
  updated: at(time),
  throws: Array.from({ length: darts }, () => hit(time)),
})

describe('dopisywanie i cofanie', () => {
  it('pierwsza lotka zakłada serię', () => {
    expect(withThrow({ id: 'a', target: 'T20' }, hit('10:00:00'))).toEqual(series('a', 1))
  })

  it('ta sama lotka zapisana drugi raz nie tworzy kopii', () => {
    const once = withThrow(series('a', 2), hit('10:00:05'))
    expect(withThrow(once, hit('10:00:05'))).toBe(once)
    expect(withThrow(once, hit('10:00:06')).throws).toHaveLength(4)
  })

  it('cofa tylko tę lotkę, którą widać', () => {
    const full = withThrow(series('a', 2), hit('10:00:05', 104))
    expect(withoutLast(full, hit('10:00:05', 104), new Date(at('10:00:09')))).toEqual({
      ...series('a', 2),
      updated: at('10:00:09'),
    })
    expect(withoutLast(full, hit('10:00:00'), new Date(at('10:00:09')))).toBe(full)
    expect(withoutLast(series('a', 0), hit('10:00:00'), new Date(at('10:00:09')))).toEqual(series('a', 0))
  })

  it('zmiana jest zawsze późniejsza niż poprzednia, także po cofnięciu zegara', () => {
    const later = withThrow(series('a', 1), hit('09:00:00'))
    expect(later.updated).toBe('2026-12-24T10:00:00.001Z')
    expect(withoutLast(later, hit('09:00:00'), new Date(at('08:00:00'))).updated).toBe('2026-12-24T10:00:00.002Z')
    const micro = { ...series('a', 1), updated: '2026-12-24T10:00:00.123456Z' }
    expect(withThrow(micro, hit('09:00:00')).updated).toBe('2026-12-24T10:00:00.124Z')
  })
})

describe('wybór serii', () => {
  it('wraca do ostatnio zmienianej, ale tylko niepełnej', () => {
    expect(seriesToResume([])).toBeUndefined()
    expect(seriesToResume([series('a', 5, '10:00:00'), series('b', 98, '11:00:00')])?.id).toBe('b')
    expect(seriesToResume([series('a', 5, '10:00:00'), series('b', 99, '11:00:00')])).toBeUndefined()
    expect(seriesToResume([series('a', 5, '10:00:00'), series('b', 0, '11:00:00')])?.id).toBe('a')
  })

  it('przy zmianie celu wraca do niepełnej serii z dzisiaj', () => {
    // Południe według zegara komputera, żeby wynik nie zależał od strefy czasowej.
    const noon = new Date(2026, 11, 24, 12)
    const thrown = (id: string, darts: number, daysAgo: number, target = 'T19'): StoredSeries => {
      const time = new Date(2026, 11, 24 - daysAgo, 11, darts % 60).toISOString()
      return { id, target, updated: time, throws: Array.from({ length: darts }, () => ({ ...hit('00:00:00'), time })) }
    }
    expect(unfinishedToday([thrown('a', 5, 0), thrown('b', 7, 0), thrown('c', 9, 0, 'T20')], 'T19', noon)?.id).toBe('b')
    expect(unfinishedToday([thrown('a', 5, 1), thrown('b', 99, 0), thrown('c', 0, 0)], 'T19', noon)).toBeUndefined()
  })
})

describe('wczytanie pliku', () => {
  it('dodaje nowe, zastępuje starsze, a nowszych nie rusza', () => {
    const stored = [series('old', 3, '10:00:00'), series('new', 9, '12:00:00'), series('same', 2), series('empty', 0)]
    const file = [
      series('old', 6, '11:00:00'),
      series('new', 3, '11:00:00'),
      series('same', 2),
      series('added', 1),
      series('empty', 4, '11:00:00'),
    ]
    const plan = planImport(stored, file)
    expect(plan.changed.map(({ id }) => id)).toEqual(['old', 'added', 'empty'])
    expect(plan).toMatchObject({ added: 2, updated: 1, unchanged: 2 })
  })

  it('cofnięta do zera nowsza seria nie wraca ze starszego pliku', () => {
    expect(planImport([series('a', 0, '12:00:00')], [series('a', 1, '11:00:00')])).toMatchObject({ changed: [], unchanged: 1 })
  })

  it('odrzuca różną treść z tej samej chwili i wersję publiczną, także na pustym telefonie', () => {
    expect(() => planImport([series('a', 3)], [series('a', 4)])).toThrow(ThrowsError)
    expect(() => planImport([], [{ ...series('s1', 3), updated: null }])).toThrow('wersja publiczna')
  })
})
