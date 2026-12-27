import { describe, expect, it } from 'vitest'
import { ABOVE, PLAYERS } from '../legCases'
import { type Dart, SERIES_CASES, seriesOf } from '../profileCases'
import { estimateProfile, mapTargets } from './estimate'
import { finishChance, legChance, legPlayer, strategyAims } from './legChance'
import { createLegEngine, type LegReply, type LegState, type LegView, type PlayerInput } from './legEngine'
import { findRoute } from './route'
import { bestStrategy } from './strategy'

const { author, '9x7_drift': drift } = PLAYERS

function start() {
  const replies: LegReply[] = []
  const handle = createLegEngine((message) => replies.push(message))
  let id = 0
  const ask = (request: { type: 'prepare'; players: [PlayerInput, PlayerInput] } | { type: 'view'; state: LegState }) => {
    handle({ ...request, id: ++id })
    const reply = replies.at(-1)!
    expect(reply.id).toBe(id)
    return reply
  }
  const view = (state: LegState): LegView => {
    const reply = ask({ type: 'view', state })
    if (reply.type !== 'view') throw new Error(JSON.stringify(reply))
    return reply.view
  }
  return { ask, view }
}

const player = ({ shared, targets }: typeof author, above = ABOVE.author) =>
  legPlayer(shared, targets, strategyAims(bestStrategy(shared, targets), above, shared, targets))

describe('leg dwóch różnych graczy', () => {
  const { ask, view } = start()
  const prepared = ask({ type: 'prepare', players: [author, drift] })
  const [first, second] = [player(author), player(drift, ABOVE['9x7_drift'])]

  it('przygotowuje obu', () => {
    expect(prepared).toMatchObject({ type: 'prepared', milliseconds: [{}, {}] })
  })

  it('oddaje profile, z których liczy, żeby leg mógł je zapamiętać', () => {
    expect(prepared).toMatchObject({ profiles: [author, drift] })
  })

  it.each<LegState>([
    { thrower: 0, scores: [48, 121], remaining: 32, darts: 2 },
    { thrower: 1, scores: [48, 121], remaining: 121, darts: 3 },
    { thrower: 1, scores: [501, 501], remaining: 441, darts: 2 },
  ])('odpowiada dla rzucającego: %o', (state) => {
    const { thrower, scores, remaining, darts } = state
    const [me, rival] = thrower ? [second, first] : [first, second]
    const own = [scores[thrower], remaining, darts] as const
    const found = view(state)
    expect(found.chances[thrower]).toBe(legChance(me, own, rival, scores[thrower ? 0 : 1]))
    expect(found.chances[0] + found.chances[1]).toBeCloseTo(1, 12)
    expect(found.finish).toBe(finishChance(me, own))
    expect(found).toMatchObject(findRoute(me, own))
  })

  it('podaje celowy „bust” i brak wyniku powyżej 170', () => {
    expect(view({ thrower: 0, scores: [16, 40], remaining: 3, darts: 1 })).toMatchObject({
      route: [{ name: 'S8' }], leaves: 16, endsInBust: true, planB: [],
    })
    expect(view({ thrower: 0, scores: [501, 40], remaining: 501, darts: 3 })).toMatchObject({
      route: [{ name: 'T19' }], leaves: null, endsInBust: false, planB: [],
    })
  })

  it('niemożliwy stan to błąd, a następne pytanie działa', () => {
    for (const wrong of [
      { thrower: 0, scores: [501, 40], remaining: 40, darts: 1 },
      { thrower: 0, scores: [40, 1], remaining: 40, darts: 3 },
      { thrower: 2, scores: [40, 40], remaining: 40, darts: 3 },
    ] as unknown as LegState[]) {
      expect(ask({ type: 'view', state: wrong }).type).toBe('error')
    }
    expect(view({ thrower: 0, scores: [40, 40], remaining: 40, darts: 3 }).route[0].name).toBe('D20')
  })
})

describe('przygotowanie', () => {
  it('ten sam profil liczy raz, także z tych samych serii', () => {
    const { ask, view } = start()
    const same = { shared: structuredClone(author.shared), targets: Object.fromEntries(Object.entries(author.targets).reverse()) }
    expect(ask({ type: 'prepare', players: [author, same] })).toMatchObject({ milliseconds: [{}] })
    const { chances } = view({ thrower: 1, scores: [501, 501], remaining: 501, darts: 3 })
    expect(chances[1]).toBeCloseTo(0.528, 3)
  })

  it('ten sam profil wspólny z innym profilem celu to dwa przygotowania', () => {
    const { ask } = start()
    const [name, { n, profile }] = Object.entries(author.targets)[0]
    const [x, y] = profile.shift
    const other = { shared: author.shared, targets: { ...author.targets, [name]: { n, profile: { ...profile, shift: [x + 5, y] as const } } } }
    expect(ask({ type: 'prepare', players: [author, other] })).toMatchObject({ type: 'prepared', milliseconds: [{}, {}] })
  })

  it('serie zamienia na profil ostrożny', () => {
    const { series } = SERIES_CASES.find(({ name }) => name === 'dwa cele z pudłami i odbitymi')!
    const estimate = estimateProfile(series)
    const fromProfile = { shared: estimate.cautious!, targets: mapTargets(estimate) }
    const { ask } = start()
    const reply = ask({ type: 'prepare', players: [{ series }, fromProfile] })
    // Jedno przygotowanie znaczy, że oba profile są identyczne.
    expect(reply).toMatchObject({ type: 'prepared', milliseconds: [{}], profiles: [fromProfile, fromProfile] })
  })

  it('serie bez profilu to błąd, a stary leg nie odpowiada za nowy', () => {
    const { ask } = start()
    const state: LegState = { thrower: 0, scores: [40, 40], remaining: 40, darts: 3 }
    expect(ask({ type: 'view', state })).toMatchObject({ type: 'error', message: 'leg nie jest przygotowany' })
    ask({ type: 'prepare', players: [author, author] })
    expect(ask({ type: 'view', state }).type).toBe('view')
    const few = seriesOf('T20', Array<Dart>(14).fill([1, 100]))
    const spread = SERIES_CASES.find(({ name }) => name === 'piętnaście celów po jednej lotce')!.series
    for (const series of [[], [few], spread]) {
      expect(ask({ type: 'prepare', players: [author, { series }] })).toMatchObject({ type: 'error', message: 'gracz 2 nie ma jeszcze profilu do gry' })
      expect(ask({ type: 'view', state })).toMatchObject({ type: 'error', message: 'leg nie jest przygotowany' })
    }
  })
})
