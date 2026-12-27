// Wszystko, co żyje od wyboru rywala przez lega do rewanżu: jeden Worker, gra, tempo podejść i następny leg.

import { createLegs, type LegWorker } from '../engine/leg'
import { createGame, type Game, type GameStore } from './game'
import { createLineup, type Lineup } from './lineup'
import * as database from './store'
import { browserPage, createTurns, type Page, type Turns } from './turns'

export interface Session {
  game: Game
  turns: Turns
  lineup: Lineup
  /** Wyjście z ekranów gry: kończy Workera i odwołuje czekający start. Leg zostaje w bazie. */
  close(): void
}

interface Dependencies {
  store: GameStore
  startWorker: () => LegWorker
  page: Page
}

export function createSession({ store = database, startWorker, page = browserPage }: Partial<Dependencies> = {}): Session {
  const legs = createLegs(startWorker)
  const game = createGame({ store, leg: legs.game })
  const lineup = createLineup(legs.lineup, game)
  return {
    game,
    turns: createTurns(game, page),
    lineup,
    close() {
      lineup.close()
      game.close()
    },
  }
}
