import { type ReactNode, useMemo } from 'react'
import { Board, WHOLE_BOARD } from '../board/Board'
import { type Point, segmentAt } from '../engine/board'
import { profileDarts, STAGES } from '../engine/estimate'
import type { Cov } from '../engine/profile'
import { seriesLink } from '../routes'
import { FULL_SERIES, seriesToResume } from '../series/series'
import { useSeries } from '../series/useSeries'
import { targetName } from '../series/words'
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

export function Scores({ best, t20 }: Pick<Aim, 'best' | 't20'>) {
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
    </section>
  )
}

/** Główny przycisk prowadzi do niedokończonej serii albo zaczyna nową, a pod nim są ekrany gracza. */
export function Actions() {
  const { all, error } = useSeries()
  const series = seriesToResume(all ?? [])
  const thrown = all?.some(({ throws }) => throws.length > 0) ?? false
  const hasProfile = useMemo(() => profileDarts(all ?? []) >= STAGES.initial, [all])
  // Zanim baza odpowie, nie wiadomo, dokąd prowadzą przyciski, więc tylko trzymają miejsce.
  const waiting = all === null && error === null
  return (
    <div className={thrown ? 'actions actions-player' : 'actions'} style={waiting ? { visibility: 'hidden' } : undefined}>
      {series && (
        <p className="resume">
          {targetName(series.target)}, {series.throws.length} z {FULL_SERIES} lotek
        </p>
      )}
      <a href={series ? seriesLink(series.id) : '#cel'} className="button button-main">
        {series ? 'Wróć do serii' : 'Zmierz siebie'}
      </a>
      {thrown ? (
        <nav>
          {hasProfile ? (
            <>
              <a href="#profil">Twój profil</a>
              <a href="#gdzie-celowac">Gdzie celować</a>
            </>
          ) : (
            <a href="#przyklad">Zobacz przykład</a>
          )}
          <a href="#serie">Twoje serie</a>
        </nav>
      ) : (
        <a href="#przyklad" className="button">
          Zobacz przykład
        </a>
      )}
    </div>
  )
}
