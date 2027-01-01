import { describe, expect, it } from 'vitest'
import { levelProfile } from '../game/simulate'
import { ABOVE, PLAYERS } from '../legCases'
import { type Dart, SERIES_CASES, seriesOf } from '../profileCases'
import { estimateProfile, mapTargets } from './estimate'
import { finishChance, legChance, legPlayer, strategyAims } from './legChance'
import { type ChosenAim, createLegEngine, type LegReply, type LegRequest, type LegState, type LegView, type PlayerInput } from './legEngine'
import { fieldAims, findRoute } from './route'
import { bestStrategy } from './strategy'

const { author, '9x7_drift': drift } = PLAYERS

function start() {
  const replies: LegReply[] = []
  const handle = createLegEngine((message) => replies.push(message))
  let id = 0
  const answer = (request: LegRequest) => {
    handle(request)
    const reply = replies.pop()!
    expect(reply.id).toBe(id)
    return reply
  }
  const ask = (player: PlayerInput) => answer({ type: 'prepare', id: ++id, player })
  const prepare = (player: PlayerInput) => {
    const reply = ask(player)
    if (reply.type !== 'prepared') throw new Error(JSON.stringify(reply))
    return reply
  }
  const askView = (players: readonly [number, number], state: LegState, aim?: ChosenAim) =>
    answer({ type: 'view', id: ++id, players, state, aim })
  const view = (players: readonly [number, number], state: LegState, aim?: ChosenAim): LegView => {
    const reply = askView(players, state, aim)
    if (reply.type !== 'view') throw new Error(JSON.stringify(reply))
    return reply.view
  }
  const choices = (players: readonly [number, number], state: LegState) => {
    const reply = answer({ type: 'choices', id: ++id, players, state })
    if (reply.type !== 'choices') throw new Error(JSON.stringify(reply))
    return reply.choices
  }
  const forget = (players: number[]) => handle({ type: 'forget', players })
  return { ask, prepare, askView, view, choices, forget }
}

const player = ({ shared, targets }: typeof author, above = ABOVE.author) =>
  legPlayer(shared, targets, strategyAims(bestStrategy(shared, targets), above, shared, targets))

describe('leg dwóch różnych graczy', () => {
  const { prepare, askView, view } = start()
  const prepared = [prepare(author), prepare(drift)]
  const players = [prepared[0].player, prepared[1].player] as const
  const [first, second] = [player(author), player(drift, ABOVE['9x7_drift'])]

  it('przygotowuje obu', () => {
    expect(players[0]).not.toBe(players[1])
    expect(prepared).toMatchObject([{ timing: {} }, { timing: {} }])
  })

  it('oddaje profile, z których liczy, żeby leg mógł je zapamiętać', () => {
    expect(prepared.map(({ profile }) => profile)).toEqual([author, drift])
  })

  it.each<LegState>([
    { thrower: 0, scores: [48, 121], remaining: 32, darts: 2 },
    { thrower: 1, scores: [48, 121], remaining: 121, darts: 3 },
    { thrower: 1, scores: [501, 501], remaining: 441, darts: 2 },
  ])('odpowiada dla rzucającego: %o', (state) => {
    const { thrower, scores, remaining, darts } = state
    const [me, rival] = thrower ? [second, first] : [first, second]
    const own = [scores[thrower], remaining, darts] as const
    const found = view(players, state)
    expect(found.chances[thrower]).toBe(legChance(me, own, rival, scores[thrower ? 0 : 1]))
    expect(found.chances[0] + found.chances[1]).toBeCloseTo(1, 12)
    expect(found.finish).toBe(finishChance(me, own))
    expect(found).toMatchObject(findRoute(me, own))
  })

  it('podaje celowy „bust” i brak wyniku powyżej 170', () => {
    expect(view(players, { thrower: 0, scores: [16, 40], remaining: 3, darts: 1 })).toMatchObject({
      route: [{ name: 'S8' }], leaves: 16, endsInBust: true, planB: [],
    })
    expect(view(players, { thrower: 0, scores: [501, 40], remaining: 501, darts: 3 })).toMatchObject({
      route: [{ name: 'T19' }], leaves: null, endsInBust: false, planB: [],
    })
  })

  it('niemożliwy stan to błąd, a następne pytanie działa', () => {
    for (const wrong of [
      { thrower: 0, scores: [501, 40], remaining: 40, darts: 1 },
      { thrower: 0, scores: [40, 1], remaining: 40, darts: 3 },
      { thrower: 2, scores: [40, 40], remaining: 40, darts: 3 },
    ] as unknown as LegState[]) {
      expect(askView(players, wrong).type).toBe('error')
    }
    expect(view(players, { thrower: 0, scores: [40, 40], remaining: 40, darts: 3 }).route[0].name).toBe('D20')
  })
})

/** Stany gracza z lega o ziarnie 267, na którym narysowano wzór: po 26 i po 66 lotkach. */
const AFTER_26: LegState = { thrower: 0, scores: [372, 283], remaining: 350, darts: 1 }
const AFTER_66: LegState = { thrower: 0, scores: [56, 16], remaining: 56, darts: 3 }

describe('wybrany cel', () => {
  const { prepare, askView, view, choices } = start()
  const number = prepare(author).player
  const ghost = [number, number] as const
  const shown = (state: LegState) => choices(ghost, state).slice(0, 5).map(({ name, gain }) => [name, (100 * gain).toFixed(1)])

  it('lista po 26 i 66 lotkach wzoru, bez pola programu', () => {
    expect(view(ghost, AFTER_26).route[0].name).toBe('T19')
    expect(shown(AFTER_26)).toEqual([['T7', '-0.1'], ['T16', '-0.1'], ['T20', '-0.1'], ['T14', '-0.1'], ['T11', '-0.1']])
    expect(view(ghost, AFTER_66).route[0].name).toBe('S16')
    expect(shown(AFTER_66)).toEqual([['T16', '-0.1'], ['S20', '-0.2'], ['T20', '-0.3'], ['T1', '-0.5'], ['S1', '-0.6']])
    for (const state of [AFTER_26, AFTER_66]) {
      const names = choices(ghost, state).map(({ name }) => name)
      expect(names).toHaveLength(60)
      expect(names).not.toContain(view(ghost, state).route[0].name)
    }
  })

  it('droga i plan B są od wybranego celu, a szanse zostają od programu', () => {
    const own = view(ghost, AFTER_66)
    expect(own.instead).toBeNull()
    const found = view(ghost, AFTER_66, { name: 'S20', instead: 'S16' })
    expect(found.route.map(({ name }) => name)).toEqual(['S20', 'D18'])
    expect(found.planB.map(({ points, next }) => [points, next.name])).not.toEqual(own.planB.map(({ points, next }) => [points, next.name]))
    expect([found.chances, found.finish]).toEqual([own.chances, own.finish])
    const { gain } = choices(ghost, AFTER_66).find(({ name }) => name === 'S20')!
    expect(found.instead).toEqual({ name: 'S16', gain })
  })

  it('gdy program poleca już co innego niż w chwili zmiany, zostaje jego cel', () => {
    expect(view(ghost, AFTER_66, { name: 'S20', instead: 'T19' })).toEqual(view(ghost, AFTER_66))
  })

  it('bez pola z chwili zmiany, czyli po cofnięciu, wybór obowiązuje i wiadomo, co poleca program', () => {
    expect(view(ghost, AFTER_66, { name: 'S20' }).instead).toMatchObject({ name: 'S16' })
  })

  it('wybór pola programu to jego dokładny punkt, a nie środek pola', () => {
    expect(view(ghost, AFTER_66, { name: 'S16', instead: 'S16' })).toEqual(view(ghost, AFTER_66))
    expect(view(ghost, AFTER_66, { name: 'S16' })).toEqual(view(ghost, AFTER_66))
  })

  it('środek tarczy ma jedną nazwę w danym stanie, obojętnie pod którą przyszedł', () => {
    const at = (remaining: number): LegState => ({ thrower: 0, scores: [remaining, 40], remaining, darts: 3 })
    expect(view(ghost, at(50), { name: 'SB' }).route.map(({ name }) => name)).toEqual(['DB'])
    expect(view(ghost, at(75), { name: 'DB' }).route[0].name).toBe('SB')
  })

  it('różnica bywa dodatnia: 10 mm przeciw 10 mm, zostało 72, a rywalowi 32', () => {
    const level = prepare(levelProfile(10)).player
    const state: LegState = { thrower: 0, scores: [72, 32], remaining: 72, darts: 3 }
    expect(view([level, level], state).route[0].name).toBe('S20')
    const [best] = choices([level, level], state)
    expect(best.name).toBe('T16')
    expect(100 * best.gain).toBeCloseTo(1.85, 1)
  })

  it('nieznane pole to błąd', () => {
    expect(askView(ghost, AFTER_66, { name: 'T21' })).toMatchObject({ type: 'error' })
    expect(askView(ghost, AFTER_66, { name: '0' })).toMatchObject({ type: 'error' })
  })

  it('liczy to samo co fieldAims', () => {
    const own = player(author)
    const { own: chance, fields } = fieldAims(own, [56, 56, 3], own, 16)
    expect(choices(ghost, AFTER_66)[0].gain).toBe(fields.find(({ name }) => name === 'T16')!.chance - chance)
  })
})

describe('przygotowanie', () => {
  const state: LegState = { thrower: 0, scores: [40, 40], remaining: 40, darts: 3 }

  it('ten sam profil to ten sam gracz i jedno liczenie', () => {
    const { prepare, view } = start()
    const same = { shared: structuredClone(author.shared), targets: Object.fromEntries(Object.entries(author.targets).reverse()) }
    const { player: number, timing } = prepare(author)
    expect(timing).toMatchObject({ strategy: expect.any(Number) })
    expect(prepare(same)).toMatchObject({ player: number, timing: null })
    const { chances } = view([number, number], { thrower: 1, scores: [501, 501], remaining: 501, darts: 3 })
    expect(chances[1]).toBeCloseTo(0.528, 3)
  })

  it('ten sam profil wspólny z innym profilem celu to inny gracz', () => {
    const { prepare } = start()
    const [name, { n, profile }] = Object.entries(author.targets)[0]
    const [x, y] = profile.shift
    const other = { shared: author.shared, targets: { ...author.targets, [name]: { n, profile: { ...profile, shift: [x + 5, y] as const } } } }
    const { player: number } = prepare(author)
    const second = prepare(other)
    expect(second.player).not.toBe(number)
    expect(second.timing).not.toBeNull()
  })

  it('serie zamienia na profil ostrożny', () => {
    const { series } = SERIES_CASES.find(({ name }) => name === 'dwa cele z pudłami i odbitymi')!
    const estimate = estimateProfile(series)
    const fromProfile = { shared: estimate.cautious!, targets: mapTargets(estimate) }
    const { prepare } = start()
    const { player: number, profile } = prepare({ series })
    expect(profile).toEqual(fromProfile)
    expect(prepare(fromProfile)).toMatchObject({ player: number, timing: null })
  })

  it('serie bez profilu to błąd, a przygotowana wcześniej para odpowiada dalej', () => {
    const { ask, prepare, askView } = start()
    expect(askView([1, 1], state)).toMatchObject({ type: 'error', message: 'gracz nie jest przygotowany' })
    const { player: number } = prepare(author)
    expect(askView([number, number], state).type).toBe('view')
    const few = seriesOf('T20', Array<Dart>(14).fill([1, 100]))
    const spread = SERIES_CASES.find(({ name }) => name === 'piętnaście celów po jednej lotce')!.series
    for (const series of [[], [few], spread]) {
      expect(ask({ series })).toMatchObject({ type: 'error', message: 'gracz nie ma jeszcze profilu do gry' })
      expect(askView([number, number + 1], state)).toMatchObject({ type: 'error', message: 'gracz nie jest przygotowany' })
      expect(askView([number, number], state).type).toBe('view')
    }
  })

  it('odpowiada za parę z pytania, a nie za ostatnio przygotowaną', () => {
    const { prepare, view } = start()
    const own = prepare(author).player
    const before = view([own, own], state)
    const other = prepare(drift).player
    expect(view([own, own], state)).toEqual(before)
    expect(view([own, other], state).chances[0]).toBeLessThan(before.chances[0])
    expect(view([other, own], state).chances[0]).toBeGreaterThan(before.chances[0])
  })

  it('zapomniany gracz to błąd, a przygotowany jeszcze raz dostaje nowy numer', () => {
    const { prepare, askView, forget } = start()
    const [own, other] = [prepare(author).player, prepare(drift).player]
    forget([other])
    expect(askView([own, other], state).type).toBe('error')
    expect(askView([own, own], state).type).toBe('view')
    const again = prepare(drift)
    expect(again.timing).not.toBeNull()
    expect([own, other]).not.toContain(again.player)
    expect(askView([own, again.player], state).type).toBe('view')
  })
})
