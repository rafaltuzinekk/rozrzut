// Tempo podejść i to, które podejście widać. Słucha gry i daje ekranowi gotowy obraz: jedno ogłoszenie na
// lotkę, zawsze z kompletem liczb. Reguły są w docs/SPEC.md, sekcja „Ekrany gry”.

import type { AimChoice, LegView } from '../engine/legEngine'
import type { Mark } from '../series/marks'
import { closeProblem, save } from '../series/saving'
import type { Game, GameState } from './game'
import { LegChangedError, type LegDart, type StoredLeg } from './legs'
import type { Course, Side } from './rules'
import { currentScores } from './stats'

/** Odstęp przed pierwszą lotką rywala, przed każdą następną i po ostatniej. */
const FIRST_MS = 800
const NEXT_MS = 900
const LAST_MS = 900
/** Szansa po lotce liczy się kilka ms, chyba że Worker jest zajęty. Po tym czasie wynik widać bez niej. */
const LATE_MS = 100

export interface ShownVisit {
  side: Side
  /** Lotki tego podejścia, które już poleciały. */
  darts: LegDart[]
  /** Lotki w ręce. */
  inHand: number
  /** Droga, plan B i szanse tego, kto rzuca. null, dopóki się liczą. W przerwie po podejściu rywala: sprzed ostatniej lotki. */
  view: LegView | null
}

export interface Picture {
  status: GameState['status']
  leg: StoredLeg | null
  position: Course | null
  /** Podejście na ekranie. W przerwie po ostatniej lotce rywala to jeszcze jego. */
  visit: ShownVisit | null
  scores: Readonly<Record<Side, number>> | null
  /** Szanse gracza przed każdą lotką i teraz, a po końcu lega 1 albo 0. */
  chances: number[]
  /** Czy można zaznaczyć lotkę. */
  accepts: boolean
  canUndo: boolean
  error: unknown
}

/** Czy karta jest schowana i wiadomość, gdy to się zmienia. */
export interface Page {
  hidden(): boolean
  watch(listener: () => void): () => void
}

export interface Turns {
  state(): Picture
  subscribe(listener: () => void): () => void
  /** Ekran lega się otworzył, więc rywal może rzucać. Zwrócona funkcja go zatrzymuje. */
  enter(): () => void
  /** Lotka gracza. Mówi, czy się zapisała. */
  mark(mark: Mark): Promise<boolean>
  undo(): Promise<void>
  /** Zmiana celu i lista pól do wyboru, tak jak w grze. */
  choose(name: string): void
  choices(): Promise<AimChoice[] | null>
  /** Reszta podejścia rywala bez odstępów, a w przerwie po nim koniec przerwy. */
  skip(): void
  /** Po awarii obliczeń. */
  retry(): Promise<void>
}

const EMPTY: Picture = {
  status: 'idle', leg: null, position: null, visit: null, scores: null, chances: [], accepts: false, canUndo: false, error: null,
}

export const browserPage: Page = {
  hidden: () => document.hidden,
  watch(listener) {
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  },
}

export function createTurns(game: Game, page: Page = browserPage): Turns {
  let picture = EMPTY
  const listeners = new Set<() => void>()
  /** Jedyny zegar: odstęp przed lotką rywala, przerwa po niej albo czekanie na szansę. */
  let clock: ReturnType<typeof setTimeout> | null = null
  let entered = false
  /** Leg, po którego ostatniej lotce trwa przerwa: widać jeszcze podejście rywala. */
  let resting: StoredLeg | null = null
  let skipping = false
  /** Lotka rywala się zapisuje. */
  let throwing = false
  /** Zapis lotki rywala się nie udał i czeka na ponowienie. */
  let stuck = false
  let undoing = false

  function stop(): void {
    if (clock !== null) clearTimeout(clock)
    clock = null
  }

  function wait(ms: number, then: () => void): void {
    stop()
    clock = setTimeout(() => {
      clock = null
      then()
    }, ms)
  }

  function publish(next: Picture): void {
    picture = next
    for (const listener of listeners) listener()
  }

  /** Obraz stanu gry. rested: w przerwie zostaje podejście, które właśnie się skończyło. */
  function draw({ status, leg, position, view, canUndo, error }: GameState, rested = false): Picture {
    if (!leg || !position) return { ...EMPTY, status, error }
    const { side, visit } = rested ? position.steps[position.steps.length - 1] : position
    const darts = leg.darts.filter((_, i) => position.steps[i].side === side && position.steps[i].visit === visit)
    const over = rested || position.winner !== null
    const now = position.winner ? [position.winner === 'player' ? 1 : 0] : view ? [view.chances[0]] : []
    return {
      status: rested ? 'playing' : status,
      leg,
      position,
      visit: { side, darts, inHand: over ? 3 - darts.length : position.darts, view: rested ? (picture.visit?.view ?? null) : view },
      scores: currentScores(position),
      chances: [...leg.darts.map(({ chance }) => chance), ...now],
      accepts: !rested && status === 'playing' && side === 'player' && view !== null,
      canUndo,
      error,
    }
  }

  /** Czy ta zmiana to lotka, która skończyła podejście rywala, dotąd widoczne na ekranie. */
  function endsRivalVisit({ leg, position }: GameState): boolean {
    const before = picture.position?.steps.length
    if (picture.visit?.side !== 'rival' || picture.leg?.id !== leg?.id || !position || before === undefined) return false
    return position.steps.length === before + 1 && (position.side === 'player' || position.winner === 'rival')
  }

  function show(): void {
    const state = game.state()
    const rest = !skipping && (state.status === 'playing' || state.status === 'finished') && endsRivalVisit(state)
    resting = rest ? state.leg : null
    if (state.status !== 'playing' || state.position?.side !== 'rival') skipping = false
    publish(draw(state, rest))
    pace()
  }

  /** Zmiana w grze. Lotka bez policzonej szansy jeszcze się nie pokazuje, żeby droga nie znikała na chwilę. */
  function update(): void {
    if (undoing) return
    const state = game.state()
    if (resting && resting === state.leg && (state.status === 'playing' || state.status === 'finished')) {
      // W trakcie przerwy doszła szansa, na którą nie czekaliśmy.
      if (state.view && picture.chances.length === picture.leg!.darts.length) publish(draw(state, true))
      return
    }
    // Nowy leg się przygotowuje. Do jego startu zostaje poprzedni ekran.
    if (state.status === 'preparing' && !state.leg) return stop()
    if (stuck && state.leg !== picture.leg) {
      stuck = false
      closeProblem()
    }
    if (state.status === 'playing' && !state.view) wait(LATE_MS, show)
    else show()
  }

  /** Ustawia zegar na to, co ma się stać dalej, albo go zatrzymuje. */
  function pace(): void {
    const { status, view, position } = game.state()
    // Szansa się liczy i o następny krok zadba update.
    if (status === 'playing' && !view && !resting) return
    stop()
    if (!entered || page.hidden() || undoing) return
    if (resting) return wait(LAST_MS, endRest)
    if (status !== 'playing' || position?.side !== 'rival' || throwing || stuck) return
    if (skipping) void throwRival()
    else wait(position.darts === 3 ? FIRST_MS : NEXT_MS, throwRival)
  }

  function endRest(): void {
    resting = null
    show()
  }

  /**
   * Zapis z komunikatem, gdy się nie uda. O awarii obliczeń i o usuniętym legu mówi już sam ekran.
   * known to błąd, po którym wystarczy to, co gra sama odczytała z bazy.
   */
  async function attempt<T>(action: () => Promise<T>, failed: string, retry?: () => void, known?: (error: unknown) => boolean): Promise<T | null> {
    let result: T | null = null
    const saved = await save(async () => {
      try {
        result = await action()
      } catch (error) {
        const { status } = game.state()
        if (status !== 'failed' && status !== 'gone' && !known?.(error)) throw error
      }
    }, failed, retry)
    if (!saved && retry) stuck = true
    return result
  }

  async function throwRival(): Promise<void> {
    if (throwing) return
    stop()
    throwing = true
    stuck = false
    await attempt(
      () => game.throwRival(),
      'Lotka rywala nie została zapisana.',
      () => void throwRival(),
      // Druga karta była szybsza, a jej lotkę już widać.
      (error) => error instanceof LegChangedError,
    )
    throwing = false
    if (stuck && !entered) release()
    pace()
  }

  /** Komunikat z ponowieniem ma sens tylko na ekranie lega. */
  function release(): void {
    if (stuck) closeProblem()
    stuck = false
  }

  game.subscribe(update)

  return {
    state: () => picture,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    enter() {
      entered = true
      const unwatch = page.watch(pace)
      pace()
      return () => {
        entered = skipping = false
        unwatch()
        stop()
        release()
      }
    },
    async mark(mark) {
      if (!picture.accepts) return false
      return Boolean(await attempt(() => game.mark(mark), 'Lotka nie została zapisana. Zaznacz ją jeszcze raz.'))
    },
    async undo() {
      if (undoing) return
      // Rywal staje od razu, a nie dopiero wtedy, gdy cofnięcie dojdzie do bazy.
      undoing = true
      skipping = false
      stop()
      await attempt(() => game.undo(), 'Lotka nie została cofnięta.')
      undoing = false
      // Cofnięcie, także nieudane, kończy czekanie na ponowienie: rywal rzuca dalej według zegara.
      stuck = false
      update()
      pace()
    },
    skip() {
      if (picture.visit?.side !== 'rival' || picture.status !== 'playing') return
      if (resting) return endRest()
      skipping = true
      pace()
    },
    choose: (name) => game.choose(name),
    choices: () => game.choices(),
    retry: () => game.retry(),
  }
}
