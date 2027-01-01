// Prowadzenie lega dla ekranu gry: przygotowanie graczy, szansa i droga po każdej lotce, zapis, lotki
// rywala, cofanie i wznowienie. Żyje poza Reactem. Reguły są w docs/SPEC.md, sekcja „Gra”.
//
// Prawdą jest baza: stan zmienia się dopiero po potwierdzonym zapisie. Worker tylko liczy, więc jego
// utrata niczego nie zabiera.

import { createLeg, type Leg } from '../engine/leg'
import type { AimChoice, LegState, LegView, PlayerProfile } from '../engine/legEngine'
import type { Series } from '../engine/throws'
import type { Mark } from '../series/marks'
import { courseOf, legDart, type Rival, type StoredLeg } from './legs'
import { type Course, lastPlayerDart, type Side } from './rules'
import { levelProfile, playersOf, simulateDart } from './simulate'
import * as database from './store'

export type GameStore = Pick<typeof database, 'readLeg' | 'startLeg' | 'saveDart' | 'undoDart' | 'watchLegs'>

export interface GameState {
  /**
   * preparing: gracze się liczą, a wznowiony leg już widać. gone: lega usunięto w innej karcie.
   * failed: Worker zawiódł, leg jest zapisany, a retry próbuje jeszcze raz.
   */
  status: 'idle' | 'preparing' | 'playing' | 'finished' | 'gone' | 'failed'
  leg: StoredLeg | null
  /** Czyja kolej, wyniki, lotki w ręce i cały przebieg. */
  position: Course | null
  /** Szanse, droga i plan B rzucającego. null, dopóki się liczą i po końcu lega. */
  view: LegView | null
  canUndo: boolean
  /** Dlaczego status to failed. */
  error: unknown
}

export interface GameSetup {
  /** Serie gracza. Leg zapamiętuje policzony z nich profil. */
  series: readonly Series[]
  rival: Rival
  starts: Side
  /** Niedokończony leg, na którego usunięcie gracz się zgodził. */
  replaces: string | null
}

/**
 * Lotki i cofnięcia idą po kolei. false znaczy, że akcja nie pasowała już do stanu lega, np. rzuca
 * druga strona. Błąd zapisu odrzuca obietnicę, a stan zostaje taki jak w bazie.
 */
export interface Game {
  state(): GameState
  subscribe(listener: () => void): () => void
  /**
   * Przygotowuje graczy i zapisuje nowy leg. false, gdy w międzyczasie zaczęto albo zamknięto co innego
   * albo gdy leg z poprzedniego wywołania właśnie się zapisuje.
   */
  start(setup: GameSetup): Promise<boolean>
  /** Wraca do lega z bazy. */
  resume(leg: StoredLeg): Promise<void>
  /** Lotka gracza. */
  mark(mark: Mark): Promise<boolean>
  /** Następna lotka rywala. Kiedy ma polecieć, decyduje ekran. */
  throwRival(): Promise<boolean>
  undo(): Promise<boolean>
  /**
   * Gracz celuje w to pole zamiast w cel programu. Do odpowiedzi Workera widać poprzedni cel. Pole programu
   * kasuje wybór. Nic nie robi, gdy rzuca rywal albo cel jeszcze się liczy.
   */
  choose(name: string): void
  /** Pola do zmiany celu, od największej szansy, bez pola programu. null, gdy leg zmienił się w międzyczasie. */
  choices(): Promise<AimChoice[] | null>
  /** Po błędzie Workera przygotowuje graczy jeszcze raz. */
  retry(): Promise<void>
  /** Wyjście z gry: zwalnia graczy w Workerze. Leg zostaje w bazie. */
  close(): void
}

interface Dependencies {
  store: GameStore
  /** Dostęp do Workera. Ten sam Worker może w tym czasie liczyć szansę dla innego rywala. */
  leg: Leg
  now(): Date
  newId(): string
  newSeed(): number
}

/** Pole wybrane przez gracza. instead to pole programu z chwili zmiany, a po cofnięciu null do odpowiedzi Workera. */
interface Choice {
  name: string
  instead: string | null
}

const IDLE: GameState = { status: 'idle', leg: null, position: null, view: null, canUndo: false, error: null }

/** Profil gracza z początku lega albo profil rywala. */
export function profileOf({ play, rival }: StoredLeg, side: Side): PlayerProfile {
  if (side === 'rival' && rival.kind === 'level') return levelProfile(rival.sd)
  if (!play) throw new Error('leg z pliku nie ma profilu')
  return play.profile
}

/** Lotka z ziarna za tego, czyja jest kolej: za rywala, a w pokazie także za gracza. */
export function simulatedMark(leg: StoredLeg, { side, visit, darts }: Course, view: LegView): Mark {
  if (!leg.play) throw new Error('leg z pliku nie ma ziarna')
  return simulateDart(profileOf(leg, side), view.route[0].point, { seed: leg.play.seed, side, visit, dart: 4 - darts })
}

const legState = ({ side, scores, remaining, darts }: Course): LegState => ({
  thrower: side === 'player' ? 0 : 1,
  scores: [scores.player, scores.rival],
  remaining,
  darts,
})

const defaults = (): Dependencies => ({
  store: database,
  leg: createLeg(),
  now: () => new Date(),
  newId: () => crypto.randomUUID(),
  newSeed: () => crypto.getRandomValues(new Uint32Array(1))[0],
})

/** Bez podanego dostępu gra ma własnego Workera. */
export function createGame(given: Partial<Dependencies> = {}): Game {
  const { store, leg: worker, now, newId, newSeed } = { ...defaults(), ...given }
  let state = IDLE
  const listeners = new Set<() => void>()
  /** Rośnie przy każdym starcie, wznowieniu i zamknięciu. Odpowiedzi z poprzednich przepadają. */
  let session = 0
  let prepared = false
  /** Worker zawiódł, a gracze nie są jeszcze przygotowani na nowo. Zostaje także pod wynikiem skończonego lega. */
  let crashed = false
  /** Sesja, której nowy leg właśnie się zapisuje. */
  let saving: number | null = null
  let viewing: Promise<void> = Promise.resolve()
  let choice: Choice | null = null
  /** Ostatnia akcja w kolejce. Nigdy nie kończy się błędem. */
  let queue: Promise<unknown> = Promise.resolve()
  /** Rośnie po błędzie zapisu: lotki, które już czekały, przepadają. */
  let failures = 0
  let stopWatching: (() => void) | null = null

  function publish(change: Partial<GameState>): void {
    state = { ...state, ...change }
    for (const listener of listeners) listener()
  }

  function begin(): number {
    session += 1
    prepared = crashed = false
    choice = null
    stopWatching ??= store.watchLegs(() => void enqueue(refresh).catch(() => {}))
    return session
  }

  /** Co zostaje z wyboru celu po zmianie lega. Czy program poleca dalej to samo pole, sprawdza Worker. */
  function choiceAfter({ darts }: StoredLeg, { side, visit, winner }: Course): Choice | null {
    const { leg, position } = state
    if (!leg || !position || winner || side !== 'player') return null
    const count = darts.length
    if (count < leg.darts.length) {
      // Druga karta mogła po cofnięciu rzucić inną lotkę. Wtedy to już nie jest stan sprzed tej z naszego lega.
      const undone = position.steps[count].side === 'player' && darts.at(-1)?.time === leg.darts[count - 1]?.time
      return undone ? { name: leg.darts[count].aim.name, instead: null } : null
    }
    return choice?.instead && position.side === 'player' && position.visit === visit ? choice : null
  }

  /** Pokazuje leg w stanie z bazy i pyta o jego szansę. */
  function show(leg: StoredLeg): void {
    if (leg.updated === state.leg?.updated && leg.id === state.leg.id) return
    const position = courseOf(leg)
    choice = choiceAfter(leg, position)
    const waiting = crashed ? 'failed' : prepared ? 'playing' : 'preparing'
    publish({
      status: position.winner ? 'finished' : waiting,
      leg,
      position,
      view: null,
      canUndo: Boolean(leg.play) && lastPlayerDart(position) !== null,
    })
    ask()
  }

  /** Pyta Workera o obecny stan. Odpowiedź, która przyjdzie po następnej zmianie lega, przepada. */
  function ask(): void {
    const { leg, position } = state
    if (!prepared || !leg || !position || position.winner) return
    const aim = choice ? { name: choice.name, instead: choice.instead ?? undefined } : undefined
    viewing = worker.view(legState(position), aim).then(
      (view) => {
        if (!view || state.leg !== leg) return
        choice = choice && view.instead && { name: choice.name, instead: view.instead.name }
        publish({ view })
      },
      (error) => {
        if (state.leg === leg) fail(error)
      },
    )
  }

  function fail(error: unknown): void {
    prepared = false
    crashed = true
    publish({ status: 'failed', view: null, error })
  }

  /** Czyta leg z bazy jeszcze raz: po zmianie w innej karcie i po nieudanym zapisie. */
  async function refresh(): Promise<void> {
    const [mine, id] = [session, state.leg?.id]
    if (id === undefined) return
    const leg = await store.readLeg(id)
    if (mine !== session) return
    if (leg) show(leg)
    else publish({ status: 'gone', view: null, canUndo: false })
  }

  function enqueue<T>(action: () => Promise<T>): Promise<T> {
    const result = queue.then(action)
    queue = result.catch(() => {})
    return result
  }

  /** Zmiana lega w kolejce. save zwraca leg z bazy albo null, gdy akcja nie pasuje do stanu. */
  function change(save: (leg: StoredLeg, position: Course) => Promise<StoredLeg | null>): Promise<boolean> {
    const [mine, before] = [session, failures]
    return enqueue(async () => {
      if (mine !== session || before !== failures) return false
      try {
        const { leg, position } = state
        if (!leg || !position || state.status === 'gone') return false
        const saved = await save(leg, position)
        if (!saved) return false
        if (mine === session) show(saved)
        return saved.updated !== leg.updated
      } catch (error) {
        failures += 1
        // Przyczyną bywa zmiana w innej karcie, więc ekran ma pokazać to, co jest w bazie.
        await refresh().catch(() => {})
        throw error
      }
    })
  }

  /** Stan, w którym gracz może zmienić cel. */
  function choosing() {
    const { status, leg, position, view } = state
    return status === 'playing' && leg && position?.side === 'player' && view ? { leg, position, view } : null
  }

  async function choices(): Promise<AimChoice[] | null> {
    const now = choosing()
    if (!now) return null
    try {
      const list = await worker.choices(legState(now.position))
      return state.leg === now.leg ? list : null
    } catch (error) {
      if (state.leg === now.leg) fail(error)
      return null
    }
  }

  const throwDart = (side: Side, hit: (leg: StoredLeg, position: Course, view: LegView) => Mark) =>
    change(async (leg, position) => {
      // Lotka zapisuje się z celem i szansą sprzed rzutu. Cofnięcie ich nie potrzebuje, więc nie czeka.
      // Wybór celu w trakcie czekania zastępuje pytanie następnym.
      let asked: Promise<void>
      do {
        asked = viewing
        await asked
      } while (asked !== viewing)
      if (state.leg !== leg) return null
      if (state.status === 'failed') throw state.error
      const { view } = state
      if (state.status !== 'playing' || !view || position.side !== side) return null
      const mark = hit(leg, position, view)
      const dart = legDart(mark, now().toISOString(), view.route[0], view.chances[0], view.finish)
      return store.saveDart(leg.id, leg.darts.length, dart, leg.updated)
    })

  /** Przygotowuje zapisany leg. Sam wynik i lotki widać od razu. */
  async function resume(leg: StoredLeg): Promise<void> {
    if (!leg.play) throw new Error('leg z pliku nie ma profilu, więc nie da się go grać dalej')
    const mine = begin()
    state = IDLE
    show(leg)
    // Zapis z poprzedniej sesji może jeszcze trwać i już się nie pokaże, więc po nim czytamy leg z bazy.
    void enqueue(refresh).catch(() => {})
    const player = profileOf(leg, 'player')
    try {
      const done = await worker.prepare([player, profileOf(leg, 'rival')])
      if (!done || mine !== session) return
      prepared = true
      if (state.status === 'preparing') publish({ status: 'playing' })
      ask()
    } catch (error) {
      if (mine === session) fail(error)
    }
  }

  function close(): void {
    session += 1
    prepared = false
    choice = null
    worker.dispose()
    stopWatching?.()
    stopWatching = null
    state = IDLE
    publish({})
  }

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async start({ series, rival, starts, replaces }) {
      // Drugie dotknięcie w trakcie zapisu: leg z pierwszego zaraz się pokaże.
      if (saving === session) return false
      const mine = begin()
      state = IDLE
      publish({ status: 'preparing' })
      try {
        const done = await worker.prepare(playersOf(series, rival))
        if (!done || mine !== session) return false
        const start = now().toISOString()
        const play = { seed: newSeed(), profile: done.profiles[0] }
        saving = mine
        const leg = await store
          .startLeg({ id: newId(), start, updated: start, starts, rival, darts: [], play, open: 1 }, replaces)
          .finally(() => {
            if (saving === mine) saving = null
          })
        if (mine !== session) return false
        prepared = true
        show(leg)
        return true
      } catch (error) {
        if (mine === session) close()
        throw error
      }
    },
    resume,
    mark: (mark) => throwDart('player', () => mark),
    throwRival: () => throwDart('rival', simulatedMark),
    undo: () =>
      change(async (leg, position) => {
        const last = lastPlayerDart(position)
        return last === null || !leg.play ? null : store.undoDart(leg.id, last, leg.darts[last])
      }),
    choose(name) {
      const now = choosing()
      if (!now) return
      const { instead, route } = now.view
      choice = { name, instead: instead?.name ?? route[0].name }
      ask()
    },
    choices,
    async retry() {
      if (state.status === 'failed' && state.leg) await resume(state.leg)
    },
    close,
  }
}
