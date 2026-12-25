import { useCallback, useMemo } from 'react'
import { targetCenter } from '../engine/board'
import { profileDarts, STAGES } from '../engine/estimate'
import type { Throw } from '../engine/throws'
import { Header } from '../Header'
import { openInstead } from '../history'
import { parseRoute, seriesLink } from '../routes'
import { MarkBoard } from './MarkBoard'
import { BOUNCE, type Mark, OFF_BOARD, segmentName } from './marks'
import { Problem, storageProblem } from './Problem'
import { save, useSaving } from './saving'
import { FULL_SERIES } from './series'
import { addThrow, undoThrow, useSeries } from './useSeries'
import { darts, progressWords, targetName } from './words'

interface SeriesScreenProps {
  id: string
  /** Cel serii, która nie ma jeszcze żadnej lotki. */
  draft?: string
}

export function SeriesScreen({ id, draft }: SeriesScreenProps) {
  const { all, error } = useSeries()
  const { slow } = useSaving()
  const series = all?.find((one) => one.id === id)
  const target = series?.target ?? draft

  const mark = useCallback(
    async (placed: Mark) => {
      const one = { ...placed, time: new Date().toISOString() }
      const isNew = draft !== undefined
      const saved = await save(
        () => addThrow({ id, target: target! }, one, isNew),
        'Lotka nie została zapisana. Zaznacz ją jeszcze raz.',
      )
      // Seria jest już w bazie, więc odświeżenie strony ma prowadzić do niej. Gracz mógł już stąd wyjść.
      const route = parseRoute(location.hash)
      if (saved && isNew && route.screen === 'series' && route.id === id) openInstead(seriesLink(id))
    },
    [id, target, draft],
  )

  const throws = series?.throws
  const { current, hits, olderHits } = useMemo(() => split(throws ?? []), [throws])
  const profile = useMemo(() => profileDarts(all ?? []), [all])

  const unread = error !== null && <Problem>{storageProblem(error)}</Problem>
  // Bez aktualnego odczytu nie wiadomo, czy serii nie ma: mogła się właśnie zapisać.
  if (all === null || (target === undefined && error !== null)) {
    return (
      <main className="series series-gone">
        {unread}
        <Header parent="#serie">{null}</Header>
      </main>
    )
  }
  if (target === undefined) {
    return (
      <main className="series series-gone">
        <Header parent="#serie">{null}</Header>
        <div className="gone">
          <h1>Tej serii już nie ma</h1>
          <p>Mogła zostać usunięta w innej karcie.</p>
          <a href="#cel" className="button button-main">
            Wybierz cel
          </a>
        </div>
      </main>
    )
  }

  const count = throws?.length ?? 0
  const last = throws?.at(-1)
  const [goal, left] = progressWords(count, profile)
  const only = all.every((one) => one.id === id || one.throws.length === 0)
  const name = targetName(target)
  return (
    <main className="series">
      {unread}
      <Header parent="#serie">
        <h1 className="target">
          <span>{name}</span>
        </h1>
        <a href="#cel" className="change-target">
          Zmień cel
        </a>
      </Header>
      <section className="progress" aria-label="Postęp serii">
        <div className="count" aria-live="polite">
          <b>{count}</b>
          <p>
            <strong>{goal}</strong>
            <span>{left}</span>
          </p>
        </div>
        <div className="progress-bar">
          <i style={{ width: `${Math.min(100, (count / FULL_SERIES) * 100)}%` }} />
        </div>
        <div className="progress-marks" aria-hidden="true">
          {/* Etapy dotyczą całego profilu, więc na pasku serii są tylko wtedy, gdy to jedno i to samo. */}
          {only &&
            [STAGES.initial, STAGES.basic].map((stage) => (
              <span key={stage} style={{ left: `${(stage / FULL_SERIES) * 100}%` }}>
                {stage}
              </span>
            ))}
          <span>{FULL_SERIES}</span>
        </div>
      </section>
      <div className="series-board" inert={slow}>
        <MarkBoard
          label={`Tarcza, cel ${name}, ${darts(count)}. Przytrzymaj palec, żeby zobaczyć lupę. Lotka zapisze się, gdy puścisz.`}
          aim={targetCenter(target)}
          hits={hits}
          olderHits={olderHits}
          onMark={mark}
        />
      </div>
      <ol className="visit" aria-label="Bieżące podejście">
        {[0, 1, 2].map((i) => (
          <li key={i}>{current[i] && segmentName(current[i].segment)}</li>
        ))}
      </ol>
      <div className="series-actions">
        <button
          type="button"
          className="button"
          disabled={!last || slow}
          onClick={() => save(() => undoThrow(id, last!), 'Lotka nie została cofnięta.')}
        >
          Cofnij
        </button>
        <button type="button" className="button" disabled={slow} onClick={() => mark(BOUNCE)}>
          Odbita
        </button>
        <button type="button" className="button" disabled={slow} onClick={() => mark(OFF_BOARD)}>
          Poza tarczą
        </button>
      </div>
    </main>
  )
}

/** Bieżące podejście i trafienia. Pełne podejście zostaje bieżące do następnej lotki. */
function split(throws: readonly Throw[]) {
  const start = throws.length - (throws.length % 3 || Math.min(3, throws.length))
  const positions = (part: readonly Throw[]) =>
    part.flatMap(({ x, y }) => (x === null || y === null ? [] : [[x, y] as const]))
  const current = throws.slice(start)
  return { current, hits: positions(current), olderHits: positions(throws.slice(0, start)) }
}
