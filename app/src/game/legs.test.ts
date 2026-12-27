import { describe, expect, it } from 'vitest'
import { ThrowsError } from '../engine/csv'
import { balance, courseOf, interruptedLeg, LegChangedError, legDart, openLeg, planLegs, type StoredLeg, suggestedStarter, withDart, withoutLastDart } from './legs'
import { lastPlayerDart } from './rules'
import { sampleLeg } from './sampleLegs'

/** Pierwszych count lotek lega, który trwa. */
const cut = (leg: StoredLeg, count: number): StoredLeg => ({
  ...leg, updated: leg.darts[count - 1]?.time ?? leg.start, darts: leg.darts.slice(0, count), open: 1,
})
const NOW = new Date('2026-12-27T19:00:00.000Z')

describe('dopisywanie lotki', () => {
  const leg = sampleLeg()

  it('lotka po lotce daje ten sam leg, a ostatnia go zamyka', () => {
    let grown = cut(leg, 0)
    for (const [i, dart] of leg.darts.entries()) {
      expect(grown.open).toBe(1)
      grown = withDart(grown, i, dart, grown.updated)
    }
    expect(grown).toEqual(leg)
    expect('open' in grown).toBe(false)
  })

  it('zapisana drugi raz niczego nie zmienia, także pod następnymi lotkami', () => {
    const six = cut(leg, 6)
    for (const i of [0, 2, 4, 5]) expect(withDart(six, i, leg.darts[i], leg.start)).toBe(six)
    // Lotkę rywala druga karta losuje tak samo, ale w innej chwili.
    expect(withDart(six, 4, { ...leg.darts[4], time: NOW.toISOString() }, leg.start)).toBe(six)
  })

  it('w zajętym miejscu, za daleko i po końcu lega jest odrzucana', () => {
    const six = cut(leg, 6)
    const other = { ...leg.darts[1], time: NOW.toISOString() }
    for (const [stored, index] of [[six, 1], [six, 7], [leg, leg.darts.length]] as const) {
      expect(() => withDart(stored, index, other, stored.updated)).toThrow(LegChangedError)
    }
  })

  it('policzona dla innego stanu jest odrzucana, choć jej miejsce jest wolne', () => {
    const three = cut(leg, 3)
    const back = withoutLastDart(three, 2, leg.darts[2], NOW)
    const changed = withDart(back, 2, { ...leg.darts[2], x: null, y: null, segment: '0', time: NOW.toISOString() }, back.updated)
    expect(changed.darts).toHaveLength(3)
    expect(() => withDart(changed, 3, leg.darts[3], three.updated)).toThrow(LegChangedError)
    expect(withDart(changed, 3, leg.darts[3], changed.updated).darts).toHaveLength(4)
  })

  it('zmiana jest zawsze późniejsza niż poprzednia, także po cofnięciu zegara', () => {
    const early = withDart(cut(leg, 1), 1, { ...leg.darts[1], time: '2020-01-01T00:00:00.000Z' }, leg.darts[0].time)
    expect(early.updated > leg.darts[0].time).toBe(true)
  })

  it('cel, szanse i zejście są zaokrąglone jak w pliku', () => {
    const mark = { x: 1.2, y: 100, segment: 'T20' }
    const aim = { name: 'T19', point: [-31.82847, -97.95885] as const }
    expect(legDart(mark, 't', aim, 0.52797789, 1e-9)).toEqual({
      ...mark, time: 't', aim: { name: 'T19', x: -31.83, y: -97.96 }, chance: 0.527978, finish: 0,
    })
  })
})

describe('cofanie', () => {
  it('z każdego miejsca lega daje stan sprzed ostatniej lotki gracza', () => {
    for (const starts of ['player', 'rival'] as const) {
      for (let seed = 1; seed <= 20; seed++) {
        const leg = sampleLeg({ seed, starts })
        for (let count = 0; count <= leg.darts.length; count++) {
          const now = count === leg.darts.length ? leg : cut(leg, count)
          const last = lastPlayerDart(courseOf(now))
          if (last === null) continue
          const back = withoutLastDart(now, last, leg.darts[last], NOW)
          expect(courseOf(back)).toEqual(courseOf(cut(leg, last)))
          expect(back).toEqual({ ...cut(leg, last), updated: back.updated })
          expect(back.updated > now.updated).toBe(true)
        }
      }
    }
  })

  it('usuwa tylko tę lotkę, którą widać', () => {
    const leg = sampleLeg()
    const eight = cut(leg, 8)
    expect(withoutLastDart(eight, 2, leg.darts[2], NOW)).toBe(eight)
    expect(withoutLastDart(eight, 7, leg.darts[6], NOW)).toBe(eight)
    expect(withoutLastDart(eight, 7, leg.darts[7], NOW).darts).toHaveLength(7)
  })

  it('leg z pliku nie ma ziarna, więc zostaje bez zmian', () => {
    const { play: _, ...leg } = sampleLeg()
    const last = lastPlayerDart(courseOf(leg))!
    expect(withoutLastDart(leg, last, leg.darts[last], NOW)).toBe(leg)
  })
})

describe('bilans i kto zaczyna', () => {
  // Godziny według zegara komputera, żeby wynik nie zależał od strefy czasowej.
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString()
  const now = new Date(2026, 11, 27, 23, 59)
  const level = { kind: 'level', sd: 20 } as const
  const winners = [1, 2, 3, 4, 5, 6].map((seed) => [seed, courseOf(sampleLeg({ seed })).winner] as const)

  it('liczy zakończone legi z tym rywalem, które zaczęły się dzisiaj', () => {
    const legs = winners.map(([seed]) => sampleLeg({ id: `${seed}`, seed, start: at(27, seed) }))
    const won = winners.filter(([, winner]) => winner === 'player').length
    const others = [
      sampleLeg({ id: 'wczoraj', start: at(26, 23) }),
      sampleLeg({ id: 'inny poziom', start: at(27, 8), rival: { kind: 'level', sd: 21 } }),
      sampleLeg({ id: 'duch', start: at(27, 8), rival: { kind: 'ghost' } }),
      cut(sampleLeg({ id: 'trwa', start: at(27, 9) }), 5),
    ]
    expect(balance([...legs, ...others], level, now)).toEqual({ player: won, rival: 6 - won })
    expect(won).toBeGreaterThan(0)
    expect(won).toBeLessThan(6)
    expect(balance(others, { kind: 'ghost' }, now)).toEqual({ player: 0, rival: 0, [winners[0][1]!]: 1 })
  })

  it('zaczyna ten, kto nie zaczynał poprzedniego, a w pierwszym legu dnia gracz', () => {
    const older = sampleLeg({ id: 'a', start: at(27, 8), starts: 'rival' })
    const newer = sampleLeg({ id: 'b', start: at(27, 9), starts: 'player' })
    expect(suggestedStarter([], level, now)).toBe('player')
    expect(suggestedStarter([newer, older], level, now)).toBe('rival')
    expect(suggestedStarter([older], level, now)).toBe('player')
    expect(suggestedStarter([newer], { kind: 'ghost' }, now)).toBe('player')
    expect(suggestedStarter([sampleLeg({ start: at(26, 23) })], level, now)).toBe('player')
    expect(suggestedStarter([older, cut(newer, 4)], level, now)).toBe('player')
  })
})

it('przerwany jest niedokończony leg z co najmniej jedną lotką', () => {
  const leg = sampleLeg()
  expect([openLeg([leg]), interruptedLeg([leg])]).toEqual([undefined, undefined])
  const [fresh, started] = [cut(leg, 0), cut(leg, 1)]
  expect([openLeg([leg, fresh]), interruptedLeg([leg, fresh])]).toEqual([fresh, undefined])
  expect(interruptedLeg([leg, started])).toBe(started)
})

describe('wczytanie legów z pliku', () => {
  const imported = (leg: StoredLeg): StoredLeg => {
    const { play: _, ...rest } = leg
    return rest
  }
  const later = (leg: StoredLeg): StoredLeg => ({ ...leg, updated: '2026-12-28T10:00:00.000Z' })

  it('dodaje nowe, zastępuje starsze, a nowszych nie rusza', () => {
    const [a, b, c, d] = [1, 2, 3, 4].map((seed) => sampleLeg({ id: `${seed}`, seed }))
    const file = [imported(later(a)), imported(b), imported(c), imported(d)]
    const plan = planLegs([a, later(b), c], file)
    expect(plan).toMatchObject({ added: 1, updated: 1, unchanged: 2 })
    // Ziarno i profil zna tylko telefon, więc zostają.
    expect(plan.changed).toEqual([later(a), imported(d)])
  })

  it('leg cofnięty po zapisie pliku nie wraca z pliku', () => {
    const leg = sampleLeg()
    const last = lastPlayerDart(courseOf(leg))!
    const open = withoutLastDart(leg, last, leg.darts[last], NOW)
    expect(planLegs([open], [imported(leg)])).toMatchObject({ changed: [], unchanged: 1 })
  })

  it('różna treść z tej samej chwili to błąd', () => {
    const leg = sampleLeg()
    const other = { ...leg, starts: 'rival' as const }
    expect(() => planLegs([leg], [imported(other)])).toThrow(ThrowsError)
  })
})
