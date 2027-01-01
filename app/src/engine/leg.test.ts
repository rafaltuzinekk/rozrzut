import { beforeEach, describe, expect, it } from 'vitest'
import { createLeg, createLegs, type LegWorker } from './leg'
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
    const { id } = this.sent[index] as { id: number }
    to?.call(this as unknown as Worker, { data: { id, ...message } as LegReply } as MessageEvent)
  }
  /** Odpowiada na ostatnie pytanie. */
  reply(message: object) {
    this.answer(this.sent.length - 1, message)
  }
  crash() {
    this.onerror!.call(this as unknown as Worker, { message: 'awaria' } as ErrorEvent)
  }
}

let workers: FakeWorker[]
const start = () => {
  workers.push(new FakeWorker())
  return workers.at(-1)!
}
const player = (id: string): PlayerInput => ({ series: [{ id, target: 'T20', updated: null, throws: [] }] })
const [ann, bob, cat, dan] = ['ann', 'bob', 'cat', 'dan'].map(player)
const state = (remaining: number): LegState => ({ thrower: 0, scores: [40, 40], remaining, darts: 2 })
const prepared = (number: number, timing: object | null = { strategy: number }) => ({
  type: 'prepared', player: number, profile: `profil ${number}`, timing,
})
const view = (finish: number) => ({ type: 'view', view: { finish } })
const result = { profiles: ['profil 1', 'profil 2'], milliseconds: [{ strategy: 1 }, { strategy: 2 }] }
/** Kogo dotyczą kolejne pytania Workera. */
const asked = () =>
  workers.at(-1)!.sent.map((message) =>
    message.type === 'prepare' ? [ann, bob, cat, dan].indexOf(message.player) : message.type === 'view' ? message.players : message,
  )

beforeEach(() => {
  workers = []
})

describe('przygotowanie lega', () => {
  it('Worker powstaje dopiero przy przygotowaniu i odpowiada po każdej lotce', async () => {
    const leg = createLeg(start)
    expect(workers).toHaveLength(0)
    const ready = leg.prepare([ann, bob])
    workers[0].reply(prepared(1))
    workers[0].reply(prepared(2))
    expect(await ready).toEqual(result)
    for (const [i, finish] of [0.3, 0.2].entries()) {
      const found = leg.view(state(40 - i))
      expect(workers[0].sent.at(-1)).toMatchObject({ type: 'view', players: [1, 2], state: state(40 - i) })
      workers[0].reply(view(finish))
      expect(await found).toEqual({ finish })
    }
    expect(workers).toHaveLength(1)
  })

  it('pytanie zadane w trakcie przygotowania czeka na swoją kolej', async () => {
    const leg = createLeg(start)
    const ready = leg.prepare([ann, bob])
    const found = leg.view(state(40))
    workers[0].reply(prepared(1))
    workers[0].reply(prepared(2))
    expect(await ready).toEqual(result)
    workers[0].reply(view(0.3))
    expect(await found).toEqual({ finish: 0.3 })
  })

  it('nowe przygotowanie w trakcie poprzedniego czeka w kolejce, a Worker zostaje', async () => {
    const leg = createLeg(start)
    const [old, question] = [leg.prepare([ann, bob]), leg.view(state(40))]
    const ready = leg.prepare([cat, dan])
    expect(await old).toBeNull()
    expect(await question).toBeNull()
    // Bob był tylko w kolejce, więc się nie liczy. Ann już się liczyła i nikt jej nie przerywa.
    expect(asked()).toEqual([0])
    workers[0].reply(prepared(1))
    expect(asked()).toEqual([0, 2])
    workers[0].reply(prepared(2))
    workers[0].reply(prepared(3))
    expect(await ready).toMatchObject({ profiles: ['profil 2', 'profil 3'] })
    expect(asked()).toEqual([0, 2, 3])
    expect(workers).toHaveLength(1)
    expect(workers[0].terminated).toBe(false)
  })

  it('duch to ten sam obiekt, więc pytamy o niego raz, a gracz z pamięci nie ma czasu', async () => {
    const leg = createLeg(start)
    const ghost = leg.prepare([ann, ann])
    workers[0].reply(prepared(1))
    expect(await ghost).toEqual({ profiles: ['profil 1', 'profil 1'], milliseconds: [{ strategy: 1 }] })
    void leg.view(state(40))
    expect(asked()).toEqual([0, [1, 1]])
    const known = leg.prepare([ann, bob])
    workers[0].reply(prepared(1, null))
    workers[0].reply(prepared(2))
    expect(await known).toMatchObject({ milliseconds: [{ strategy: 2 }] })
  })

  it('spóźniona odpowiedź na poprzednią lotkę przepada', async () => {
    const leg = createLeg(start)
    void leg.prepare([ann, ann])
    workers[0].reply(prepared(1))
    const [first, second] = [leg.view(state(40)), leg.view(state(20))]
    expect(await first).toBeNull()
    workers[0].answer(1, view(0.1))
    workers[0].answer(2, view(0.2))
    expect(await second).toEqual({ finish: 0.2 })
  })

  it('pytanie bez przygotowania i po zamknięciu to błąd', async () => {
    const leg = createLeg(start)
    await expect(leg.view(state(40))).rejects.toThrow('leg nie jest przygotowany')
    const ready = leg.prepare([ann, bob])
    leg.dispose()
    expect(await ready).toBeNull()
    expect(workers[0].terminated).toBe(true)
    await expect(leg.view(state(40))).rejects.toThrow('leg nie jest przygotowany')
  })

  it('gracz bez profilu odrzuca przygotowanie i czekające pytanie, a następne przygotowanie działa', async () => {
    const leg = createLeg(start)
    const [ready, question] = [leg.prepare([ann, bob]), leg.view(state(40))]
    workers[0].reply(prepared(1))
    workers[0].reply({ type: 'error', message: 'gracz nie ma jeszcze profilu do gry' })
    await expect(ready).rejects.toThrow('nie ma jeszcze profilu')
    await expect(question).rejects.toThrow('leg nie jest przygotowany')
    const next = leg.prepare([ann, cat])
    workers[0].reply(prepared(1, null))
    workers[0].reply(prepared(2))
    expect(await next).toMatchObject({ profiles: ['profil 1', 'profil 2'] })
  })

  it('błąd obliczeń nie kończy Workera, a błąd Workera tak', async () => {
    const leg = createLeg(start)
    void leg.prepare([ann, ann])
    workers[0].reply(prepared(1))
    const wrong = leg.view(state(1))
    workers[0].reply({ type: 'error', message: 'do tego stanu nie da się dojść' })
    await expect(wrong).rejects.toThrow('nie da się dojść')
    const found = leg.view(state(40))
    expect(workers[0].terminated).toBe(false)
    workers[0].crash()
    await expect(found).rejects.toThrow('awaria')
    expect(workers[0].terminated).toBe(true)
    void leg.prepare([ann, ann])
    expect(workers).toHaveLength(2)
  })
})

describe('zmiana celu', () => {
  const choices = (name: string) => ({ type: 'choices', choices: [{ name, gain: 0 }] })
  async function ready() {
    const leg = createLeg(start)
    void leg.prepare([ann, bob])
    workers[0].reply(prepared(1))
    workers[0].reply(prepared(2))
    return leg
  }

  it('wybrany cel idzie razem z pytaniem o widok', async () => {
    const leg = await ready()
    void leg.view(state(40), { name: 'T20', instead: 'T19' })
    expect(workers[0].sent.at(-1)).toMatchObject({ type: 'view', players: [1, 2], state: state(40), aim: { name: 'T20', instead: 'T19' } })
  })

  it('lista i widok nie odwołują się nawzajem, a nowa lista zastępuje poprzednią', async () => {
    const leg = await ready()
    const [found, old, last] = [leg.view(state(40)), leg.choices(state(40)), leg.choices(state(20))]
    expect(workers[0].sent.at(-1)).toMatchObject({ type: 'choices', players: [1, 2], state: state(20) })
    expect(await old).toBeNull()
    workers[0].answer(3, choices('T5'))
    workers[0].answer(4, choices('T7'))
    workers[0].answer(2, view(0.3))
    expect(await last).toEqual([{ name: 'T7', gain: 0 }])
    expect(await found).toEqual({ finish: 0.3 })
  })

  it('lista bez przygotowania, po błędzie i po awarii', async () => {
    await expect(createLeg(start).choices(state(40))).rejects.toThrow('leg nie jest przygotowany')
    const leg = await ready()
    const wrong = leg.choices(state(1))
    workers[0].reply({ type: 'error', message: 'do tego stanu nie da się dojść' })
    await expect(wrong).rejects.toThrow('nie da się dojść')
    const found = leg.choices(state(40))
    workers[0].crash()
    await expect(found).rejects.toThrow('awaria')
  })

  it('zamknięcie gry kończy czekającą listę', async () => {
    const leg = await ready()
    const found = leg.choices(state(40))
    leg.dispose()
    expect(await found).toBeNull()
  })
})

describe('leg i wybór rywala w jednym Workerze', () => {
  it('każdy pyta o swoją parę i nie rusza cudzej', async () => {
    const { game, lineup } = createLegs(start)
    void game.prepare([ann, bob])
    workers[0].reply(prepared(1))
    workers[0].reply(prepared(2))
    const choice = lineup.prepare([ann, cat])
    // Drugi gracz jeszcze się liczy, a leg już odpowiada za swoją parę.
    workers[0].reply(prepared(1, null))
    const [mine, theirs] = [game.view(state(40)), lineup.view(state(20))]
    expect(asked()).toEqual([0, 1, 0, 2, [1, 2]])
    workers[0].answer(4, view(0.4))
    expect(await mine).toEqual({ finish: 0.4 })
    workers[0].answer(3, prepared(3))
    expect(await choice).toMatchObject({ profiles: ['profil 1', 'profil 3'] })
    expect(asked().at(-1)).toEqual([1, 3])
    workers[0].reply(view(0.2))
    expect(await theirs).toEqual({ finish: 0.2 })
    expect(workers).toHaveLength(1)
  })

  it('zmiana wyboru nie rusza przygotowania lega, a leg ma pierwszeństwo w kolejce', async () => {
    const { game, lineup } = createLegs(start)
    const first = lineup.prepare([ann, cat])
    const leg = game.prepare([ann, bob])
    const second = lineup.prepare([ann, dan])
    expect(await first).toBeNull()
    for (const number of [1, 1, 2, 1, 3]) workers[0].reply(prepared(number))
    expect(asked()).toEqual([0, 0, 1, 0, 3])
    expect(await leg).toMatchObject({ profiles: ['profil 1', 'profil 2'] })
    expect(await second).toMatchObject({ profiles: ['profil 1', 'profil 3'] })
  })

  it('zamknięcie jednego zwalnia tylko jego, a Worker kończy się po obu', async () => {
    const { game, lineup } = createLegs(start)
    void game.prepare([ann, ann])
    workers[0].reply(prepared(1))
    const choice = lineup.prepare([ann, bob])
    lineup.dispose()
    expect(await choice).toBeNull()
    expect(workers[0].terminated).toBe(false)
    // Bob wypadł z kolejki.
    workers[0].reply(prepared(1, null))
    expect(asked()).toEqual([0, 0])
    const found = game.view(state(40))
    workers[0].reply(view(0.4))
    expect(await found).toEqual({ finish: 0.4 })
    game.dispose()
    expect(workers[0].terminated).toBe(true)
  })

  it('awaria unieważnia obie pary, a przygotowanie startuje w nowym Workerze', async () => {
    const { game, lineup } = createLegs(start)
    void game.prepare([ann, ann])
    workers[0].reply(prepared(1))
    const choice = lineup.prepare([ann, bob])
    workers[0].crash()
    await expect(choice).rejects.toThrow('awaria')
    await expect(game.view(state(40))).rejects.toThrow('leg nie jest przygotowany')
    const again = game.prepare([ann, ann])
    workers[1].reply(prepared(1))
    expect(await again).toMatchObject({ profiles: ['profil 1', 'profil 1'] })
  })
})

describe('pamięć Workera', () => {
  const forgotten = () => asked().filter((one) => typeof one === 'object' && 'type' in one)

  it('zostają gracze obu par i 2 ostatnio używani', async () => {
    const { game, lineup } = createLegs(start)
    void game.prepare([ann, bob])
    workers[0].reply(prepared(1))
    workers[0].reply(prepared(2))
    for (const number of [3, 4, 5]) {
      const choice = lineup.prepare([ann, player(String(number))])
      workers[0].reply(prepared(1, null))
      workers[0].reply(prepared(number))
      await choice
    }
    // Wybór ma parę 1 i 5, leg 1 i 2, a 3 i 4 to dwaj ostatnio używani.
    expect(forgotten()).toEqual([])
    const last = lineup.prepare([ann, player('6')])
    workers[0].reply(prepared(1, null))
    workers[0].reply(prepared(6))
    await last
    expect(forgotten()).toEqual([{ type: 'forget', players: [3] }])
  })

  it('gracza, o którego Worker właśnie dostał pytanie, nie usuwa, zanim przyjdzie odpowiedź', async () => {
    const { game, lineup } = createLegs(start)
    void lineup.prepare([ann, bob])
    workers[0].reply(prepared(1))
    workers[0].reply(prepared(2))
    for (const [a, b] of [[3, 4], [5, 6]]) {
      const choice = lineup.prepare([player(String(a)), player(String(b))])
      workers[0].reply(prepared(a))
      workers[0].reply(prepared(b))
      await choice
    }
    expect(forgotten()).toEqual([{ type: 'forget', players: [1, 2] }])
    const sent = workers[0].sent.length
    void game.prepare([cat, cat])
    lineup.dispose()
    // Gracz 3 mógłby już wypaść, ale pytanie o niego jest w drodze.
    expect(workers[0].sent).toHaveLength(sent + 1)
    workers[0].reply(prepared(3, null))
    expect(forgotten().slice(1)).toEqual([{ type: 'forget', players: [4] }])
  })
})
