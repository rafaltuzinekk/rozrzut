import { beforeEach, describe, expect, it } from 'vitest'
import { seriesOf } from '../profileCases'
import { type AimingState, type AimingWorker, createAiming } from './aiming'
import type { AimingReply, AimingRequest } from './aimingEngine'
import type { Series } from './throws'

/** Worker, który zapisuje pytania, a odpowiada dopiero wtedy, gdy każe mu test. */
class FakeWorker implements AimingWorker {
  onmessage: AimingWorker['onmessage'] = null
  onerror: AimingWorker['onerror'] = null
  sent: AimingRequest[] = []
  terminated = false
  postMessage(message: AimingRequest) {
    this.sent.push(message)
  }
  terminate() {
    this.terminated = true
  }
  answer(message: object) {
    this.onmessage?.call(this as unknown as Worker, { data: message as AimingReply } as MessageEvent)
  }
  /** Odpowiada na ostatnie pytanie gotową mapą. */
  finish(score = (this.sent.at(-1) as { score: number }).score) {
    const { type, id } = this.sent.at(-1)!
    const advice = { score }
    if (type === 'score') this.answer({ type: 'advice', id, advice })
    else this.answer({ type: 'outcome', id, outcome: { status: 'ready', advice } })
  }
}

let workers: FakeWorker[]
let states: AimingState[]
const last = () => states.at(-1)
const shownScore = () => {
  const state = last()
  return state?.status === 'ready' ? state.advice.score : state?.status
}
const create = () =>
  createAiming(
    (state) => states.push(state),
    () => {
      const worker = new FakeWorker()
      workers.push(worker)
      return worker
    },
  )

const stored = (updated: string, throws = 15): Series => ({
  ...seriesOf('T20', Array.from({ length: throws }, () => [0, 100])),
  updated,
})
const [first, second] = [[stored('2026-12-25T10:00:00.000Z')], [stored('2026-12-25T10:01:00.000Z', 16)]]

beforeEach(() => {
  workers = []
  states = []
})

describe('obliczenia na żądanie ekranu', () => {
  it('bez żądania nie ma Workera', () => {
    const aiming = create()
    aiming.setScore(40)
    aiming.stop()
    expect([workers, states]).toEqual([[], []])
  })

  it('najpierw podaje profil, potem mapę', () => {
    create().request(first, 501)
    expect(last()).toEqual({ status: 'computing', estimate: null })
    const [{ id }] = workers[0].sent
    workers[0].answer({ type: 'estimate', id, estimate: { n: 15 } })
    expect(last()).toEqual({ status: 'computing', estimate: { n: 15 } })
    workers[0].finish()
    expect(shownScore()).toBe(501)
  })

  it('nowa lotka w trakcie liczenia przerywa poprzednie, a spóźniona odpowiedź przepada', () => {
    const aiming = create()
    aiming.request(first, 501)
    const { onmessage } = workers[0]
    aiming.request(second, 501)
    expect(workers).toHaveLength(2)
    expect(workers[0].terminated).toBe(true)
    // Wiadomość, która była już w drodze.
    const late = { type: 'outcome', id: workers[0].sent[0].id, outcome: { status: 'empty' } }
    onmessage!.call(workers[0] as unknown as Worker, { data: late } as MessageEvent)
    expect(last()).toEqual({ status: 'computing', estimate: null })
    workers[1].finish()
    expect(shownScore()).toBe(501)
  })

  it('po skończonym liczeniu nowa lotka korzysta z tego samego Workera', () => {
    const aiming = create()
    aiming.request(first, 501)
    workers[0].finish()
    aiming.request(second, 501)
    expect(workers).toHaveLength(1)
    expect(workers[0].sent.map(({ type }) => type)).toEqual(['series', 'series'])
  })

  it('te same serie odczytane z bazy jeszcze raz nie liczą się od nowa', () => {
    const aiming = create()
    aiming.request(first, 501)
    aiming.request(structuredClone(first), 501)
    expect(workers[0].sent).toHaveLength(1)
    workers[0].finish()
    aiming.request(structuredClone(first), 501)
    expect(workers[0].sent).toHaveLength(1)
    expect(shownScore()).toBe(501)
    aiming.request(structuredClone(first), 40)
    expect(workers[0].sent.at(-1)).toMatchObject({ type: 'score', score: 40 })
  })

  it('zmiana wyniku w trakcie liczenia czeka i liczy się tylko ostatnia', () => {
    const aiming = create()
    aiming.request(first, 501)
    for (const score of [170, 100, 40]) aiming.setScore(score)
    expect(workers[0].sent).toHaveLength(1)
    workers[0].finish()
    // Mapa dla 501 jest już nieaktualna, więc jej nie pokazujemy.
    expect(last()).toEqual({ status: 'computing', estimate: null })
    expect(workers[0].sent.slice(1)).toMatchObject([{ type: 'score', score: 40 }])
    aiming.setScore(32)
    aiming.setScore(16)
    workers[0].finish()
    expect(workers[0].sent.slice(2)).toMatchObject([{ type: 'score', score: 16 }])
    workers[0].finish()
    expect(shownScore()).toBe(16)
    expect(workers).toHaveLength(1)
  })

  it('wyjście z ekranu przerywa liczenie, ale gotowy wynik zostaje', () => {
    const aiming = create()
    aiming.request(first, 501)
    aiming.stop()
    expect(workers[0].terminated).toBe(true)
    aiming.request(first, 501)
    expect(workers).toHaveLength(2)
    workers[1].finish()
    aiming.stop()
    expect(workers[1].terminated).toBe(false)
    aiming.request(first, 501)
    expect(workers[1].sent).toHaveLength(1)
  })

  it('wyjście z ekranu zaraz po zmianie wyniku zostawia gotowy profil i mapę', () => {
    const aiming = create()
    aiming.request(first, 501)
    workers[0].finish()
    aiming.setScore(40)
    aiming.stop()
    expect(workers[0].terminated).toBe(false)
    // Powrót przed odpowiedzią: czekamy na tę samą zmianę, bez liczenia od nowa.
    aiming.request(first, 40)
    expect(workers).toHaveLength(1)
    expect(workers[0].sent.map(({ type }) => type)).toEqual(['series', 'score'])
    workers[0].finish()
    expect(shownScore()).toBe(40)
  })

  it('podaje stan bez mapy, a zmiana wyniku nic wtedy nie liczy', () => {
    const aiming = create()
    aiming.request(first, 501)
    const [{ id }] = workers[0].sent
    workers[0].answer({ type: 'outcome', id, outcome: { status: 'few', missing: 3 } })
    expect(last()).toMatchObject({ status: 'few', missing: 3 })
    aiming.setScore(40)
    expect(workers[0].sent).toHaveLength(1)
    // Powrót na ekran też nic nie liczy.
    aiming.request(structuredClone(first), 40)
    expect(workers[0].sent).toHaveLength(1)
    expect(last()).toMatchObject({ status: 'few', missing: 3 })
  })

  it('po błędzie następne żądanie zaczyna od nowa', () => {
    const aiming = create()
    aiming.request(first, 501)
    workers[0].onerror!.call(workers[0] as unknown as Worker, { message: 'awaria' } as ErrorEvent)
    expect(last()).toEqual({ status: 'error', message: 'awaria' })
    aiming.request(first, 501)
    workers[1].answer({ type: 'error', id: workers[1].sent[0].id, message: 'nie zbiegło się' })
    expect(last()).toEqual({ status: 'error', message: 'nie zbiegło się' })
    expect(workers[1].terminated).toBe(true)
  })

  it('błąd mapy nie zabiera policzonego profilu', () => {
    const aiming = create()
    aiming.request(first, 501)
    const [{ id }] = workers[0].sent
    workers[0].answer({ type: 'estimate', id, estimate: { n: 15 } })
    workers[0].answer({ type: 'error', id, message: 'brak pamięci' })
    expect(last()).toEqual({ status: 'error', message: 'brak pamięci', estimate: { n: 15 } })

    // Po gotowej mapie profil jest w wyniku, a nie w osobnej wiadomości.
    aiming.request(first, 501)
    const again = workers[1].sent[0]
    workers[1].answer({ type: 'outcome', id: again.id, outcome: { status: 'ready', estimate: { n: 15 }, advice: { score: 501 } } })
    aiming.setScore(40)
    workers[1].answer({ type: 'error', id: workers[1].sent[1].id, message: 'brak pamięci' })
    expect(last()).toEqual({ status: 'error', message: 'brak pamięci', estimate: { n: 15 } })

    // Profil innych rzutów nie zostaje na ekranie.
    aiming.request(second, 501)
    workers[2].answer({ type: 'error', id: workers[2].sent[0].id, message: 'brak pamięci' })
    expect(last()).toEqual({ status: 'error', message: 'brak pamięci' })
  })
})

describe('dotknięte miejsce', () => {
  it('dostaje wartość, a po zmianie wyniku null', async () => {
    const aiming = create()
    expect(await aiming.placeAt([0, 0])).toBeNull()
    aiming.request(first, 40)
    workers[0].finish()
    const found = aiming.placeAt([1, 2])
    const { id } = workers[0].sent.at(-1)!
    expect(workers[0].sent.at(-1)).toMatchObject({ type: 'place', score: 40, point: [1, 2] })
    workers[0].answer({ type: 'place', id, place: { name: 'DB' } })
    expect(await found).toEqual({ name: 'DB' })
    const outside = aiming.placeAt([300, 0])
    workers[0].answer({ type: 'error', id: workers[0].sent.at(-1)!.id, message: 'punkt poza tarczą' })
    expect(await outside).toBeNull()
    expect(shownScore()).toBe(40)
    const outdated = aiming.placeAt([1, 2])
    aiming.setScore(32)
    expect(await outdated).toBeNull()
    workers[0].finish()
    expect(shownScore()).toBe(32)
  })
})
