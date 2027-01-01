import { type ReactNode, useCallback, useEffect, useId, useState } from 'react'
import type { LegView } from '../engine/legEngine'
import { BackArrow } from '../Header'
import { saveChoice, savedChoice } from '../history'
import { type Mark, OFF_BOARD, segmentName } from '../series/marks'
import { Problem } from '../series/Problem'
import { useSaving } from '../series/saving'
import { AimPicker } from './AimPicker'
import { LEG_CHART, legChart } from './charts'
import { LegBoard } from './LegBoard'
import { balance, type Rival, type StoredLeg } from './legs'
import type { Course, Side } from './rules'
import { average, lastVisit, latestVisit, type Visit } from './stats'
import type { Picture, ShownVisit, Turns } from './turns'
import { keepScreenOn } from './wakeLock'
import { planBWords, rivalName, shares, throwsWords, wayWords } from './words'

/** Wybór „Cała tarcza” zapisany w historii. Nowy leg to nowy wpis, więc zaczyna od zbliżenia. */
const WHOLE = 'cała tarcza'

interface PlayScreenProps extends Picture {
  leg: StoredLeg
  position: Course
  visit: ShownVisit
  scores: Readonly<Record<Side, number>>
  turns: Turns
  legs: readonly StoredLeg[]
}

/** Trwający leg. Obraz podejścia jest gotowy, więc ekran tylko go rysuje. */
export function PlayScreen({ status, leg, position, visit, scores, chances, accepts, canUndo, turns, legs }: PlayScreenProps) {
  const { slow } = useSaving()
  const [whole, setWhole] = useState(() => savedChoice() === WHOLE)
  const mark = useCallback((placed: Mark) => void turns.mark(placed), [turns])
  useEffect(() => keepScreenOn(), [])
  /** Leg, dla którego otwarto zmianę celu. Każda zmiana lega i awaria obliczeń ją zamyka. */
  const [choosingFor, setChoosingFor] = useState<StoredLeg | null>(null)
  const choosing = choosingFor === leg && accepts
  if (choosingFor && !choosing) setChoosingFor(null)
  const choose = (name: string) => {
    turns.choose(name)
    setChoosingFor(null)
  }

  const mine = visit.side === 'player'
  const { rival } = leg
  const won = balance(legs, rival, new Date(leg.start))
  const zoom = () => {
    saveChoice(whole ? '' : WHOLE)
    setWhole(!whole)
  }
  const running = visit.darts.length ? latestVisit(position, leg.darts) : null
  const panel = (side: Side, name: string) => {
    const throws = visit.side === side
    return (
      <ScorePanel
        side={side}
        name={name}
        won={won[side]}
        score={scores[side]}
        inHand={throws ? visit.inHand : null}
        visit={throws ? running : lastVisit(position, leg.darts, side)}
      />
    )
  }
  return (
    <main className="play">
      {status === 'failed' && (
        <Problem onRetry={() => void turns.retry()}>Nie udało się policzyć szans. Lotki są zapisane.</Problem>
      )}
      <div className="leg-board">
        <div className="leg-board-face" inert={slow}>
          <LegBoard leg={leg} visit={visit} whole={whole} onMark={accepts ? mark : null} onChoose={choosing ? choose : null} />
        </div>
        <BackArrow />
        {!choosing && (
          <button type="button" className="corner" onClick={mine ? zoom : turns.skip}>
            {!mine ? 'Pomiń' : whole ? 'Zbliżenie' : 'Cała tarcza'}
          </button>
        )}
      </div>
      <Way view={visit.view} side={visit.side} average={average(position, 'player')} waiting={status !== 'failed'} />
      <div className="leg-scores">
        {panel('rival', rivalName(rival))}
        {panel('player', 'Ty')}
      </div>
      {choosing && visit.view ? (
        <AimPicker view={visit.view} choices={turns.choices} onChoose={choose} onCancel={() => setChoosingFor(null)} />
      ) : (
        <>
          <Chances chances={chances} rival={rival} />
          <div className="plan-b">
            {mine && visit.view && <PlanB view={visit.view} />}
            {!mine && <span>{throwsWords(rival)}</span>}
          </div>
          <div className="leg-buttons">
            <button type="button" className="button" disabled={!accepts || slow} onClick={() => setChoosingFor(leg)}>
              Zmień cel
            </button>
            <button type="button" className="button" disabled={!accepts || slow} onClick={() => mark(OFF_BOARD)}>
              Pudło
            </button>
            <button type="button" className="button button-undo" disabled={!canUndo || slow} onClick={() => void turns.undo()}>
              Cofnij
            </button>
          </div>
        </>
      )}
    </main>
  )
}

interface ScorePanelProps {
  side: Side
  name: string
  /** Legi wygrane tego dnia. */
  won: number
  score: number
  /** Lotki w ręce tego, kto rzuca. null: rzuca druga strona, więc panel jest mały. */
  inHand: number | null
  /** W dużym panelu to podejście, a w małym poprzednie. null: jeszcze bez lotek. */
  visit: Visit | null
}

function ScorePanel({ side, name, won, score, inHand, visit }: ScorePanelProps) {
  const own = side === 'player' ? 'counter' : 'rival'
  const throws = inHand !== null
  return (
    <section className={`panel ${side === 'player' ? 'counter' : 'rival-row'} ${throws ? `panel-throws ${own}-throws` : ''}`} aria-label={name}>
      <div className="panel-player">
        <strong>{name}</strong>
        <span className="legs">
          legi <b className="won">{won}</b>
        </span>
        {throws && <Thrown visit={visit} />}
      </div>
      {throws && <span className="in-hand">Lotki w ręce: {inHand}</span>}
      {!throws && visit && (
        <div className="last-visit">
          <ol aria-label="Poprzednie podejście">
            {[0, 1, 2].map((i) => (
              <li key={i}>{visit.segments[i] && segmentName(visit.segments[i])}</li>
            ))}
          </ol>
          <b className={visit.points === 'bust' ? 'bust' : undefined}>{visit.points}</b>
        </div>
      )}
      <b className={`panel-score ${own}-score`} aria-live={side === 'player' ? 'polite' : undefined}>
        {score}
      </b>
    </section>
  )
}

/** Trwające podejście: pola wypełniają się po każdej lotce, a puste to lotki w ręce. */
function Thrown({ visit }: { visit: Visit | null }) {
  const segments = visit?.segments ?? []
  const look = (i: number) => [i === segments.length - 1 && 'latest', segments[i] === '0' && 'miss'].filter(Boolean).join(' ')
  return (
    <>
      <ol className="thrown" aria-label="To podejście">
        {[0, 1, 2].map((i) => (
          <li key={i} className={look(i)}>
            {segments[i] && segmentName(segments[i])}
          </li>
        ))}
      </ol>
      {visit && (
        <b className="sum">
          {visit.points !== 'bust' && <span>razem </span>}
          {visit.points}
        </b>
      )}
    </>
  )
}

interface WayProps {
  view: LegView | null
  side: Side
  average: number | null
  /** Czy brak drogi znaczy, że się liczy. */
  waiting: boolean
}

function Way({ view, side, average, waiting }: WayProps) {
  let content: ReactNode = waiting && <p>Liczymy szanse…</p>
  if (view) {
    const words = wayWords(view, side, average)
    content = (
      <>
        <ol className={side === 'player' ? 'cells' : 'cells cells-rival'}>
          {view.route.map(({ name }, i) => (
            <li key={i} className={i ? 'cell' : 'cell cell-next'}>
              <span>{name}</span>
            </li>
          ))}
        </ol>
        {words && (
          <p>
            <b>{words.value}</b>
            {words.label}
            {words.rest && <span className="way-rest">{words.rest}</span>}
          </p>
        )}
      </>
    )
  }
  return (
    <section className="way" aria-label="Droga">
      {content}
    </section>
  )
}

function PlanB({ view }: { view: LegView }) {
  const options = planBWords(view)
  if (!options.length) return null
  return (
    <>
      <span>Plan B</span>
      {options.map(({ after, aim }) => (
        <p key={after}>
          {after} <b>{aim}</b>
        </p>
      ))}
    </>
  )
}

function Chances({ chances, rival }: { chances: readonly number[]; rival: Rival }) {
  const id = useId()
  const chart = legChart(chances)
  const { width, height, left, right, middle } = LEG_CHART
  if (!chart) return <section className="chances" aria-label="Szansa na lega" />
  const [own, other] = shares(chances[chances.length - 1])
  return (
    <section className="chances">
      <h2>Szansa na lega</h2>
      <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <clipPath id={`${id}-above`}>
          <rect width={width} height={middle} />
        </clipPath>
        <clipPath id={`${id}-below`}>
          <rect y={middle} width={width} height={height - middle} />
        </clipPath>
        <path d={chart.area} className="chances-ahead" clipPath={`url(#${id}-above)`} />
        <path d={chart.area} className="chances-behind" clipPath={`url(#${id}-below)`} />
        <path d={`M${left} ${middle}H${right}`} className="chances-even" />
        <path d={chart.line} className="chances-line" />
        <circle cx={chart.end.x} cy={chart.end.y} r="6" />
      </svg>
      <p>
        <strong>{own}</strong>
        <span>
          {rivalName(rival)} {other}
        </span>
      </p>
    </section>
  )
}
