// Części wspólne ekranu startowego i przykładu.

import { type ReactNode, useState } from 'react'
import { Board, WHOLE_BOARD } from '../board/Board'
import { type Point, segmentAt } from '../engine/board'
import type { Cov } from '../engine/profile'
import type { Aim } from './startData'
import { points } from './words'

const BOARD_SIZE = { width: 390, height: 386 }

export function Title({ children }: { children: ReactNode }) {
  return (
    <header className="title">
      <h1>Rozrzut</h1>
      <p>{children}</p>
    </header>
  )
}

export function StartBoard({ aim, shift, cov }: { aim: Point; shift: Point; cov: Cov }) {
  return (
    <div className="start-board">
      <Board
        label={`Tarcza. Najlepszy cel jest w polu ${segmentAt(...aim)}.`}
        size={BOARD_SIZE}
        camera={WHOLE_BOARD}
        aim={aim}
        spread={{ shift, cov }}
      />
    </div>
  )
}

export function Scores({ best, t20, children }: Pick<Aim, 'best' | 't20'> & { children?: ReactNode }) {
  return (
    <section className="scores">
      <dl aria-live="polite">
        <div className="score score-best">
          <dt>Najlepszy cel</dt>
          <dd>{points(best)}</dd>
        </div>
        <div className="score">
          <dt>Środek T20</dt>
          <dd>{points(t20)}</dd>
        </div>
      </dl>
      <p className="note">Punkty z trzech lotek</p>
      {children}
    </section>
  )
}

// Do czasu zapisu serii główny przycisk prowadzi do przykładu albo z powrotem do suwaka.
export function Actions({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState(false)
  return (
    <div className="actions">
      <p role="status">{asked && 'Zapis serii będzie w następnej wersji.'}</p>
      <button type="button" className="button" onClick={() => setAsked(true)}>
        Zmierz siebie
      </button>
      {children}
    </div>
  )
}
