import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Header } from '../Header'
import { segmentName } from '../series/marks'
import { Problem, storageProblem } from '../series/Problem'
import { useSaving } from '../series/saving'
import { useSeries } from '../series/useSeries'
import { points } from '../start/words'
import { type ChartLabel, END_CHART, endChart, VALUE_DROP } from './charts'
import { balance, courseOf, interruptedLeg, openLeg, type StoredLeg } from './legs'
import { ReplaceQuestion } from './ReplaceQuestion'
import { readiness } from './readiness'
import { type Course, otherSide } from './rules'
import type { Session } from './session'
import { average, bestVisit } from './stats'
import { useLegStart } from './useLegStart'
import { balanceWords, rivalName } from './words'

interface EndScreenProps {
  /** Zakończony leg. */
  leg: StoredLeg
  canUndo: boolean
  session: Session
  legs: readonly StoredLeg[]
}

/** Koniec lega: wynik, wykres szans i rewanż, który przygotowuje się w tle. */
export function EndScreen({ leg, canUndo, session, legs }: EndScreenProps) {
  const { lineup, turns } = session
  const { rival } = leg
  const { slow } = useSaving()
  const { all: series, error } = useSeries()
  const unready = useMemo(() => series !== null && readiness(series).status !== 'ready', [series])
  const { status, starting } = useSyncExternalStore(lineup.subscribe, lineup.state)
  const start = useLegStart(session, 'Rewanż się nie zaczął.')
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    if (series && !unready) lineup.choose({ series, rival })
  }, [lineup, series, unready, rival])

  const course = useMemo(() => courseOf(leg), [leg])
  // Odczyt z bazy trwa chwilę, więc wśród legów może jeszcze nie być tego albo jest sprzed ostatniej lotki.
  const others = legs.filter(({ id }) => id !== leg.id)
  const won = balance([...others, leg], rival, new Date(leg.start))
  const open = openLeg(others)
  const interrupted = interruptedLeg(others)
  const rematch = () => {
    if (series) void start(otherSide(leg.starts), open?.id ?? null)
  }
  return (
    <main className="end">
      {error !== null && <Problem>{storageProblem(error)}</Problem>}
      {status === 'failed' && !unready && (
        <Problem onRetry={lineup.retry}>Nie udało się policzyć szans na rewanż. Leg jest zapisany.</Problem>
      )}
      <Header>
        <h1>{course.winner === 'player' ? 'Wygrywasz' : 'Przegrywasz'}</h1>
        {/* Trwać może tylko jeden leg, więc przy innym cofnięcie by się nie udało. */}
        <button type="button" className="end-undo" disabled={!canUndo || slow || open !== undefined} onClick={() => void turns.undo()}>
          Cofnij
        </button>
      </Header>
      <p className="end-balance">
        {balanceWords(leg, new Date())}
        <strong>
          {won.player} : {won.rival}
        </strong>
      </p>
      <EndChart leg={leg} course={course} />
      <EndTable course={course} rival={rivalName(rival)} />
      {asked && interrupted ? (
        <ReplaceQuestion leg={interrupted} starting={starting} onReplace={rematch} />
      ) : (
        <div className="rival-bottom end-bottom">
          <button type="button" className="button button-main" disabled={unready} onClick={interrupted ? () => setAsked(true) : rematch}>
            {starting ? 'Zaczynamy…' : 'Rewanż'}
          </button>
          <a href="#gra" className="button">
            Zmień rywala
          </a>
        </div>
      )}
    </main>
  )
}

function EndChart({ leg: { darts }, course }: { leg: StoredLeg; course: Course }) {
  const { line, area, start, extreme, last, axis } = useMemo(() => {
    const chances = [...darts.map(({ chance }) => chance), course.winner === 'player' ? 1 : 0]
    return endChart(course, chances, segmentName(darts[darts.length - 1].segment))
  }, [darts, course])
  const { width, height, left, right, bottom, top } = END_CHART
  const middle = (top + bottom) / 2
  return (
    <svg className="end-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Twoja szansa na lega od pierwszej do ostatniej lotki">
      <path d={area} className="end-area" />
      <path d={`M${left} ${middle}H${right}`} className="end-even" />
      <path d={line} className="end-line" />
      <path d={`M${left - 10} ${bottom}H${right + 10}`} className="end-axis" />
      <path d={`M${start.point.x} ${start.stem[0]}V${start.stem[1]}`} className="end-stem" />
      <Label {...start} />
      {extreme && <Label {...extreme} inline />}
      <Label {...last} />
      <g className="end-visits">
        <text x={left} y={bottom + 24}>
          {axis[0]}
        </text>
        <text x={(left + right) / 2} y={bottom + 24} textAnchor="middle">
          {axis[1]}
        </text>
        <text x={right} y={bottom + 24} textAnchor="end">
          {axis[2]}
        </text>
      </g>
    </svg>
  )
}

/** Punkt wykresu z nazwą i wartością: pod nazwą albo, przy inline, obok niej. */
function Label({ point, x, y, anchor, name, value, inline = false }: ChartLabel & { inline?: boolean }) {
  return (
    <>
      <circle cx={point.x} cy={point.y} r="5" />
      <text x={x} y={y} textAnchor={anchor}>
        {name}
        {inline ? ' ' : null}
        <tspan className={inline ? 'end-value end-value-inline' : 'end-value'} {...(inline ? {} : { x, dy: VALUE_DROP })}>
          {value}
        </tspan>
      </text>
    </>
  )
}

function EndTable({ course, rival }: { course: Course; rival: string }) {
  const averages = [average(course, 'player'), average(course, 'rival')].map((value) => (value === null ? '–' : points(value)))
  const best = [bestVisit(course, 'player') ?? '–', bestVisit(course, 'rival') ?? '–']
  return (
    <table className="end-table">
      <thead>
        <tr>
          <th scope="col">Ty</th>
          <td />
          <th scope="col">{rival}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>{averages[0]}</td>
          <th scope="row">Średnia</th>
          <td>{averages[1]}</td>
        </tr>
        <tr>
          <td>{best[0]}</td>
          <th scope="row">Najlepsze podejście</th>
          <td>{best[1]}</td>
        </tr>
      </tbody>
    </table>
  )
}
