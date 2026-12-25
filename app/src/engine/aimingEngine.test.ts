import { describe, expect, it } from 'vitest'
import { type Dart, SERIES_CASES, seriesOf } from '../profileCases'
import { adviceFor, prepareMap } from './aimMap'
import { type AimingReply, createEngine, type Outcome } from './aimingEngine'
import { mapTargets, stageOf } from './estimate'
import { bestStrategy } from './strategy'
import type { Series } from './throws'

const named = (name: string) => SERIES_CASES.find((item) => item.name === name)!.series

function outcomeFor(series: readonly Series[], score = 501): { outcome: Outcome; replies: AimingReply[] } {
  const replies: AimingReply[] = []
  createEngine((message) => replies.push(message))({ type: 'series', id: 7, series, score })
  const last = replies.at(-1)!
  if (last.type !== 'outcome') throw new Error(`zamiast wyniku: ${JSON.stringify(last)}`)
  return { outcome: last.outcome, replies }
}

describe('stany bez mapy', () => {
  it('empty: brak serii, same odbite albo same pudła', () => {
    expect(outcomeFor([]).outcome.status).toBe('empty')
    expect(outcomeFor(named('same odbite')).outcome).toMatchObject({ status: 'empty', estimate: { bounced: 3 } })
    const misses = outcomeFor([seriesOf('D3', Array<Dart>(20).fill('0'))]).outcome
    expect(misses).toMatchObject({ status: 'empty', estimate: { n: 0, censored: 20 } })
  })

  it('few: od 1 do 14 lotek, także bez rozrzutu', () => {
    expect(outcomeFor(named('jedna lotka')).outcome).toMatchObject({ status: 'few', missing: 14 })
    const singles = named('piętnaście celów po jednej lotce').slice(0, 14)
    const found = outcomeFor(singles).outcome
    expect(found).toMatchObject({ status: 'few', missing: 1, estimate: { n: 14, shared: null } })
    // Profil, który da się policzyć, jest także przed 15 lotkami.
    const nine = outcomeFor(named('same pudła w jednym celu')).outcome
    expect(nine).toMatchObject({ status: 'few', missing: 6 })
    expect(nine.estimate.shared).not.toBeNull()
  })

  it('noSpread: od 15 lotek, gdy żaden cel nie ma dwóch', () => {
    expect(outcomeFor(named('piętnaście celów po jednej lotce')).outcome).toMatchObject({
      status: 'noSpread',
      estimate: { n: 15 },
    })
  })

  it('narrow: rozrzut za mały na mapę', () => {
    const point = outcomeFor([seriesOf('T20', Array<Dart>(18).fill([3.1, 101.4]))]).outcome
    expect(point).toMatchObject({ status: 'narrow', stage: 'initial', smallest: 0 })
    expect(point.estimate.shared).not.toBeNull()
  })
})

describe('gotowa mapa', () => {
  it('bez żadnego przedziału nadal jest cel i mapa, z ostrzeżeniem', () => {
    const { outcome, replies } = outcomeFor(named('pięć celów po jednym podejściu'), 40)
    expect(replies.map(({ type }) => type)).toEqual(['estimate', 'outcome'])
    expect(replies.every(({ id }) => id === 7)).toBe(true)
    if (outcome.status !== 'ready') throw new Error(outcome.status)
    expect(outcome.stage).toBe('initial')
    expect(outcome.estimate.sharedCi).toBeNull()
    expect(outcome.estimate.warnings).toContainEqual({ code: 'noIntervals' })
    expect(outcome.advice).toMatchObject({ score: 40, kind: 'visits' })
    expect(outcome.advice.best.value).toBeGreaterThan(1)
    expect(outcome.advice.map.some((value) => value > outcome.advice.best.value)).toBe(true)
  })

  it('strategia i mapa biorą profil ostrożny, a nie sam pomiar', () => {
    // 18 lotek w T20, które znoszą o ok. 25 mm w prawo i 20 mm w dół.
    const darts = Array.from({ length: 18 }, (_, i): Dart => [
      Math.round(250 + 150 * Math.sin(5 * i)) / 10,
      Math.round(830 + 220 * Math.cos(3 * i)) / 10,
    ])
    const series = [seriesOf('T20', darts)]
    const { estimate } = outcomeFor(series).outcome
    const targets = mapTargets(estimate)
    const [cautious, measured] = [estimate.cautious!, estimate.shared!].map((profile) =>
      prepareMap(profile, targets, bestStrategy(profile, targets)),
    )
    for (const score of [40, 501]) {
      const { outcome } = outcomeFor(series, score)
      if (outcome.status !== 'ready') throw new Error(outcome.status)
      const { best } = outcome.advice
      expect(best).toEqual(adviceFor(cautious, score).best)
      // Sam pomiar dałby tu inny cel i inną wartość, więc zamiana profili nie przejdzie niezauważona.
      const other = adviceFor(measured, score).best
      expect(best.point).not.toEqual(other.point)
      expect(Math.abs(best.value - other.value)).toBeGreaterThan(0.005)
    }
  })

  it('zmienia wynik i podaje wartość w miejscu bez liczenia profilu od nowa', () => {
    const replies: AimingReply[] = []
    const handle = createEngine((message) => replies.push(message))
    handle({ type: 'series', id: 1, series: named('dwa cele z pudłami i odbitymi'), score: 501 })
    replies.length = 0
    handle({ type: 'score', id: 2, score: 32 })
    handle({ type: 'place', id: 3, score: 32, point: [0, 200] })
    expect(replies).toMatchObject([
      { type: 'advice', id: 2, advice: { score: 32, simple: { name: 'D16' } } },
      { type: 'place', id: 3, place: { point: [0, 200], name: 'D20' } },
    ])
    handle({ type: 'score', id: 4, score: 1 })
    expect(replies.at(-1)).toMatchObject({ type: 'error', id: 4 })
    // Po rzutach bez mapy stara mapa nie odpowiada za nowe.
    handle({ type: 'series', id: 5, series: [], score: 32 })
    handle({ type: 'score', id: 6, score: 32 })
    expect(replies.at(-1)).toMatchObject({ type: 'error', id: 6, message: 'nie ma jeszcze mapy' })
  })
})

it('etap profilu zależy od liczby lotek', () => {
  expect([0, 14, 15, 29, 30, 98, 99, 700].map(stageOf)).toEqual([
    null, null, 'initial', 'initial', 'basic', 'basic', 'full', 'full',
  ])
})
