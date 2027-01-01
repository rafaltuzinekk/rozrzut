import { describe, expect, it } from 'vitest'
import type { AimChoice, LegView } from '../engine/legEngine'
import { exampleLeg } from './exampleLeg'
import type { StoredLeg } from './legs'
import { aimTiles, balanceWords, gainWords, legWords, planBWords, replaceQuestion, rivalName, shares, throwsWords, unreadyWords, wayWords } from './words'

const aim = (name: string) => ({ name, point: [0, 0] as const })
const view = (change: Partial<Omit<LegView, 'route' | 'planB'>> & { route?: string[]; planB?: [number, string][] }): LegView => ({
  chances: [0.5, 0.5], finish: 0, leaves: 0, endsInBust: false, instead: null,
  ...change,
  route: (change.route ?? ['D20']).map(aim),
  planB: (change.planB ?? []).map(([points, next]) => ({ points, next: aim(next) })),
})

describe('tekst obok drogi', () => {
  const words = (change: Parameters<typeof view>[0], average: number | null = 30.46) => wayWords(view(change), 'player', average)

  it('szansa na zejście, jeśli po zaokrągleniu jest większa od zera', () => {
    expect(words({ finish: 0.0634 })).toEqual({ value: '6,3%', label: 'szansa na zejście' })
    expect(words({ finish: 0.111, leaves: 20 })).toEqual({ value: '11,1%', label: 'szansa na zejście' })
    expect(words({ finish: 0.0005 })).toEqual({ value: '0,1%', label: 'szansa na zejście' })
  })

  it('mniejsza szansa: „poniżej 0,1%”, gdy droga kończy lega, a w innym przypadku to, co zostanie', () => {
    expect(words({ finish: 0.000499 })).toEqual({ value: 'poniżej 0,1%', label: 'szansa na zejście' })
    expect(words({ finish: 0.000499, leaves: 32 })).toEqual({ value: 'Ustawiasz 32', label: 'na następne podejście' })
    expect(words({ finish: 0, leaves: 16, endsInBust: true })).toEqual({ value: 'Wracasz do 16', label: 'celowy „bust”' })
  })

  it('powyżej 170 średnia gracza, a przed jego pierwszą lotką nic', () => {
    expect(words({ leaves: null })).toEqual({ value: '30,5', label: 'średnia w tym legu' })
    expect(words({ leaves: null }, null)).toBeNull()
  })

  it('w podejściu rywala to samo oprócz średniej', () => {
    expect(wayWords(view({ leaves: null }), 'rival', 30)).toBeNull()
    expect(wayWords(view({ finish: 0.111 }), 'rival', 30)).toEqual({ value: '11,1%', label: 'szansa na zejście' })
    expect(wayWords(view({ leaves: 32 }), 'rival', 30)).toEqual({ value: 'Ustawia 32', label: 'na następne podejście' })
    expect(wayWords(view({ leaves: 16, endsInBust: true }), 'rival', 30)).toEqual({ value: 'Wraca do 16', label: 'celowy „bust”' })
  })
})

describe('zmiana celu', () => {
  it('różnica szansy ma znak, a poniżej 0,05 punktu jej nie ma', () => {
    expect([-0.0009, 0.0185, -0.123, 0.0005, -0.0005].map(gainWords)).toEqual(['−0,1 pp', '+1,9 pp', '−12,3 pp', '+0,1 pp', '−0,1 pp'])
    expect([0, 0.00049, -0.00049].map(gainWords)).toEqual(['bez różnicy', 'bez różnicy', 'bez różnicy'])
  })

  it('obok drogi najpierw jest pole programu i różnica, także powyżej 170 i przy szansie na zejście', () => {
    const instead = { name: 'T19', gain: -0.001 }
    const expected = { value: 'zamiast T19', label: '−0,1 pp szansy', rest: ' na lega' }
    for (const change of [{ leaves: null }, { finish: 0.2 }, { leaves: 16, endsInBust: true }]) {
      expect(wayWords(view({ ...change, instead }), 'player', 30)).toEqual(expected)
    }
    expect(wayWords(view({ instead: { name: 'S16', gain: 0 } }), 'player', 30)).toEqual({ value: 'zamiast S16', label: 'bez różnicy' })
  })

  const list: AimChoice[] = ['T7', 'T16', 'T20', 'T14', 'T11', 'D3', 'S1'].map((name, i) => ({ name, gain: -0.001 * (i + 1) }))
  const tiles = (now: LegView, choices: AimChoice[] | null) =>
    aimTiles(now, choices).map((tile) => tile && `${tile.name} ${tile.note}${tile.chosen ? ' *' : ''}`)

  it('pierwsze jest pole programu, a za nim pięć następnych', () => {
    expect(tiles(view({ route: ['T19'] }), list)).toEqual(['T19 zalecany *', 'T7 −0,1 pp', 'T16 −0,2 pp', 'T20 −0,3 pp', 'T14 −0,4 pp', 'T11 −0,5 pp'])
  })

  it('obecny cel jest na swoim miejscu, a spoza szóstki na ostatnim', () => {
    const chosen = (name: string, gain: number) => view({ route: [name, 'D20'], instead: { name: 'T19', gain } })
    expect(tiles(chosen('T20', -0.003), list)).toEqual(['T19 zalecany', 'T7 −0,1 pp', 'T16 −0,2 pp', 'T20 −0,3 pp *', 'T14 −0,4 pp', 'T11 −0,5 pp'])
    expect(tiles(chosen('S1', -0.007), list)).toEqual(['T19 zalecany', 'T7 −0,1 pp', 'T16 −0,2 pp', 'T20 −0,3 pp', 'T14 −0,4 pp', 'S1 −0,7 pp *'])
  })

  it('zanim przyjdzie lista, widać pole programu i obecny cel', () => {
    expect(tiles(view({ route: ['T19'] }), null)).toEqual(['T19 zalecany *', null, null, null, null, null])
    expect(tiles(view({ route: ['T20'], instead: { name: 'T19', gain: -0.003 } }), null)).toEqual(['T19 zalecany', null, null, null, null, 'T20 −0,3 pp *'])
  })
})

describe('plan B', () => {
  it('przy 56 zostają oba, bo drugi na drodze jest D20', () => {
    const plan = planBWords(view({ route: ['S16', 'D20'], planB: [[8, 'S16'], [7, 'S17']] }))
    expect(plan).toEqual([{ after: 'po 8', aim: 'S16' }, { after: 'po 7', aim: 'S17' }])
  })

  it('pomija cel, który i tak jest następny na drodze', () => {
    const plan = planBWords(view({ route: ['S16', 'D16'], planB: [[8, 'D20'], [0, 'D16']] }))
    expect(plan).toEqual([{ after: 'po 8', aim: 'D20' }])
  })

  it('przy drodze z jednego pola zostaje wszystko, a pudło ma nazwę', () => {
    const plan = planBWords(view({ route: ['D18'], planB: [[0, 'D18'], [18, 'D9']] }))
    expect(plan).toEqual([{ after: 'po pudle', aim: 'D18' }, { after: 'po 18', aim: 'D9' }])
    expect(planBWords(view({ planB: [] }))).toEqual([])
  })
})

describe('rywal i leg', () => {
  const level: StoredLeg = { ...exampleLeg(58), rival: { kind: 'level', sd: 20 } }

  it('Duch jest nazwą, a rywal nie', () => {
    expect([rivalName({ kind: 'ghost' }), rivalName({ kind: 'level', sd: 20 })]).toEqual(['Duch', 'Rywal'])
    expect(legWords(exampleLeg(57))).toBe('Leg z Duchem: ty 113, Duch 55')
    expect(legWords(level)).toBe('Leg z rywalem: ty 113, rywal 36')
  })

  it('pytanie o przerwany leg podaje oba wyniki', () => {
    expect(replaceQuestion(exampleLeg(58))).toBe('Przerwany leg z Duchem, 113 do 36, zostanie usunięty.')
    expect(replaceQuestion(level)).toBe('Przerwany leg z rywalem, 113 do 36, zostanie usunięty.')
  })

  it('bilans jest z dnia początku lega', () => {
    const start = new Date(2026, 11, 27, 23, 50)
    const leg = { ...exampleLeg(), start: start.toISOString() }
    expect(balanceWords(leg, new Date(2026, 11, 27, 23, 59))).toBe('Dziś z Duchem')
    expect(balanceWords(leg, new Date(2026, 11, 28, 0, 5))).toBe('27 grudnia z Duchem')
    expect(balanceWords({ ...leg, rival: level.rival }, start)).toBe('Dziś z rywalem')
  })

  it('szanse obu stron sumują się do 100%', () => {
    expect(shares(0.399)).toEqual(['40%', '60%'])
    expect(shares(0.485)).toEqual(['49%', '51%'])
    expect(shares(1)).toEqual(['100%', '0%'])
  })
})

it('kto teraz rzuca: „Duch” to imię, a „rywal” nie', () => {
  expect(throwsWords({ kind: 'ghost' })).toBe('Rzuca Duch')
  expect(throwsWords({ kind: 'level', sd: 20 })).toBe('Rzuca rywal')
})

it('dlaczego nie da się jeszcze grać', () => {
  expect(unreadyWords({ status: 'few', missing: 15 }, 0)).toBe('Szanse liczymy z twoich rzutów. Potrzeba co najmniej 15 lotek.')
  expect(unreadyWords({ status: 'few', missing: 1 }, 14)).toBe('Do gry brakuje 1 lotki.')
  expect(unreadyWords({ status: 'noSpread' }, 20)).toBe(
    'Żeby policzyć rozrzut, potrzeba co najmniej 2 zaznaczonych trafień w jeden cel.',
  )
  expect(unreadyWords({ status: 'narrow', smallest: 0.27 }, 20)).toBe(
    'Twoje lotki leżą zbyt blisko siebie, żeby policzyć szanse. Najmniejszy rozrzut to 0,2 mm, a potrzeba ok. 0,6 mm.',
  )
})
