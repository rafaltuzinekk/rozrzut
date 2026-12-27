import { type ReactNode, useMemo } from 'react'
import { Board, WHOLE_BOARD } from '../board/Board'
import { type Point, segmentAt } from '../engine/board'
import type { Cov } from '../engine/profile'
import { interruptedLeg } from '../game/legs'
import { readiness } from '../game/readiness'
import { useLegs } from '../game/useLegs'
import { legWords } from '../game/words'
import { legLink, seriesLink } from '../routes'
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

interface Action {
  name: string
  link: string
}

/**
 * Główny przycisk prowadzi do gry, gdy da się grać, a wcześniej do serii. Pod nim są ekrany gracza.
 * Przerwany leg ma własny profil, więc można do niego wrócić także bez profilu z obecnych serii.
 */
export function Actions() {
  const { all, error } = useSeries()
  const legs = useLegs()
  const series = seriesToResume(all ?? [])
  const leg = interruptedLeg(legs.all ?? [])
  const thrown = all?.some(({ throws }) => throws.length > 0) ?? false
  const { status } = useMemo(() => readiness(all ?? []), [all])
  const playable = status === 'ready'
  // Zanim baza odpowie, nie wiadomo, dokąd prowadzą przyciski, więc tylko trzymają miejsce.
  const waiting = (all === null && error === null) || (legs.all === null && legs.error === null)

  let measure: Action = { name: 'Zmierz siebie', link: '#cel' }
  if (series) measure = { name: 'Wróć do serii', link: seriesLink(series.id) }
  else if (playable) measure = { name: 'Nowa seria', link: '#nowa-seria' }
  let [main, other]: [Action, Action?] = [measure]
  if (leg) [main, other] = [{ name: 'Wróć do lega', link: legLink(leg.id) }, playable ? { name: 'Nowy leg', link: '#gra' } : measure]
  else if (playable) [main, other] = [{ name: 'Zagraj lega', link: '#gra' }, measure]

  const kind = `${thrown ? 'actions-player' : ''} ${other ? 'actions-game' : ''}`
  return (
    <div className={`actions ${kind}`} style={waiting ? { visibility: 'hidden' } : undefined}>
      {leg ? (
        <p className="resume">{legWords(leg)}</p>
      ) : (
        series && (
          <p className="resume">
            {targetName(series.target)}, {series.throws.length} z {FULL_SERIES} lotek
          </p>
        )
      )}
      <a href={main.link} className="button button-main">
        {main.name}
      </a>
      {other && (
        <a href={other.link} className="button">
          {other.name}
        </a>
      )}
      {thrown ? (
        <nav>
          {status !== 'few' ? (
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
        <a href="#przyklad" className="button button-example">
          Zobacz przykład
        </a>
      )}
    </div>
  )
}
