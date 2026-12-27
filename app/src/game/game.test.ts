import { beforeEach, describe, expect, it } from 'vitest'
import { targetCenter } from '../engine/board'
import { createLeg, type LegWorker } from '../engine/leg'
import { createLegEngine, type LegReply, type LegRequest, type PlayerProfile } from '../engine/legEngine'
import { PLAYERS } from '../legCases'
import { SERIES_CASES } from '../profileCases'
import { type Mark, markAt, OFF_BOARD } from '../series/marks'
import { createGame, type Game, type GameStore, simulatedMark } from './game'
import { formatLegs, parseLegs } from './legFile'
import { courseOf, LegChangedError, type LegDart, type StoredLeg, withDart, withoutLastDart } from './legs'
import { sampleLeg } from './sampleLegs'
import { levelProfile, simulateDart } from './simulate'
import { LegGoneError, LegOpenError } from './store'

const TOP: Mark = { x: 0, y: 103, segment: 'T20' }
const { series } = SERIES_CASES.find(({ name }) => name === 'dwa cele z pudłami i odbitymi')!

/** Baza w pamięci z tymi samymi regułami. gate pozwala zatrzymać zapis, a fail go popsuć. */
class MemoryStore implements GameStore {
  legs = new Map<string, StoredLeg>()
  fail: Error | null = null
  gate: Promise<void> | null = null
  writes = 0
  private listeners = new Set<() => void>()

  private open = () => [...this.legs.values()].find(({ open }) => open)
  private async write<T>(work: () => T): Promise<T> {
    this.writes += 1
    await this.gate
    if (this.fail) throw this.fail
    return work()
  }
  private stored(id: string): StoredLeg {
    const leg = this.legs.get(id)
    if (!leg) throw new LegGoneError()
    return leg
  }
  readLeg = async (id: string) => this.legs.get(id)
  startLeg = (leg: StoredLeg, replaces: string | null) =>
    this.write(() => {
      const unfinished = this.open()
      if (unfinished && unfinished.id !== replaces) throw new LegOpenError()
      if (unfinished) this.legs.delete(unfinished.id)
      this.legs.set(leg.id, leg)
      return leg
    })
  saveDart = (id: string, index: number, dart: LegDart, seen: string) =>
    this.write(() => {
      const leg = withDart(this.stored(id), index, dart, seen)
      this.legs.set(id, leg)
      return leg
    })
  undoDart = (id: string, index: number, seen: LegDart) =>
    this.write(() => {
      const leg = withoutLastDart(this.stored(id), index, seen, new Date())
      const unfinished = this.open()
      if (unfinished && unfinished.id !== id) throw new LegOpenError()
      this.legs.set(id, leg)
      return leg
    })
  watchLegs = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  /** Zmiana z drugiej karty. */
  announce = () => this.listeners.forEach((listener) => listener())
  get watching() {
    return this.listeners.size
  }
}

/** Czy nowy Worker od początku zatrzymuje odpowiedzi. */
let holdNew = false

/** Prawdziwe obliczenia bez Workera. Ci sami gracze przygotowują się raz na cały plik. */
const engines = new Map<string, { handle: (request: LegRequest) => void; replies: LegReply[]; prepared: LegReply }>()
class EngineWorker implements LegWorker {
  onmessage: LegWorker['onmessage'] = null
  onerror: LegWorker['onerror'] = null
  terminated = false
  /** Odpowiedzi zatrzymane przez test. */
  held: (() => void)[] | null = holdNew ? [] : null
  asked: LegRequest[] = []
  private engine: { handle: (request: LegRequest) => void; replies: LegReply[] } | null = null

  postMessage(request: LegRequest) {
    this.asked.push(request)
    let reply: LegReply
    if (request.type === 'prepare') {
      const key = JSON.stringify([request.players, request.players[0] === request.players[1]])
      if (!engines.has(key)) {
        const replies: LegReply[] = []
        const handle = createLegEngine((message) => replies.push(message))
        handle(request)
        engines.set(key, { handle, replies, prepared: replies.at(-1)! })
      }
      this.engine = engines.get(key)!
      reply = { ...engines.get(key)!.prepared, id: request.id }
    } else {
      this.engine!.handle(request)
      reply = this.engine!.replies.pop()!
    }
    const send = () => {
      if (!this.terminated) this.onmessage?.call(this as unknown as Worker, { data: reply } as MessageEvent)
    }
    if (this.held) this.held.push(send)
    else queueMicrotask(send)
  }
  terminate() {
    this.terminated = true
  }
  release() {
    const waiting = this.held ?? []
    this.held = null
    waiting.forEach((send) => send())
  }
}

let store: MemoryStore
let workers: EngineWorker[]
let seed: number
beforeEach(() => {
  store = new MemoryStore()
  workers = []
  seed = 7
  holdNew = false
})

function newGame(): Game {
  let clock = Date.UTC(2026, 11, 27, 18)
  return createGame({
    store,
    leg: createLeg(() => {
      workers.push(new EngineWorker())
      return workers.at(-1)!
    }),
    now: () => new Date((clock += 1000)),
    newId: () => `leg-${store.legs.size}`,
    newSeed: () => seed,
  })
}

/** Leg autora na wskazanym etapie, tak jakby właśnie wrócił po ponownym otwarciu aplikacji. */
const saved = (starts: StoredLeg['starts'] = 'player', profile: PlayerProfile = PLAYERS.author): StoredLeg => ({
  id: 'leg', start: '2026-12-27T17:00:00.000Z', updated: '2026-12-27T17:00:00.000Z', starts,
  rival: { kind: 'level', sd: 20 }, darts: [], play: { seed, profile }, open: 1,
})
async function resumed(leg = saved()): Promise<Game> {
  store.legs.set(leg.id, leg)
  const game = newGame()
  await game.resume(leg)
  await settled(game)
  return game
}

/** Czeka, aż ekran ma komplet danych. */
async function settled(game: Game): Promise<void> {
  for (let i = 0; i < 1000; i++) {
    const { status, view } = game.state()
    if (status === 'finished' || status === 'failed' || status === 'gone' || view) return
    await null
  }
  throw new Error('gra nie skończyła liczyć')
}

/** Jedna lotka tego, czyja jest kolej. Za gracza też rzuca symulacja, jak w pokazie. */
async function step(game: Game): Promise<void> {
  await settled(game)
  const { leg, position, view } = game.state()
  const done = position!.side === 'player' ? await game.mark(simulatedMark(leg!, position!, view!)) : await game.throwRival()
  expect(done).toBe(true)
}
async function play(game: Game, until = Infinity): Promise<void> {
  while (game.state().status !== 'finished' && game.state().leg!.darts.length < until) {
    await step(game)
    await settled(game)
  }
}
/** Lotki bez chwili zapisu. */
const thrown = (game: Game) => game.state().leg!.darts.map(({ time: _, ...dart }) => dart)
/** Wszystko, co widać, bez chwil. */
const seen = (game: Game) => {
  const { status, position, view, canUndo } = game.state()
  return { status, position, view, canUndo, darts: thrown(game) }
}

describe('nowy leg', () => {
  it('po przygotowaniu zapisuje leg z ziarnem i profilem, a ekran dostaje szansę i cel', async () => {
    const game = newGame()
    expect(game.state().status).toBe('idle')
    const started = game.start({ series, rival: { kind: 'ghost' }, starts: 'player', replaces: null })
    expect(game.state()).toMatchObject({ status: 'preparing', leg: null })
    expect(store.writes).toBe(0)
    expect(await started).toBe(true)
    await settled(game)
    const { status, view, position, canUndo, leg } = game.state()
    expect(status).toBe('playing')
    expect(position).toMatchObject({ side: 'player', remaining: 501, darts: 3 })
    expect(view!.chances[0]).toBeGreaterThan(0.5)
    expect(view!.route).toHaveLength(1)
    expect(canUndo).toBe(false)
    expect(store.legs.get(leg!.id)).toBe(leg)
    expect(leg).toMatchObject({ open: 1, darts: [], starts: 'player', rival: { kind: 'ghost' }, play: { seed: 7 } })
    expect(leg!.play!.profile.shared.cov).toHaveLength(3)
  })

  it('bez profilu nie rusza niedokończonego lega', async () => {
    store.legs.set('stary', { ...saved(), id: 'stary' })
    const game = newGame()
    const started = game.start({ series: [], rival: { kind: 'level', sd: 20 }, starts: 'player', replaces: 'stary' })
    await expect(started).rejects.toThrow('nie ma jeszcze profilu')
    expect(game.state().status).toBe('idle')
    expect([...store.legs.keys()]).toEqual(['stary'])
    expect(workers[0].terminated).toBe(true)
  })

  it('niedokończonego lega usuwa tylko za zgodą', async () => {
    store.legs.set('stary', { ...saved(), id: 'stary' })
    const setup = { series, rival: { kind: 'level', sd: 20 }, starts: 'rival' } as const
    await expect(newGame().start({ ...setup, replaces: null })).rejects.toThrow(LegOpenError)
    expect([...store.legs.keys()]).toEqual(['stary'])
    const game = newGame()
    expect(await game.start({ ...setup, replaces: 'stary' })).toBe(true)
    expect([...store.legs.keys()]).toEqual([game.state().leg!.id])
    expect(game.state().position!.side).toBe('rival')
  })
})

describe('podwójny start', () => {
  it('drugie dotknięcie w trakcie zapisu nie psuje lega z pierwszego', async () => {
    store.legs.set('stary', { ...saved(), id: 'stary' })
    let open = () => {}
    store.gate = new Promise((resolve) => (open = resolve))
    const game = newGame()
    const setup = { series, rival: { kind: 'level', sd: 20 }, starts: 'player', replaces: 'stary' } as const
    const first = game.start(setup)
    await expect.poll(() => store.writes).toBe(1)
    const second = game.start(setup)
    open()
    expect(await Promise.all([first, second])).toEqual([true, false])
    await settled(game)
    expect(game.state().status).toBe('playing')
    expect([...store.legs.keys()]).toEqual([game.state().leg!.id])
    // Następny leg zaczyna się już normalnie.
    expect(await game.start({ ...setup, replaces: game.state().leg!.id })).toBe(true)
  })

  it('po nieudanym zapisie można zacząć jeszcze raz', async () => {
    const game = newGame()
    const setup = { series, rival: { kind: 'level', sd: 20 }, starts: 'player', replaces: null } as const
    store.fail = new Error('zapis')
    await expect(game.start(setup)).rejects.toThrow('zapis')
    store.fail = null
    expect(await game.start(setup)).toBe(true)
  })
})

describe('przebieg', () => {
  it('zapisuje przy lotce cel, szansę i zejście sprzed rzutu', async () => {
    const game = await resumed()
    const { view } = game.state()
    expect(await game.mark(TOP)).toBe(true)
    const [dart] = store.legs.get('leg')!.darts
    expect(dart).toMatchObject({ ...TOP, aim: { name: view!.route[0].name } })
    expect(dart.chance).toBeCloseTo(view!.chances[0], 6)
    expect(dart.finish).toBeCloseTo(view!.finish, 6)
    await settled(game)
    expect(game.state().position).toMatchObject({ remaining: 441, darts: 2 })
  })

  it('rzut za drugą stronę nic nie robi', async () => {
    const game = await resumed()
    expect(await game.throwRival()).toBe(false)
    await play(game, 3)
    expect(await game.mark(TOP)).toBe(false)
    expect(thrown(game)).toHaveLength(3)
  })

  it('dwa szybkie dotknięcia to dwie lotki po kolei', async () => {
    const game = await resumed()
    const marks = [TOP, OFF_BOARD, TOP].map((mark) => game.mark(mark))
    expect(await Promise.all(marks)).toEqual([true, true, true])
    expect(thrown(game).map(({ segment }) => segment)).toEqual(['T20', '0', 'T20'])
    // Czwarte dotknięcie trafia już w kolejkę rywala.
    expect(await game.mark(TOP)).toBe(false)
  })

  it('dwie lotki zaznaczone, gdy Worker jeszcze liczy, mają cel i szansę swojego stanu', async () => {
    // Graczowi zostało 141, więc cel zależy od wyniku.
    const segments = [TOP, TOP, TOP, OFF_BOARD, OFF_BOARD, OFF_BOARD, TOP, TOP, TOP, OFF_BOARD, OFF_BOARD, OFF_BOARD]
    const aim = { name: 'T20', x: 0, y: 103 }
    const darts = segments.map((mark): LegDart => ({ ...mark, time: '2026-12-27T17:00:00.000Z', aim, chance: 0.5, finish: 0 }))
    const marks = [TOP, markAt(targetCenter('T19'))!, OFF_BOARD]

    // Wzór: każda lotka dopiero wtedy, gdy widać cel i szansę.
    const slow = await resumed({ ...saved(), id: 'wzór', darts })
    const expected = []
    for (const mark of marks) {
      const { chances, finish, route } = slow.state().view!
      const [{ name, point }] = route
      expected.push({ name, point, chance: chances[0], finish })
      expect(await slow.mark(mark)).toBe(true)
      await settled(slow)
    }
    expect(expected[1].name).not.toBe(expected[2].name)
    expect(expected[1].chance).not.toBeCloseTo(expected[2].chance, 6)

    const game = await resumed({ ...saved(), darts })
    const worker = workers.at(-1)!
    worker.held = []
    await game.mark(marks[0])
    const waiting = [game.mark(marks[1]), game.mark(marks[2])]
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(game.state().view).toBeNull()
    expect(store.legs.get('leg')!.darts).toHaveLength(13)
    worker.release()
    expect(await Promise.all(waiting)).toEqual([true, true])
    const thrownLate = store.legs.get('leg')!.darts.slice(13)
    expect(thrownLate).toHaveLength(2)
    for (const [i, dart] of thrownLate.entries()) {
      const { name, point, chance, finish } = expected[i + 1]
      expect(dart).toMatchObject({ ...marks[i + 1], aim: { name } })
      expect(dart.aim.x).toBeCloseTo(point[0], 1)
      expect(dart.aim.y).toBeCloseTo(point[1], 1)
      expect(dart.chance).toBeCloseTo(chance, 5)
      expect(dart.finish).toBeCloseTo(finish, 5)
    }
  })

  it('rywal z poziomu rzuca ze swoim rozrzutem i ziarnem lega, a nie z profilem gracza', async () => {
    seed = 12345
    const game = await resumed()
    await play(game, 3)
    for (const dart of [1, 2, 3]) {
      const aim = game.state().view!.route[0].point
      const place = { seed: 12345, side: 'rival', visit: 1, dart } as const
      expect(await game.throwRival()).toBe(true)
      const { x, y, segment } = thrown(game).at(-1)!
      expect({ x, y, segment }).toEqual(simulateDart(levelProfile(20), aim, place))
      expect({ x, y, segment }).not.toEqual(simulateDart(PLAYERS.author, aim, place))
      await settled(game)
    }
  })

  it('leg kończy się wygraną, a potem nikt już nie rzuca', async () => {
    const game = await resumed()
    await play(game)
    expect(game.state()).toMatchObject({ status: 'finished', view: null, canUndo: true })
    expect(game.state().position!.winner).toBeTruthy()
    expect('open' in store.legs.get('leg')!).toBe(false)
    expect(await game.mark(TOP)).toBe(false)
    expect(await game.throwRival()).toBe(false)
  })
})

describe('cofnięcie', () => {
  it.each(['player', 'rival'] as const)('z każdego miejsca wraca poprzedni stan, a rywal rzuca to samo, zaczyna %s', async (starts) => {
    const game = await resumed(saved(starts))
    // Stan przed każdą lotką gracza.
    let before: ReturnType<typeof seen> | null = null
    while (game.state().status !== 'finished') {
      if (game.state().position!.side === 'player') before = seen(game)
      await step(game)
      await settled(game)
      const after = seen(game)
      expect(await game.undo()).toBe(before !== null)
      await settled(game)
      if (!before) continue
      expect(seen(game)).toEqual(before)
      while (thrown(game).length < after.darts.length) await step(game)
      await settled(game)
      expect(seen(game)).toEqual(after)
    }
  })

  it('rywal rzuca to samo także wtedy, gdy gracz trafi gdzie indziej', async () => {
    const game = await resumed()
    await play(game, 6)
    const rival = thrown(game).slice(3)
    await game.undo()
    expect(thrown(game)).toHaveLength(2)
    await game.mark(OFF_BOARD)
    await play(game, 6)
    const hits = (darts: ReturnType<typeof thrown>) => darts.map(({ x, y, segment, aim }) => ({ x, y, segment, aim }))
    expect(hits(thrown(game).slice(3))).toEqual(hits(rival))
    // Szansa gracza jest inna, bo ma inny wynik.
    expect(thrown(game)[3].chance).not.toBe(rival[0].chance)
  })

  it('w trakcie zapisu lotki rywala czeka i usuwa ją razem z resztą', async () => {
    const game = await resumed()
    await play(game, 4)
    let open = () => {}
    store.gate = new Promise((resolve) => (open = resolve))
    const [rival, undone] = [game.throwRival(), game.undo()]
    expect(thrown(game)).toHaveLength(4)
    open()
    expect(await Promise.all([rival, undone])).toEqual([true, true])
    expect(thrown(game)).toHaveLength(2)
    expect(game.state().position!.side).toBe('player')
  })

  it('spóźniona odpowiedź Workera nie wraca na ekran', async () => {
    const game = await resumed()
    await play(game, 1)
    const [worker] = workers
    worker.held = []
    await game.mark(TOP)
    // Pytanie o stan po drugiej lotce wisi, a gracz już ją cofnął.
    expect(game.state().view).toBeNull()
    await game.undo()
    expect(worker.held).toHaveLength(2)
    const late = worker.held.shift()!
    late()
    await new Promise((resolve) => setTimeout(resolve))
    expect(game.state().view).toBeNull()
    worker.release()
    await settled(game)
    expect(worker.asked.at(-1)).toMatchObject({ state: { darts: 2 } })
    expect(await game.mark(OFF_BOARD)).toBe(true)
    expect(thrown(game)).toHaveLength(2)
  })

  it('działa po końcu lega, dopóki nie trwa inny', async () => {
    const game = await resumed()
    await play(game)
    const all = thrown(game)
    expect(await game.undo()).toBe(true)
    await settled(game)
    expect(game.state().status).toBe('playing')
    await play(game)
    expect(thrown(game)).toEqual(all)
    store.legs.set('nowy', { ...saved(), id: 'nowy' })
    await expect(game.undo()).rejects.toThrow(LegOpenError)
    expect(thrown(game)).toEqual(all)
    expect(game.state().status).toBe('finished')
  })
})

describe('przerwany leg', () => {
  it.each(['player', 'rival'] as const)('po każdej lotce wznowiony kończy się tak samo, zaczyna %s', async (starts) => {
    const whole = await resumed(saved(starts))
    await play(whole)
    const all = thrown(whole)
    const complete = whole.state().leg!
    for (let count = 0; count < all.length; count++) {
      const game = await resumed({ ...complete, darts: complete.darts.slice(0, count), open: 1 })
      expect(thrown(game)).toHaveLength(count)
      await play(game)
      expect(thrown(game)).toEqual(all)
    }
  })

  it('wynik widać od razu, a cofnąć można jeszcze w trakcie przygotowania', async () => {
    const whole = await resumed()
    await play(whole, 5)
    const leg = whole.state().leg!
    const game = newGame()
    const created = workers.length
    holdNew = true
    const resuming = game.resume(leg)
    expect(game.state()).toMatchObject({ status: 'preparing', view: null, canUndo: true, position: { side: 'rival' } })
    expect(await game.throwRival()).toBe(false)
    expect(await game.undo()).toBe(true)
    expect(game.state()).toMatchObject({ status: 'preparing', position: { side: 'player', darts: 1 } })
    workers[created].release()
    await resuming
    await settled(game)
    expect(game.state()).toMatchObject({ status: 'playing', view: { finish: 0 } })
    expect(workers[created].asked.at(-1)).toMatchObject({ state: { thrower: 0, darts: 1 } })
  })

  it('ponowienie w trakcie zapisu cofnięcia pokazuje stan z bazy', async () => {
    const game = await resumed()
    const [worker] = workers
    worker.held = []
    await game.mark(TOP)
    worker.onerror!.call(worker as unknown as Worker, { message: 'awaria' } as ErrorEvent)
    await settled(game)
    expect(game.state()).toMatchObject({ status: 'failed', position: { remaining: 441 } })
    let open = () => {}
    store.gate = new Promise((resolve) => (open = resolve))
    const undone = game.undo()
    await expect.poll(() => store.writes).toBe(2)
    const retried = game.retry()
    open()
    await Promise.all([undone, retried])
    await expect.poll(() => game.state().position!.remaining).toBe(501)
    await settled(game)
    expect(game.state()).toMatchObject({ status: 'playing', canUndo: false })
    expect(await game.mark(OFF_BOARD)).toBe(true)
    expect(store.legs.get('leg')!.darts.map(({ segment }) => segment)).toEqual(['0'])
  })

  it('wznowienie w trakcie zapisu lotki pokazuje stan z bazy', async () => {
    const game = await resumed()
    const before = game.state().leg!
    let open = () => {}
    store.gate = new Promise((resolve) => (open = resolve))
    const marked = game.mark(TOP)
    await expect.poll(() => store.writes).toBe(1)
    const resuming = game.resume(before)
    open()
    await Promise.all([marked, resuming])
    await expect.poll(() => game.state().position!.remaining).toBe(441)
    await settled(game)
    expect(await game.mark(OFF_BOARD)).toBe(true)
    expect(store.legs.get('leg')!.darts.map(({ segment }) => segment)).toEqual(['T20', '0'])
  })

  it('leg z pliku nie ma profilu, więc nie da się go wznowić', async () => {
    const { play: _, ...leg } = sampleLeg()
    await expect(newGame().resume(leg)).rejects.toThrow('z pliku')
  })
})

describe('błędy', () => {
  it('po nieudanym zapisie stan się nie zmienia, a czekające lotki przepadają', async () => {
    const game = await resumed()
    const before = game.state()
    store.fail = new DOMException('brak miejsca', 'QuotaExceededError')
    const marks = [game.mark(TOP), game.mark(OFF_BOARD)]
    await expect(marks[0]).rejects.toBe(store.fail)
    store.fail = null
    expect(await marks[1]).toBe(false)
    expect(game.state()).toEqual(before)
    // Ta sama lotka zaznaczona jeszcze raz się zapisuje.
    expect(await game.mark(TOP)).toBe(true)
    expect(thrown(game)).toHaveLength(1)
  })

  it('nieudana lotka rywala przy ponowieniu jest ta sama', async () => {
    const other = await resumed({ ...saved(), id: 'wzór' })
    await play(other, 4)
    store.legs.delete('wzór')
    const game = await resumed()
    await play(game, 3)
    store.fail = new Error('zapis')
    await expect(game.throwRival()).rejects.toThrow('zapis')
    store.fail = null
    expect(await game.throwRival()).toBe(true)
    expect(thrown(game)).toEqual(thrown(other))
  })

  it('po błędzie Workera leg zostaje, a ponowienie startuje nowego', async () => {
    const game = await resumed()
    await play(game, 2)
    const [worker] = workers
    worker.held = []
    await game.mark(TOP)
    worker.onerror!.call(worker as unknown as Worker, { message: 'awaria' } as ErrorEvent)
    await settled(game)
    expect(game.state()).toMatchObject({ status: 'failed', error: { message: 'awaria' }, canUndo: true })
    await expect(game.throwRival()).rejects.toThrow('awaria')
    expect(thrown(game)).toHaveLength(3)
    await game.retry()
    await settled(game)
    expect(workers).toHaveLength(2)
    expect(game.state()).toMatchObject({ status: 'playing', error: null })
    expect(await game.throwRival()).toBe(true)
  })
})

describe('druga karta', () => {
  it('jej lotka pojawia się po wiadomości, a własna dla starego stanu jest odrzucana', async () => {
    const [mine, other] = [await resumed(), await resumed()]
    await other.mark(TOP)
    await expect(mine.mark(OFF_BOARD)).rejects.toThrow(LegChangedError)
    // Po odrzuceniu widać aktualny stan.
    expect(thrown(mine)).toEqual(thrown(other))
    await settled(other)
    await other.mark(TOP)
    store.announce()
    await settled(mine)
    await expect.poll(() => thrown(mine).length).toBe(2)
    await settled(mine)
    expect(seen(mine)).toEqual(seen(other))
  })

  it('lotka rywala policzona przed cofnięciem w drugiej karcie jest odrzucana', async () => {
    const mine = await resumed()
    await play(mine, 3)
    const other = await resumed(store.legs.get('leg'))
    // Lotek znów jest 3, ale gracz ma inny wynik.
    await other.undo()
    await other.mark(OFF_BOARD)
    await settled(other)
    await expect(mine.throwRival()).rejects.toThrow(LegChangedError)
    expect(store.legs.get('leg')!.darts).toHaveLength(3)
    await settled(mine)
    expect(seen(mine)).toEqual(seen(other))
    const { view } = other.state()
    expect(await mine.throwRival()).toBe(true)
    expect(thrown(mine)[3].chance).toBeCloseTo(view!.chances[0], 6)
  })

  it('cofnięcie lega skończonego w drugiej karcie po awarii Workera pozwala ponowić', async () => {
    const mine = await resumed()
    const [worker] = workers
    worker.held = []
    await mine.mark(TOP)
    worker.onerror!.call(worker as unknown as Worker, { message: 'awaria' } as ErrorEvent)
    await settled(mine)
    expect(mine.state().status).toBe('failed')
    await play(await resumed(store.legs.get('leg')))
    store.announce()
    await expect.poll(() => mine.state().status).toBe('finished')
    expect(await mine.undo()).toBe(true)
    expect(mine.state()).toMatchObject({ status: 'failed', error: { message: 'awaria' } })
    await mine.retry()
    await settled(mine)
    expect(mine.state()).toMatchObject({ status: 'playing', error: null })
  })

  it('ta sama wiadomość bez zmiany nie czyści drogi', async () => {
    const game = await resumed()
    const before = game.state()
    store.announce()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(game.state()).toBe(before)
  })

  it('usunięty leg daje stan gone', async () => {
    const [one, two] = [await resumed(), await resumed()]
    store.legs.clear()
    await expect(two.mark(TOP)).rejects.toThrow(LegGoneError)
    expect(two.state().status).toBe('gone')
    store.announce()
    await expect.poll(() => one.state().status).toBe('gone')
    expect(await one.undo()).toBe(false)
  })
})

describe('życie Workera', () => {
  it('powstaje przy starcie, zostaje po końcu lega i znika przy wyjściu', async () => {
    const game = newGame()
    expect(workers).toHaveLength(0)
    expect(store.watching).toBe(0)
    store.legs.set('leg', saved())
    await game.resume(saved())
    await play(game)
    expect(workers).toHaveLength(1)
    expect(workers[0].terminated).toBe(false)
    game.close()
    expect(workers[0].terminated).toBe(true)
    expect(store.watching).toBe(0)
    expect(game.state()).toMatchObject({ status: 'idle', leg: null })
    await expect(game.retry()).resolves.toBeUndefined()
  })

  it('wyjście w trakcie przygotowania nie zapisuje lega, a w trakcie zapisu nie przywraca ekranu', async () => {
    const game = newGame()
    const started = game.start({ series, rival: { kind: 'ghost' }, starts: 'player', replaces: null })
    game.close()
    expect(await started).toBe(false)
    expect(store.legs.size).toBe(0)

    const other = await resumed()
    const marked = other.mark(TOP)
    other.close()
    await marked
    expect(other.state().status).toBe('idle')
  })

  it('mówi o każdej zmianie, a po wypisaniu się milknie', async () => {
    const game = await resumed()
    let calls = 0
    const stop = game.subscribe(() => (calls += 1))
    await game.mark(TOP)
    expect(calls).toBeGreaterThan(0)
    stop()
    const before = calls
    await settled(game)
    await game.mark(TOP)
    expect(calls).toBe(before)
  })
})

it('leg z prawdziwymi celami i szansami przechodzi przez plik bez strat', async () => {
  for (const [i, starts] of (['player', 'rival', 'player'] as const).entries()) {
    seed = 100 + i
    const game = await resumed({ ...saved(starts), rival: i ? { kind: 'ghost' } : { kind: 'level', sd: 20 } })
    await play(game)
    const { play: _, ...leg } = game.state().leg!
    expect(parseLegs(formatLegs([leg]))).toEqual([leg])
  }
})

it('wynik z zapisanych lotek jest zawsze tym, co widać', async () => {
  const game = await resumed()
  await play(game, 20)
  expect(game.state().position).toEqual(courseOf(store.legs.get('leg')!))
})
