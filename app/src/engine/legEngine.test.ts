import { describe, expect, it } from 'vitest'
import { ABOVE, PLAYERS } from '../legCases'
import { type Dart, SERIES_CASES, seriesOf } from '../profileCases'
import { estimateProfile, mapTargets } from './estimate'
import { finishChance, legChance, legPlayer, strategyAims } from './legChance'
import { createLegEngine, type LegReply, type LegRequest, type LegState, type LegView, type PlayerInput } from './legEngine'
import { findRoute } from './route'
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
  const askView = (players: readonly [number, number], state: LegState) => answer({ type: 'view', id: ++id, players, state })
  const view = (players: readonly [number, number], state: LegState): LegView => {
    const reply = askView(players, state)
    if (reply.type !== 'view') throw new Error(JSON.stringify(reply))
    return reply.view
  }
  const forget = (players: number[]) => handle({ type: 'forget', players })
  return { ask, prepare, askView, view, forget }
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
