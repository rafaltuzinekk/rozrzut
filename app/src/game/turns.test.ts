import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLeg } from '../engine/leg'
import { closeProblem, savingState } from '../series/saving'
import { EngineWorker, MemoryStore, play, savedLeg } from './fakes'
import { createGame, type Game, simulatedMark } from './game'
import type { StoredLeg } from './legs'
import { createTurns, type Page, type Turns } from './turns'

const OFF = { x: null, y: null, segment: '0' }

/** Karta, którą test chowa i pokazuje. */
class FakePage implements Page {
  away = false
  private listeners = new Set<() => void>()
  hidden = () => this.away
  watch = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  show(visible: boolean) {
    this.away = !visible
    this.listeners.forEach((listener) => listener())
  }
}

let store: MemoryStore
let workers: EngineWorker[]
let page: FakePage
let game: Game
let turns: Turns
let leave: () => void

beforeEach(() => {
  vi.useFakeTimers()
  store = new MemoryStore()
  workers = []
  page = new FakePage()
})
afterEach(() => {
  leave()
  game.close()
  closeProblem()
  vi.useRealTimers()
})

const flush = async () => {
  for (let i = 0; i < 60; i++) await null
}
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  await flush()
}

/** Otwiera ekran lega. count: ile lotek ma już za sobą. */
async function open(leg: StoredLeg, count = leg.darts.length): Promise<void> {
  const cut: StoredLeg = count < leg.darts.length ? { ...leg, darts: leg.darts.slice(0, count), open: 1 } : leg
  store.legs.set(cut.id, cut)
  game = createGame({
    store,
    leg: createLeg(() => {
      workers.push(new EngineWorker())
      return workers.at(-1)!
    }),
  })
  turns = createTurns(game, page)
  leave = turns.enter()
  await game.resume(cut)
  await flush()
}
/** Cały leg rozegrany symulacją. */
async function whole(leg: StoredLeg): Promise<StoredLeg> {
  await open(leg)
  leave()
  await play(game)
  const done = game.state().leg!
  game.close()
  store.legs.clear()
  return done
}
const darts = () => store.legs.get('leg')!.darts.length
/** Gracz ma za sobą podejście, a rywal zaraz rzuci. */
async function rivalNext(): Promise<void> {
  await open(savedLeg())
  for (let i = 0; i < 3; i++) await turns.mark(OFF)
  await flush()
  expect(turns.state().visit).toMatchObject({ side: 'rival', darts: [], inHand: 3 })
}

describe('tempo rywala', () => {
  it('0,8 s przed pierwszą lotką, 0,9 s przed następnymi i 0,9 s przerwy po ostatniej', async () => {
    await open(savedLeg({ starts: 'rival' }))
    for (const [i, delay] of [800, 900, 900].entries()) {
      await pass(delay - 1)
      expect(darts()).toBe(i)
      await pass(1)
      expect(darts()).toBe(i + 1)
      expect(turns.state().visit).toMatchObject({ side: 'rival', inHand: 2 - i })
      expect(turns.state().visit!.darts).toHaveLength(i + 1)
    }
    // Kolej jest już gracza, ale widać jeszcze podejście rywala i tarcza czeka.
    expect(game.state().position!.side).toBe('player')
    expect(turns.state()).toMatchObject({ accepts: false, chances: { length: 4 } })
    expect(await turns.mark(OFF)).toBe(false)
    await pass(899)
    expect(turns.state().visit!.side).toBe('rival')
    await pass(1)
    expect(turns.state()).toMatchObject({ accepts: true, visit: { side: 'player', darts: [], inHand: 3 } })
    await pass(10_000)
    expect(darts()).toBe(3)
  })

  it('na każdą lotkę jest jedno ogłoszenie, zawsze z drogą i szansą', async () => {
    await open(savedLeg())
    const seen: string[] = []
    const stop = turns.subscribe(() => {
      const { status, visit, chances } = turns.state()
      expect(visit!.view).not.toBeNull()
      seen.push(`${status} ${visit!.side} ${visit!.darts.length} ${chances.length}`)
    })
    for (let i = 0; i < 3; i++) {
      await turns.mark(OFF)
      await flush()
    }
    expect(seen).toEqual(['playing player 1 2', 'playing player 2 3', 'playing rival 0 4'])
    await pass(800 + 900 + 900 + 900)
    expect(seen.slice(3)).toEqual(['playing rival 1 5', 'playing rival 2 6', 'playing rival 3 7', 'playing player 0 7'])
    stop()
  })

  it('odstęp rusza dopiero po potwierdzonym zapisie', async () => {
    await rivalNext()
    let confirm = () => {}
    store.gate = new Promise((resolve) => (confirm = resolve))
    await pass(800)
    await pass(5000)
    expect([store.writes, darts()]).toEqual([4, 3])
    confirm()
    await flush()
    expect(darts()).toBe(4)
    await pass(899)
    expect(darts()).toBe(4)
    await pass(1)
    expect(darts()).toBe(5)
  })

  it('po ostatniej lotce rywala koniec lega widać po przerwie, a po lotce gracza od razu', async () => {
    const lost = await whole(savedLeg())
    expect(lost.darts.length % 6).not.toBe(0)
    await open(lost, lost.darts.length - 1)
    await pass(900)
    expect(game.state()).toMatchObject({ status: 'finished', position: { winner: 'rival' } })
    expect(turns.state()).toMatchObject({ status: 'playing', visit: { side: 'rival' }, accepts: false })
    expect(turns.state().chances.at(-1)).toBe(0)
    await pass(900)
    expect(turns.state().status).toBe('finished')
    leave()
    game.close()
    store.legs.clear()

    const won = await whole(savedLeg({ seed: 267, rival: { kind: 'ghost' } }))
    await open(won, won.darts.length - 1)
    const { leg, position, view } = game.state()
    await turns.mark(simulatedMark(leg!, position!, view!))
    expect(turns.state()).toMatchObject({ status: 'finished', position: { winner: 'player' } })
    expect(turns.state().chances.at(-1)).toBe(1)
  })

  it('w legu przerwanym w środku podejścia rywala widać jego lotki, a następna leci po 0,9 s', async () => {
    const leg = await whole(savedLeg())
    await open(leg, 4)
    expect(turns.state().visit).toMatchObject({ side: 'rival', inHand: 2, darts: [leg.darts[3]] })
    await pass(899)
    expect(darts()).toBe(4)
    await pass(1)
    expect(darts()).toBe(5)
  })
})

describe('„Pomiń”', () => {
  it('rzuca resztę podejścia bez odstępów i bez przerwy, ale tylko tego', async () => {
    await rivalNext()
    await pass(800)
    turns.skip()
    await flush()
    expect(darts()).toBe(6)
    expect(turns.state()).toMatchObject({ accepts: true, visit: { side: 'player' } })
    for (let i = 0; i < 3; i++) await turns.mark(OFF)
    await pass(799)
    expect(darts()).toBe(9)
  })

  it('w przerwie po podejściu kończy przerwę', async () => {
    await rivalNext()
    await pass(800 + 900 + 900)
    expect(turns.state().visit!.side).toBe('rival')
    turns.skip()
    expect(turns.state()).toMatchObject({ accepts: true, visit: { side: 'player' } })
  })

  it('w podejściu gracza nic nie robi', async () => {
    await open(savedLeg())
    turns.skip()
    for (let i = 0; i < 3; i++) await turns.mark(OFF)
    await pass(799)
    expect(darts()).toBe(3)
  })
})

describe('„Cofnij”', () => {
  it('od razu zatrzymuje rywala i zabiera jego lotki razem z lotką gracza', async () => {
    await rivalNext()
    await pass(800)
    await pass(850)
    await turns.undo()
    await flush()
    expect(darts()).toBe(2)
    expect(turns.state()).toMatchObject({ accepts: true, visit: { side: 'player', inHand: 1 } })
    await pass(5000)
    expect(darts()).toBe(2)
  })

  it('lotka, która właśnie się zapisuje, znika razem z cofnięciem, także w trakcie „Pomiń”', async () => {
    await rivalNext()
    let confirm = () => {}
    store.gate = new Promise((resolve) => (confirm = resolve))
    turns.skip()
    await flush()
    const undone = turns.undo()
    const shown: number[] = []
    const stop = turns.subscribe(() => shown.push(turns.state().leg!.darts.length))
    confirm()
    await undone
    await pass(5000)
    expect(darts()).toBe(2)
    // Lotka rywala, która zaraz znika, nie mignęła na ekranie.
    expect(shown).toEqual([2])
    stop()
  })

  it('w przerwie po podejściu rywala wraca do gracza', async () => {
    await rivalNext()
    await pass(800 + 900 + 900)
    await turns.undo()
    await flush()
    expect(turns.state()).toMatchObject({ accepts: true, visit: { side: 'player', inHand: 1 } })
    await pass(5000)
    expect(darts()).toBe(2)
  })

  it('gdy się nie uda, rywal rzuca dalej', async () => {
    await rivalNext()
    await pass(800)
    store.fail = new Error('zapis')
    await turns.undo()
    store.fail = null
    expect(savingState()).toMatchObject({ problem: expect.stringContaining('Lotka nie została cofnięta.'), retry: null })
    expect(darts()).toBe(4)
    await pass(900)
    expect(darts()).toBe(5)
  })

  it('komunikat o nieudanym cofnięciu zostaje, gdy rywal rzuca dalej, a znika po udanym', async () => {
    await rivalNext()
    await pass(800)
    store.fail = new Error('zapis')
    await turns.undo()
    store.fail = null
    await pass(900 + 900)
    expect(darts()).toBe(6)
    expect(savingState().problem).toContain('Lotka nie została cofnięta.')
    await turns.undo()
    expect(savingState().problem).toBeNull()
  })

  it('leg usunięty w drugiej karcie pokazuje się jako usunięty, bez komunikatu o zapisie', async () => {
    await rivalNext()
    store.legs.clear()
    await turns.undo()
    expect(turns.state()).toMatchObject({ status: 'gone', accepts: false })
    expect(savingState().problem).toBeNull()
  })

  it('w skończonym legu wraca do gry', async () => {
    await open(await whole(savedLeg()))
    expect(turns.state().status).toBe('finished')
    await turns.undo()
    await flush()
    expect(turns.state()).toMatchObject({ status: 'playing', accepts: true, visit: { side: 'player' } })
  })
})

describe('kiedy rywal czeka', () => {
  it('gdy aplikacja jest w tle, a po powrocie odstęp liczy się od nowa', async () => {
    await rivalNext()
    await pass(700)
    page.show(false)
    await pass(60_000)
    expect(darts()).toBe(3)
    page.show(true)
    await pass(799)
    expect(darts()).toBe(3)
    await pass(1)
    expect(darts()).toBe(4)
    // Tak samo przerwa po ostatniej lotce.
    await pass(1800)
    page.show(false)
    await pass(60_000)
    expect(turns.state().visit!.side).toBe('rival')
    page.show(true)
    await pass(900)
    expect(turns.state().visit!.side).toBe('player')
  })

  it('po nieudanym zapisie czeka na ponowienie, a lotka jest ta sama', async () => {
    const whatShould = (await whole(savedLeg({ starts: 'rival' }))).darts[0]
    await open(savedLeg({ starts: 'rival' }))
    const before = store.writes
    store.fail = new DOMException('brak miejsca', 'QuotaExceededError')
    await pass(800)
    const { problem, retry } = savingState()
    expect(problem).toBe('Lotka rywala nie została zapisana. W telefonie brakuje miejsca.')
    await pass(60_000)
    expect([darts(), store.writes - before]).toEqual([0, 1])
    store.fail = null
    retry!()
    await flush()
    const { x, y, segment } = store.legs.get('leg')!.darts[0]
    expect({ x, y, segment }).toEqual({ x: whatShould.x, y: whatShould.y, segment: whatShould.segment })
    expect(savingState().problem).toBeNull()
    await pass(900)
    expect(darts()).toBe(2)
  })

  it('po nieudanym zapisie można też cofnąć', async () => {
    await rivalNext()
    store.fail = new Error('zapis')
    await pass(800)
    store.fail = null
    await turns.undo()
    await flush()
    expect([darts(), savingState().problem]).toEqual([2, null])
    expect(turns.state()).toMatchObject({ accepts: true, visit: { side: 'player' } })
  })

  it('po awarii obliczeń wynik zostaje, a ponowienie rusza dalej', async () => {
    await rivalNext()
    await pass(800)
    workers[0].held = []
    await pass(900)
    workers[0].crash()
    await flush()
    expect(turns.state()).toMatchObject({ status: 'failed', accepts: false, visit: { side: 'rival', view: null } })
    expect(turns.state().visit!.darts).toHaveLength(2)
    await pass(5000)
    expect([darts(), savingState().problem]).toEqual([5, null])
    await turns.retry()
    await flush()
    await pass(900)
    expect(darts()).toBe(6)
  })

  it('po usunięciu lega w drugiej karcie i po wyjściu z ekranu', async () => {
    await rivalNext()
    leave()
    await pass(60_000)
    expect(darts()).toBe(3)
    leave = turns.enter()
    await pass(800)
    expect(darts()).toBe(4)
    store.legs.clear()
    store.announce()
    await flush()
    expect(turns.state()).toMatchObject({ status: 'gone', accepts: false })
    const { writes } = store
    await pass(5000)
    expect([store.writes, savingState().problem]).toEqual([writes, null])
  })

  it('po wyjściu z ekranu w trakcie zapisu lotki rywala: ta się zapisze, a następna czeka na powrót', async () => {
    await rivalNext()
    let confirm = () => {}
    store.gate = new Promise((resolve) => (confirm = resolve))
    await pass(800)
    leave()
    confirm()
    await flush()
    expect(darts()).toBe(4)
    await pass(60_000)
    expect(darts()).toBe(4)
    leave = turns.enter()
    await pass(899)
    expect(darts()).toBe(4)
    await pass(1)
    expect(darts()).toBe(5)
  })

  it('wyjście z ekranu po nieudanym zapisie zamyka komunikat, a po powrocie rywal rzuca', async () => {
    await rivalNext()
    store.fail = new Error('zapis')
    await pass(800)
    expect(savingState().problem).not.toBeNull()
    leave()
    expect(savingState()).toMatchObject({ problem: null, retry: null })
    store.fail = null
    leave = turns.enter()
    await pass(800)
    expect(darts()).toBe(4)
  })
})

describe('gdy obliczenia są zajęte', () => {
  it('nowy wynik widać najdalej po 0,1 s, a tarcza czeka na cel', async () => {
    await open(savedLeg())
    const [worker] = workers
    worker.held = []
    await turns.mark({ x: 0, y: 103, segment: 'T20' })
    await pass(99)
    expect(turns.state()).toMatchObject({ scores: { player: 501 }, accepts: true })
    await pass(1)
    expect(turns.state()).toMatchObject({ scores: { player: 441 }, accepts: false, visit: { view: null, inHand: 2 } })
    worker.release()
    await flush()
    expect(turns.state()).toMatchObject({ scores: { player: 441 }, accepts: true, chances: { length: 2 } })
  })

  it('przerwa po podejściu rywala i tak jest, a szansa dochodzi w jej trakcie', async () => {
    await rivalNext()
    await pass(800 + 900)
    const [worker] = workers
    worker.held = []
    await pass(900 + 100)
    expect(turns.state()).toMatchObject({ visit: { side: 'rival', inHand: 0 }, chances: { length: 6 } })
    worker.release()
    await flush()
    expect(turns.state()).toMatchObject({ visit: { side: 'rival', inHand: 0 }, chances: { length: 7 } })
    await pass(900)
    expect(turns.state()).toMatchObject({ accepts: true, visit: { side: 'player' } })
  })
})

it('leg do wznowienia od razu pokazuje wynik i trafienia, a cofnąć można przed końcem liczenia', async () => {
  const leg = { ...(await whole(savedLeg())), open: 1 as const }
  const cut = { ...leg, darts: leg.darts.slice(0, 8) }
  store.legs.set('leg', cut)
  game = createGame({
    store,
    leg: createLeg(() => {
      workers.push(new EngineWorker(true))
      return workers.at(-1)!
    }),
  })
  turns = createTurns(game, page)
  leave = turns.enter()
  void game.resume(cut)
  expect(turns.state()).toMatchObject({ status: 'preparing', canUndo: true, accepts: false, visit: { side: 'player', inHand: 1, view: null } })
  expect(turns.state().visit!.darts).toEqual(cut.darts.slice(6))
  await turns.undo()
  expect(turns.state()).toMatchObject({ status: 'preparing', visit: { side: 'player', inHand: 2 } })
})
