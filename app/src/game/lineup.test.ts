import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SERIES_CASES } from '../profileCases'
import { EngineWorker, MemoryStore, play, savedLeg, settled } from './fakes'
import { courseOf, type Rival } from './legs'
import { createSession, type Session } from './session'
import { LegOpenError } from './store'

const { series } = SERIES_CASES.find(({ name }) => name === 'dwa cele z pudłami i odbitymi')!
const level = (sd: number): Rival => ({ kind: 'level', sd })
const GHOST: Rival = { kind: 'ghost' }

let store: MemoryStore
let workers: EngineWorker[]
let session: Session
/** Czy nowy Worker od początku zatrzymuje odpowiedzi. */
let holdNew: boolean
beforeEach(() => {
  store = new MemoryStore()
  workers = []
  holdNew = false
  session = createSession({
    store,
    startWorker: () => {
      workers.push(new EngineWorker(holdNew))
      return workers.at(-1)!
    },
    page: { hidden: () => false, watch: () => () => {} },
  })
})
afterEach(() => session.close())

const flush = async () => {
  for (let i = 0; i < 60; i++) await null
}
const chosen = async (rival: Rival) => {
  session.lineup.choose({ series, rival })
  await flush()
  expect(session.lineup.state().status).toBe('ready')
}
/** Kogo Worker miał policzyć: rozrzut rywala z suwaka albo „gracz”. */
const asked = () =>
  workers[0].asked.flatMap((request) =>
    request.type === 'prepare' ? ['series' in request.player ? 'gracz' : Math.sqrt(request.player.shared.cov![0])] : [],
  )

describe('szansa przed legiem', () => {
  it('liczy się w tle dla obu zaczynających, a suma szans gracza i Ducha to 1', async () => {
    const { lineup } = session
    expect(lineup.state()).toMatchObject({ status: 'idle', chances: null })
    lineup.choose({ series, rival: GHOST })
    expect(lineup.state()).toMatchObject({ status: 'computing', chances: null, player: null })
    await flush()
    const { status, chances, player } = lineup.state()
    expect(status).toBe('ready')
    expect(chances!.player).toBeGreaterThan(0.5)
    expect(chances!.player + chances!.rival).toBeCloseTo(1, 12)
    // Cel i profil gracza, czyli także Ducha, do tarczy na ekranie wyboru.
    expect(player!.aim).toHaveLength(2)
    expect(player!.profile.shared.cov).toHaveLength(3)
    expect(asked()).toEqual(['gracz'])
  })

  it('te same szanse ma potem leg', async () => {
    await chosen(level(20))
    const { chances } = session.lineup.state()
    for (const starts of ['player', 'rival'] as const) {
      const open = [...store.legs.values()].find((leg) => leg.open)
      expect(await session.lineup.start(starts, open?.id ?? null)).toBe(true)
      await settled(session.game)
      expect(session.game.state().view!.chances[0]).toBe(chances![starts])
    }
  })

  it('z szybkich zmian liczy tylko najnowszą, a gracza raz', async () => {
    holdNew = true
    const { lineup } = session
    for (let sd = 20; sd <= 30; sd++) lineup.choose({ series, rival: level(sd) })
    // Gracz już się liczy, gdy suwak dalej się zmienia.
    expect(asked()).toEqual(['gracz'])
    workers[0].release()
    await flush()
    expect(asked()).toEqual(['gracz', 'gracz', 30])
    expect(workers[0].computed).toBe(2)
    expect(lineup.state().status).toBe('ready')
    expect(workers).toHaveLength(1)
  })

  it('spóźniony wynik poprzedniego wyboru nie trafia na ekran', async () => {
    const { lineup } = session
    await chosen(level(20))
    const strong = lineup.state().chances!.player
    workers[0].held = []
    lineup.choose({ series, rival: level(21) })
    lineup.choose({ series, rival: level(45) })
    const seen: number[] = []
    lineup.subscribe(() => seen.push(lineup.state().chances?.player ?? -1))
    workers[0].release()
    await flush()
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBeGreaterThan(strong)
  })

  it('ten sam wybór drugi raz niczego nie liczy ani nie czyści', async () => {
    await chosen(level(20))
    const before = session.lineup.state()
    const { length } = workers[0].asked
    session.lineup.choose({ series: structuredClone(series), rival: level(20) })
    expect(session.lineup.state()).toBe(before)
    expect(workers[0].asked).toHaveLength(length)
  })

  it('po awarii można spróbować jeszcze raz', async () => {
    holdNew = true
    session.lineup.choose({ series, rival: level(20) })
    const started = session.lineup.start('player', null)
    workers[0].crash()
    expect(await started).toBe(false)
    expect(session.lineup.state()).toMatchObject({ status: 'failed', starting: false, error: { message: 'awaria' } })
    holdNew = false
    session.lineup.retry()
    await flush()
    expect(session.lineup.state().status).toBe('ready')
  })
})

describe('start', () => {
  it('naciśnięty w trakcie liczenia rusza sam, gdy się skończy', async () => {
    holdNew = true
    const { lineup, game } = session
    lineup.choose({ series, rival: level(20) })
    const started = lineup.start('rival', null)
    expect(lineup.state()).toMatchObject({ status: 'computing', starting: true })
    // Drugie dotknięcie nic nie zmienia.
    expect(await lineup.start('rival', null)).toBe(false)
    expect(store.legs.size).toBe(0)
    workers[0].release()
    expect(await started).toBe(true)
    expect(lineup.state().starting).toBe(false)
    expect(game.state().leg).toMatchObject({ starts: 'rival', rival: { sd: 20 }, open: 1 })
    expect(store.legs.size).toBe(1)
  })

  it.each<[string, (session: Session) => void]>([
    ['zmiana rywala', ({ lineup }) => lineup.choose({ series, rival: level(25) })],
    ['zmiana tego, kto zaczyna', ({ lineup }) => lineup.cancel()],
    ['wyjście', (one) => one.close()],
  ])('czekający odwołuje %s', async (_, change) => {
    store.legs.set('leg', savedLeg())
    holdNew = true
    session.lineup.choose({ series, rival: level(20) })
    const started = session.lineup.start('player', 'leg')
    change(session)
    expect(session.lineup.state().starting).toBe(false)
    workers[0].release()
    expect(await started).toBe(false)
    await flush()
    expect([...store.legs.keys()]).toEqual(['leg'])
    expect(store.writes).toBe(0)
  })

  it('po wyjściu Worker się kończy', async () => {
    holdNew = true
    session.lineup.choose({ series, rival: level(20) })
    session.close()
    expect(workers[0].terminated).toBe(true)
    expect(session.lineup.state().status).toBe('idle')
  })

  it('błąd zapisu wraca do ekranu, a ponowienie niczego nie liczy', async () => {
    await chosen(level(20))
    store.fail = new Error('zapis')
    await expect(session.lineup.start('player', null)).rejects.toThrow('zapis')
    expect(session.lineup.state()).toMatchObject({ status: 'ready', starting: false })
    store.fail = null
    expect(await session.lineup.start('player', null)).toBe(true)
    await expect(session.lineup.start('player', null)).rejects.toThrow(LegOpenError)
    expect(workers).toHaveLength(1)
    expect(workers[0].computed).toBe(2)
  })

  it('wybór, start i rewanż z tym samym rywalem przygotowują dwóch graczy, a nie sześciu', async () => {
    const { lineup, game } = session
    await chosen(level(20))
    await lineup.start('player', null)
    await play(game)
    expect(game.state().status).toBe('finished')
    lineup.choose({ series: structuredClone(series), rival: level(20) })
    expect(await lineup.start('rival', null)).toBe(true)
    await settled(game)
    expect(game.state()).toMatchObject({ status: 'playing', position: { side: 'rival' } })
    expect(workers).toHaveLength(1)
    expect(workers[0].computed).toBe(2)
    expect(store.legs.size).toBe(2)
  })

  it('po nieudanym zapisie rewanżu wznowiony leg cofa się do tej samej szansy, bez liczenia od nowa', async () => {
    const { lineup, game, turns } = session
    await chosen(level(20))
    await lineup.start('player', null)
    await play(game)
    const leg = game.state().leg!
    const last = leg.darts.findLastIndex((_, i) => courseOf(leg).steps[i].side === 'player')
    store.fail = new Error('zapis')
    await expect(lineup.start('rival', null)).rejects.toThrow('zapis')
    store.fail = null
    expect(game.state().status).toBe('idle')
    expect(turns.state().leg).toBeNull()
    await game.resume(leg)
    expect(turns.state()).toMatchObject({ status: 'finished', leg: { id: leg.id }, canUndo: true })
    await game.undo()
    await settled(game)
    expect(game.state().view!.chances[0]).toBeCloseTo(leg.darts[last].chance, 6)
    expect(workers[0].computed).toBe(2)
  })

  it('rewanż po odświeżeniu ekranu końca liczy tylko raz', async () => {
    await session.game.resume({ ...savedLeg(), darts: [] })
    await flush()
    // Leg ma profil sprzed nowych serii, więc gracz to ktoś inny, ale rywal jest ten sam.
    await chosen(level(20))
    expect(workers[0].computed).toBe(3)
    expect(await session.lineup.start('player', null)).toBe(true)
    expect(workers[0].computed).toBe(3)
  })
})
