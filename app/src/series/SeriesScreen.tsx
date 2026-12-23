import { useCallback, useMemo, useState } from 'react'
import { targetCenter } from '../engine/board'
import type { Throw } from '../engine/throws'
import { parseRoute, seriesLink } from '../routes'
import { MarkBoard } from './MarkBoard'
import { BOUNCE, type Mark, OFF_BOARD, segmentName } from './marks'
import { Problem, storageProblem } from './Problem'
import { FULL_SERIES } from './series'
import { addThrow, undoThrow, useSeries } from './useSeries'
import { darts, progressWords, targetName } from './words'

/** Po tylu milisekundach bez odpowiedzi telefonu mówimy, że zapis jeszcze trwa. */
const SLOW_MS = 2000
const STAGES = [15, 30, FULL_SERIES]

interface SeriesScreenProps {
  id: string
  /** Cel serii, która nie ma jeszcze żadnej lotki. */
  draft?: string
}

export function SeriesScreen({ id, draft }: SeriesScreenProps) {
  const { all, error } = useSeries()
  const [problem, setProblem] = useState<string | null>(null)
  const [slow, setSlow] = useState(false)
  const series = all?.find((one) => one.id === id)
  const target = series?.target ?? draft

  const save = useCallback(async (action: () => Promise<unknown>, failed: string) => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    try {
      await action()
      setProblem(null)
      return true
    } catch (cause) {
      setProblem(`${failed} ${storageProblem(cause)}`)
      return false
    } finally {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [])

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
      if (saved && isNew && route.screen === 'series' && route.id === id) location.replace(seriesLink(id))
    },
    [id, target, draft, save],
  )

  const throws = series?.throws
  const { current, hits, olderHits } = useMemo(() => split(throws ?? []), [throws])

  if (all === null) return <main className="series">{error !== null && <Problem>{storageProblem(error)}</Problem>}</main>
  if (target === undefined) {
    return (
      <main className="series series-gone">
        <h1>Tej serii już nie ma</h1>
        <p>Mogła zostać usunięta w innej karcie.</p>
        <a href="#cel" className="button button-main">
          Wybierz cel
        </a>
      </main>
    )
  }

  const count = throws?.length ?? 0
  const last = throws?.at(-1)
  const [goal, left] = progressWords(count)
  const name = targetName(target)
  const message = slow ? 'Zapis jeszcze trwa. Nie zamykaj aplikacji.' : (problem ?? (error !== null ? storageProblem(error) : null))
  return (
    <main className="series">
      {message && <Problem onClose={problem && !slow ? () => setProblem(null) : undefined}>{message}</Problem>}
      <header className="series-top">
        <h1 className={name.length > 3 ? 'target target-long' : 'target'}>
          <span>{name}</span>
        </h1>
        <a href="#cel" className="change-target">
          Zmień cel
        </a>
        <a href="#serie" className="to-list">
          Twoje serie
        </a>
      </header>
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
          {STAGES.map((stage) => (
            <span key={stage} style={stage === FULL_SERIES ? undefined : { left: `${(stage / FULL_SERIES) * 100}%` }}>
              {stage}
            </span>
          ))}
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
