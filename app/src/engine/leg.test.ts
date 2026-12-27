import { beforeEach, describe, expect, it } from 'vitest'
import { createLeg, type LegWorker } from './leg'
import type { LegReply, LegRequest, LegState, PlayerInput } from './legEngine'

/** Worker, który zapisuje pytania, a odpowiada dopiero wtedy, gdy każe mu test. */
class FakeWorker implements LegWorker {
  onmessage: LegWorker['onmessage'] = null
  onerror: LegWorker['onerror'] = null
  sent: LegRequest[] = []
  terminated = false
  postMessage(message: LegRequest) {
    this.sent.push(message)
  }
  terminate() {
    this.terminated = true
  }
  /** Odpowiada na pytanie o tym numerze w kolejności. */
  answer(index: number, message: object, to = this.onmessage) {
    to?.call(this as unknown as Worker, { data: { id: this.sent[index].id, ...message } as LegReply } as MessageEvent)
  }
}

let workers: FakeWorker[]
const create = () =>
  createLeg(() => {
    workers.push(new FakeWorker())
    return workers.at(-1)!
  })
const players: [PlayerInput, PlayerInput] = [{ series: [] }, { series: [] }]
const state = (remaining: number): LegState => ({ thrower: 0, scores: [40, 40], remaining, darts: 2 })
const result = { profiles: ['a', 'b'], milliseconds: [{ strategy: 1 }] }
const [prepared, view] = [{ type: 'prepared', ...result }, (finish: number) => ({ type: 'view', view: { finish } })]

beforeEach(() => {
  workers = []
})

describe('przygotowanie lega', () => {
  it('Worker powstaje dopiero przy przygotowaniu i odpowiada po każdej lotce', async () => {
    const leg = create()
    expect(workers).toHaveLength(0)
    const ready = leg.prepare(players)
    workers[0].answer(0, prepared)
    expect(await ready).toEqual(result)
    for (const [i, finish] of [0.3, 0.2].entries()) {
      const found = leg.view(state(40 - i))
      expect(workers[0].sent.at(-1)).toMatchObject({ type: 'view', state: state(40 - i) })
      workers[0].answer(i + 1, view(finish))
      expect(await found).toEqual({ finish })
    }
    expect(workers).toHaveLength(1)
  })

  it('pytanie zadane w trakcie przygotowania czeka na swoją kolej', async () => {
    const leg = create()
    const ready = leg.prepare(players)
    const found = leg.view(state(40))
    workers[0].answer(0, prepared)
    workers[0].answer(1, view(0.3))
    expect(await ready).toEqual(result)
    expect(await found).toEqual({ finish: 0.3 })
  })

  it('nowe przygotowanie w trakcie poprzedniego zaczyna w nowym Workerze', async () => {
    const leg = create()
    const [old, asked] = [leg.prepare(players), leg.view(state(40))]
    const { onmessage } = workers[0]
    const ready = leg.prepare(players)
    expect(await old).toBeNull()
    expect(await asked).toBeNull()
    expect(workers[0].terminated).toBe(true)
    // Wiadomość, która była już w drodze.
    workers[0].answer(0, prepared, onmessage)
    workers[1].answer(0, prepared)
    expect(await ready).toEqual(result)
    // Po skończonym przygotowaniu następne korzysta z tego samego Workera.
    void leg.prepare(players)
    expect(workers).toHaveLength(2)
  })

  it('spóźniona odpowiedź na poprzednią lotkę przepada', async () => {
    const leg = create()
    void leg.prepare(players)
    workers[0].answer(0, prepared)
    const [first, second] = [leg.view(state(40)), leg.view(state(20))]
    expect(await first).toBeNull()
    workers[0].answer(1, view(0.1))
    workers[0].answer(2, view(0.2))
    expect(await second).toEqual({ finish: 0.2 })
  })

  it('pytanie bez przygotowania i po zamknięciu to błąd', async () => {
    const leg = create()
    await expect(leg.view(state(40))).rejects.toThrow('leg nie jest przygotowany')
    const ready = leg.prepare(players)
    leg.dispose()
    expect(await ready).toBeNull()
    expect(workers[0].terminated).toBe(true)
    await expect(leg.view(state(40))).rejects.toThrow('leg nie jest przygotowany')
  })

  it('błąd obliczeń nie kończy Workera, a błąd Workera tak', async () => {
    const leg = create()
    void leg.prepare(players)
    workers[0].answer(0, prepared)
    const wrong = leg.view(state(1))
    workers[0].answer(1, { type: 'error', message: 'do tego stanu nie da się dojść' })
    await expect(wrong).rejects.toThrow('nie da się dojść')
    const found = leg.view(state(40))
    expect(workers[0].terminated).toBe(false)
    workers[0].onerror!.call(workers[0] as unknown as Worker, { message: 'awaria' } as ErrorEvent)
    await expect(found).rejects.toThrow('awaria')
    expect(workers[0].terminated).toBe(true)
    void leg.prepare(players)
    expect(workers).toHaveLength(2)
  })
})
