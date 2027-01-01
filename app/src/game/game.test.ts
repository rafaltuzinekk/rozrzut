import { beforeEach, describe, expect, it } from 'vitest'
import { targetCenter } from '../engine/board'
import { createLeg } from '../engine/leg'
import type { PlayerProfile } from '../engine/legEngine'
import { PLAYERS } from '../legCases'
import { SERIES_CASES } from '../profileCases'
import { type Mark, markAt, OFF_BOARD } from '../series/marks'
import { EngineWorker, MemoryStore, play, savedLeg, seen, settled, step, thrown } from './fakes'
import { createGame, type Game } from './game'
import { formatLegs, parseLegs } from './legFile'
import { courseOf, LegChangedError, type LegDart, type StoredLeg } from './legs'
import { sampleLeg } from './sampleLegs'
import { levelProfile, simulateDart } from './simulate'
import { LegGoneError, LegOpenError } from './store'

const TOP: Mark = { x: 0, y: 103, segment: 'T20' }
const { series } = SERIES_CASES.find(({ name }) => name === 'dwa cele z pudłami i odbitymi')!

/** Czy nowy Worker od początku zatrzymuje odpowiedzi. */
let holdNew = false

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
      workers.push(new EngineWorker(holdNew))
      return workers.at(-1)!
    }),
    now: () => new Date((clock += 1000)),
    newId: () => `leg-${store.legs.size}`,
    newSeed: () => seed,
  })
}

const saved = (starts?: StoredLeg['starts'], profile?: PlayerProfile) => savedLeg({ starts, profile, seed })
async function resumed(leg = saved()): Promise<Game> {
  store.legs.set(leg.id, leg)
  const game = newGame()
  await game.resume(leg)
  await settled(game)
  return game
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
    worker.crash()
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
    worker.crash()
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
    worker.crash()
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

describe('zmiana celu', () => {
  const T19 = markAt(targetCenter('T19'))!
  /** Graczowi zostało 141, więc cel programu zależy od wyniku. */
  const near141 = (): StoredLeg => {
    const aim = { name: 'T19', x: -31.83, y: -97.96 }
    const marks = [TOP, TOP, TOP, OFF_BOARD, OFF_BOARD, OFF_BOARD, TOP, TOP, TOP, OFF_BOARD, OFF_BOARD, OFF_BOARD]
    return { ...saved(), darts: marks.map((mark) => ({ ...mark, time: '2026-12-27T17:00:00.000Z', aim, chance: 0.5, finish: 0 })) }
  }
  const aimed = (game: Game) => game.state().view!.route[0].name
  const instead = (game: Game) => game.state().view!.instead?.name ?? null
  const pause = () => new Promise((resolve) => setTimeout(resolve, 5))
  async function choose(game: Game, name: string): Promise<void> {
    game.choose(name)
    await expect.poll(() => aimed(game)).toBe(name)
  }
  async function mark(game: Game, hit: Mark): Promise<void> {
    expect(await game.mark(hit)).toBe(true)
    await settled(game)
  }
  async function undo(game: Game): Promise<void> {
    expect(await game.undo()).toBe(true)
    await settled(game)
  }

  it('widok dotyczy wybranego pola, a szanse dalej strategii programu', async () => {
    const game = await resumed()
    const before = game.state().view!
    expect(before).toMatchObject({ instead: null, route: [{ name: 'T19' }] })
    await choose(game, 'T20')
    const { view } = game.state()
    expect(view).toMatchObject({ chances: before.chances, finish: before.finish, instead: { name: 'T19' } })
    expect(view!.instead!.gain).toBeLessThan(0)
    expect(view!.route[0].point).toEqual(targetCenter('T20'))
  })

  it('zostaje przy następnej lotce podejścia, gdy program poleca to samo pole, i znika z końcem podejścia', async () => {
    const game = await resumed()
    await choose(game, 'T20')
    for (const left of [2, 1]) {
      await mark(game, OFF_BOARD)
      expect(game.state().position!.darts).toBe(left)
      expect([aimed(game), instead(game)]).toEqual(['T20', 'T19'])
    }
    await mark(game, OFF_BOARD)
    expect(instead(game)).toBeNull()
    await play(game, 6)
    expect(game.state().position).toMatchObject({ side: 'player', visit: 2 })
    expect([aimed(game), instead(game)]).toEqual(['T19', null])
  })

  it('znika, gdy program poleca inne pole, i nie wraca w tym podejściu', async () => {
    const game = await resumed(near141())
    await mark(game, TOP)
    const own = aimed(game)
    const other = own === 'T18' ? 'T17' : 'T18'
    await choose(game, other)
    await mark(game, T19)
    expect(game.state().position).toMatchObject({ side: 'player', remaining: 24, darts: 1 })
    expect(instead(game)).toBeNull()
    expect(aimed(game)).not.toBe(other)
    expect(aimed(game)).not.toBe(own)
    expect(workers.at(-1)!.asked.at(-1)).toMatchObject({ aim: { name: other, instead: own } })
  })

  it('znika po „bust” i po końcu lega', async () => {
    const game = await resumed(near141())
    await mark(game, TOP)
    await mark(game, T19)
    await choose(game, 'S1')
    await mark(game, TOP)
    expect(game.state().position).toMatchObject({ side: 'rival', scores: { player: 141 } })
    expect(instead(game)).toBeNull()
    expect(workers.at(-1)!.asked.at(-1)).not.toHaveProperty('aim.name')

    store.legs.clear()
    const won = await resumed(near141())
    await mark(won, TOP)
    await mark(won, T19)
    await choose(won, 'S1')
    await mark(won, markAt(targetCenter('D12'))!)
    expect(won.state()).toMatchObject({ status: 'finished', view: null })
    await undo(won)
    expect(aimed(won)).toBe('S1')
  })

  it('wybranie pola programu przywraca jego dokładny punkt', async () => {
    const game = await resumed()
    const before = game.state().view
    await choose(game, 'T20')
    await choose(game, 'T19')
    expect(game.state().view).toEqual(before)
    await mark(game, OFF_BOARD)
    expect(workers[0].asked.at(-1)).not.toHaveProperty('aim.name')
  })

  it('środek tarczy można wybrać przy każdym wyniku', async () => {
    const game = await resumed()
    await choose(game, 'SB')
    await mark(game, OFF_BOARD)
    expect([aimed(game), instead(game)]).toEqual(['SB', 'T19'])
  })

  describe('„Cofnij”', () => {
    it('przywraca cel z cofniętej lotki, także po podejściu rywala', async () => {
      const game = await resumed()
      await choose(game, 'T20')
      await mark(game, OFF_BOARD)
      await choose(game, 'T17')
      await mark(game, OFF_BOARD)
      await choose(game, 'T18')
      await mark(game, OFF_BOARD)
      await play(game, 5)
      for (const name of ['T18', 'T17', 'T20']) {
        await undo(game)
        expect([aimed(game), instead(game)]).toEqual([name, 'T19'])
      }
    })

    it('po lotce w cel programu zostawia cel programu, choć potem był wybrany inny', async () => {
      const game = await resumed()
      const before = game.state().view
      await mark(game, OFF_BOARD)
      await choose(game, 'T20')
      await undo(game)
      expect(game.state().view).toEqual(before)
    })

    it('przywrócony wybór zostaje przy następnej lotce, gdy program poleca to samo pole', async () => {
      const game = await resumed()
      await choose(game, 'T20')
      await mark(game, OFF_BOARD)
      await undo(game)
      await mark(game, TOP)
      expect([aimed(game), instead(game)]).toEqual(['T20', 'T19'])
    })

    it('przywrócony wybór znika przy następnej lotce, gdy program poleca już inne pole', async () => {
      const game = await resumed(near141())
      await mark(game, TOP)
      const own = aimed(game)
      await choose(game, 'S1')
      await mark(game, OFF_BOARD)
      await undo(game)
      expect([aimed(game), instead(game)]).toEqual(['S1', own])
      await mark(game, T19)
      expect(instead(game)).toBeNull()
      expect(aimed(game)).not.toBe(own)
      expect(aimed(game)).not.toBe('S1')
    })

    it('z drugiej karty też przywraca cel cofniętej lotki', async () => {
      const mine = await resumed()
      await choose(mine, 'T20')
      await mark(mine, OFF_BOARD)
      const other = await resumed(store.legs.get('leg'))
      expect([aimed(other), instead(other)]).toEqual(['T19', null])
      await undo(other)
      expect([aimed(other), instead(other)]).toEqual(['T20', 'T19'])
      store.announce()
      await expect.poll(() => thrown(mine).length).toBe(0)
      await settled(mine)
      expect(seen(mine)).toEqual(seen(other))
    })

    it('wybór bez odpowiedzi Workera przepada, gdy lega zmieni druga karta', async () => {
      const mine = await resumed()
      await choose(mine, 'T20')
      await mark(mine, OFF_BOARD)
      const other = await resumed(store.legs.get('leg'))
      workers[0].held = []
      await mine.undo()
      expect(mine.state().view).toBeNull()
      store.announce()
      await expect.poll(() => thrown(other).length).toBe(0)
      await mark(other, TOP)
      store.announce()
      await expect.poll(() => thrown(mine).length).toBe(1)
      workers[0].release()
      await settled(mine)
      expect([aimed(mine), instead(mine)]).toEqual(['T19', null])
    })
  })

  it('po odświeżeniu jest cel programu, a późniejsze „Cofnij” przywraca wybrany', async () => {
    const game = await resumed()
    await choose(game, 'T20')
    await mark(game, OFF_BOARD)
    expect(aimed(game)).toBe('T20')
    game.close()
    const again = await resumed(store.legs.get('leg'))
    expect([aimed(again), instead(again)]).toEqual(['T19', null])
    await undo(again)
    expect([aimed(again), instead(again)]).toEqual(['T20', 'T19'])
    // Wznowienie w tej samej grze też zaczyna od celu programu.
    await again.resume(store.legs.get('leg')!)
    await settled(again)
    expect([aimed(again), instead(again)]).toEqual(['T19', null])
  })

  it('po awarii Workera i ponowieniu jest cel programu', async () => {
    const game = await resumed()
    await choose(game, 'T20')
    workers[0].crash()
    // Worker nie miał pytania, więc o awarii mówi dopiero następne.
    await game.mark(OFF_BOARD)
    await settled(game)
    await game.retry()
    await settled(game)
    expect(game.state().status).toBe('playing')
    expect([aimed(game), instead(game)]).toEqual(['T19', null])
  })

  it('rywal rzuca to samo co bez wyboru i nigdy nie ma wybranego celu', async () => {
    const plain = await resumed()
    for (let i = 0; i < 3; i++) await mark(plain, OFF_BOARD)
    await play(plain, 6)
    store.legs.clear()
    const game = await resumed()
    await choose(game, 'D3')
    for (let i = 0; i < 3; i++) await mark(game, OFF_BOARD)
    game.choose('T20')
    expect(await game.choices()).toBeNull()
    await play(game, 6)
    expect(thrown(game).slice(3)).toEqual(thrown(plain).slice(3))
    const asked = workers.at(-1)!.asked.filter((request) => request.type === 'view' && request.state.thrower === 1)
    expect(asked).toHaveLength(3)
    for (const request of asked) expect(request).not.toHaveProperty('aim.name')
  })

  it('lotka zapisuje się z wybranym celem i szansą programu, a leg przechodzi przez plik', async () => {
    const game = await resumed()
    for (const name of ['T20', 'S20', 'D16', 'SB']) {
      while (game.state().position!.side === 'rival') await step(game).then(() => settled(game))
      const { chances, finish } = game.state().view!
      await choose(game, name)
      const [{ point }] = game.state().view!.route
      await mark(game, OFF_BOARD)
      const dart = thrown(game).at(-1)!
      expect(dart.aim.name).toBe(name)
      expect(dart.aim.x).toBeCloseTo(point[0], 1)
      expect(dart.aim.y).toBeCloseTo(point[1], 1)
      expect(dart.chance).toBeCloseTo(chances[0], 6)
      expect(dart.finish).toBeCloseTo(finish, 6)
    }
    await play(game)
    const { play: _, ...leg } = game.state().leg!
    expect(parseLegs(formatLegs([leg]))).toEqual([leg])
  })

  it('lotka zaraz po wyborze czeka na nowy cel, a do odpowiedzi widać poprzedni', async () => {
    const game = await resumed()
    const before = game.state().view
    workers[0].held = []
    game.choose('T17')
    game.choose('T20')
    const marked = game.mark(OFF_BOARD)
    await pause()
    expect(game.state().view).toBe(before)
    expect(thrown(game)).toHaveLength(0)
    workers[0].release()
    expect(await marked).toBe(true)
    expect(thrown(game)[0]).toMatchObject({ aim: { name: 'T20' } })
  })

  it('wybór zmieniony, gdy lotka czeka na poprzedni, też się z nią zapisuje', async () => {
    const game = await resumed()
    workers[0].held = []
    game.choose('T17')
    const marked = game.mark(OFF_BOARD)
    await pause()
    game.choose('T20')
    await pause()
    workers[0].release()
    expect(await marked).toBe(true)
    expect(thrown(game)[0]).toMatchObject({ aim: { name: 'T20' } })
  })

  it('spóźniona odpowiedź na wybór po cofnięciu przepada', async () => {
    const game = await resumed()
    await mark(game, OFF_BOARD)
    workers[0].held = []
    game.choose('T20')
    await game.undo()
    const [late] = workers[0].held.splice(0, 1)
    late()
    await pause()
    expect(game.state().view).toBeNull()
    workers[0].release()
    await settled(game)
    expect([aimed(game), instead(game)]).toEqual(['T19', null])
  })

  it('bez policzonego celu wybór nic nie robi', async () => {
    const game = await resumed()
    await mark(game, OFF_BOARD)
    workers[0].held = []
    await game.undo()
    const asked = workers[0].asked.length
    game.choose('T20')
    expect(workers[0].asked).toHaveLength(asked)
    workers[0].release()
    await settled(game)
    expect(instead(game)).toBeNull()
  })

  describe('lista pól', () => {
    it('ma wszystkie pola oprócz pola programu, od największej szansy, także przy wybranym celu', async () => {
      const game = await resumed()
      const list = (await game.choices())!
      expect(list).toHaveLength(60)
      expect(list.map(({ name }) => name)).not.toContain('T19')
      expect(list.map(({ gain }) => gain)).toEqual(list.map(({ gain }) => gain).sort((a, b) => b - a))
      await choose(game, 'T20')
      expect(await game.choices()).toEqual(list)
      expect(game.state().view!.instead!.gain).toBe(list.find(({ name }) => name === 'T20')!.gain)
    })

    it('spóźniona po cofnięciu przepada', async () => {
      const game = await resumed()
      await mark(game, OFF_BOARD)
      workers[0].held = []
      const list = game.choices()
      await game.undo()
      workers[0].release()
      expect(await list).toBeNull()
    })

    it('awaria Workera przy liście daje stan failed', async () => {
      const game = await resumed()
      workers[0].held = []
      const list = game.choices()
      workers[0].crash()
      expect(await list).toBeNull()
      expect(game.state()).toMatchObject({ status: 'failed', error: { message: 'awaria' } })
      expect(await game.choices()).toBeNull()
    })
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
