// Części wspólne ekranu startowego i przykładu.

import type { ReactNode } from 'react'
import { Board, WHOLE_BOARD } from '../board/Board'
import { type Point, segmentAt } from '../engine/board'
import type { Cov } from '../engine/profile'
import { seriesLink } from '../routes'
import { FULL_SERIES, seriesToResume } from '../series/series'
import { useSeries } from '../series/useSeries'
import { targetName } from '../series/words'
import type { Aim } from './startData'
import { points } from './words'

const BOARD_SIZE = { width: 390, height: 386 }

export function Title({ back, children }: { back?: ReactNode; children: ReactNode }) {
  return (
    <header className="title">
      {back}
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

/** Główny przycisk prowadzi do niedokończonej serii albo zaczyna nową. */
export function Actions({ children }: { children: ReactNode }) {
  const { all, error } = useSeries()
  const series = seriesToResume(all ?? [])
  // Zanim baza odpowie, nie wiadomo, dokąd prowadzi przycisk, więc tylko trzyma miejsce.
  const waiting = all === null && error === null
  return (
    <div className="actions">
      {series && (
        <p className="resume">
          {targetName(series.target)}, {series.throws.length} z {FULL_SERIES} lotek
        </p>
      )}
      <a
        href={series ? seriesLink(series.id) : '#cel'}
        className="button button-main"
        style={waiting ? { visibility: 'hidden' } : undefined}
      >
        {series ? 'Wróć do serii' : 'Zmierz siebie'}
      </a>
      {children}
    </div>
  )
}
