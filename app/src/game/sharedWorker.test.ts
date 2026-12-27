import { beforeEach, expect, it } from 'vitest'
import { createLeg, createLegs } from '../engine/leg'
import type { LegState, Players } from '../engine/legEngine'
import { PLAYERS } from '../legCases'
import { SERIES_CASES } from '../profileCases'
import { exampleLeg } from './exampleLeg'
import { EngineWorker, MemoryStore, play, savedLeg, seen, settled, thrown } from './fakes'
import { createGame, type Game } from './game'
import { levelProfile } from './simulate'

// Leg i wybór rywala korzystają z jednego Workera, a szansa ma zawsze dotyczyć właściwej pary.

const { series } = SERIES_CASES.find(({ name }) => name === 'dwa cele z pudłami i odbitymi')!
/** Leg z Duchem, w którym przed ostatnią lotką jest 40 do 16 i szansa 0,508. */
const GHOST_LEG = savedLeg({ seed: 267, rival: { kind: 'ghost' } })
const START: LegState = { thrower: 0, scores: [501, 501], remaining: 501, darts: 3 }

let store: MemoryStore
let workers: EngineWorker[]
/** Czy nowy Worker od początku zatrzymuje odpowiedzi. */
let holdNew: boolean
beforeEach(() => {
  store = new MemoryStore()
  workers = []
  holdNew = false
})

const startWorker = () => {
  workers.push(new EngineWorker(holdNew))
  return workers.at(-1)!
}
const newGame = (leg = createLeg(startWorker)): Game => createGame({ store, leg })
async function resumed(leg = savedLeg(), access = createLeg(startWorker)): Promise<Game> {
  store.legs.set(leg.id, leg)
  const game = newGame(access)
  await game.resume(leg)
  await settled(game)
  return game
}

const level = (sd: number): Players => [PLAYERS.author, levelProfile(sd)]
/** Skończony leg, a obok dostęp dla wyboru rywala. */
async function finished(leg = savedLeg()) {
  const access = createLegs(startWorker)
  const game = await resumed(leg, access.game)
  await play(game)
  expect(game.state().status).toBe('finished')
  return { game, lineup: access.lineup }
}
/** Wzór: lotki całego lega i to, co widać po cofnięciu ostatniej lotki gracza, gdy nikt nie pytał o inną parę. */
async function expected(leg = savedLeg()) {
  const { game } = await finished(leg)
  const all = thrown(game)
  await game.undo()
  await settled(game)
  store.legs.clear()
  return { before: seen(game), all }
}

it('leg do testów wykresów to prawdziwy leg z tym ziarnem', async () => {
  const { all } = await expected(GHOST_LEG)
  const { darts } = exampleLeg()
  expect(all.map(({ segment }) => segment)).toEqual(darts.map(({ segment }) => segment))
  for (const [i, { chance }] of all.entries()) expect(Math.abs(chance - darts[i].chance)).toBeLessThan(0.00051)
})

it('inna para po skończonym legu nie zmienia szansy po cofnięciu', async () => {
  const { before } = await expected(GHOST_LEG)
  const { game, lineup } = await finished(GHOST_LEG)
  await lineup.prepare(level(30))
  expect(await game.undo()).toBe(true)
  await settled(game)
  expect(seen(game)).toEqual(before)
  expect(before.view!.chances[0]).toBeCloseTo(0.508, 3)
  // Duch liczy się razem z graczem, a rywal z wyboru osobno.
  expect(workers.at(-1)!.computed).toBe(2)
  // Wybór w tym samym czasie widzi szansę ze swoim rywalem.
  const other = await resumed({ ...savedLeg({ rival: { kind: 'level', sd: 30 } }), id: 'wzór' })
  expect((await lineup.view(START))!.chances).toEqual(other.state().view!.chances)
})

it('inna para w trakcie wznawiania skończonego lega nie zostawia go bez obliczeń', async () => {
  const { before } = await expected(GHOST_LEG)
  const { game: first } = await finished(GHOST_LEG)
  const leg = first.state().leg!
  holdNew = true
  const { game: access, lineup } = createLegs(startWorker)
  const game = newGame(access)
  const resuming = game.resume(leg)
  const choice = lineup.prepare(level(30))
  workers.at(-1)!.release()
  await resuming
  expect(await game.undo()).toBe(true)
  expect(game.state().status).toBe('playing')
  await settled(game)
  expect(seen(game)).toEqual(before)
  expect(await choice).not.toBeNull()
})

it('wybór liczy z nowych serii, a leg do końca ze swojego profilu', async () => {
  const own = PLAYERS['9x7_drift']
  const { before } = await expected(savedLeg({ profile: own }))
  const { game, lineup } = await finished(savedLeg({ profile: own }))
  const now = await lineup.prepare([{ series }, levelProfile(20)])
  expect(now!.profiles[0]).not.toEqual(own)
  await game.undo()
  await settled(game)
  expect(seen(game)).toEqual(before)
  const other = await resumed({ ...savedLeg({ profile: now!.profiles[0] }), id: 'wzór' })
  expect((await lineup.view(START))!.chances).toEqual(other.state().view!.chances)
})

it('po zmianie rywala i powrocie cofnięcie daje te same szanse, drogę i lotki rywala', async () => {
  const { before, all } = await expected()
  const { game, lineup } = await finished()
  for (const sd of [30, 12, 40, 25]) await lineup.prepare(level(sd))
  // Wyjście z wyboru rywala i strzałka z powrotem do skończonego lega.
  const leg = game.state().leg!
  lineup.dispose()
  await game.resume(leg)
  await game.undo()
  await settled(game)
  expect(seen(game)).toEqual(before)
  await play(game)
  expect(thrown(game)).toEqual(all)
  // Gracze lega cały czas byli w pamięci: dwóch na początku i czterech do wyboru.
  expect(workers.at(-1)!.computed).toBe(6)
})

it('awaria w trakcie wyboru daje po cofnięciu stan failed, a ponowienie działa', async () => {
  const { before } = await expected()
  const { game, lineup } = await finished()
  const worker = workers.at(-1)!
  worker.held = []
  const choice = lineup.prepare(level(30))
  worker.crash()
  await expect(choice).rejects.toThrow('awaria')
  expect(game.state().status).toBe('finished')
  expect(await game.undo()).toBe(true)
  await settled(game)
  expect(game.state()).toMatchObject({ status: 'failed', view: null })
  await game.retry()
  await settled(game)
  expect(seen(game)).toEqual(before)
  expect(workers.at(-1)).not.toBe(worker)
})

it('zamknięcie gry zostawia Workera i graczy wyborowi rywala', async () => {
  const { game, lineup } = createLegs(startWorker)
  await lineup.prepare(level(20))
  store.fail = new Error('zapis')
  const setup = { series, rival: { kind: 'level', sd: 20 }, starts: 'player', replaces: null } as const
  const playing = newGame(game)
  await expect(playing.start(setup)).rejects.toThrow('zapis')
  expect(workers[0].terminated).toBe(false)
  lineup.dispose()
  expect(workers[0].terminated).toBe(true)
})
