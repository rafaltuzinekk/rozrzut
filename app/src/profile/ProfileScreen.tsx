import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AimingState } from '../engine/aiming'
import { TARGETS } from '../engine/board'
import { type Estimate, profileDarts, STAGES } from '../engine/estimate'
import type { Series } from '../engine/throws'
import { Header } from '../Header'
import { savedChoice, savedScroll, saveChoice } from '../history'
import { FAVOURITES, targetName } from '../series/words'
import { HitsBoard } from './HitsBoard'
import { Measures } from './Measures'
import { NextThrows } from './NextThrows'
import { SeriesChart } from './SeriesChart'
import { cautiousNote, dartsWords, profileWarning, stageWords, targetWarning } from './words'

const TARGET_ORDER = [...FAVOURITES, ...TARGETS.filter((target) => !FAVOURITES.includes(target))]

interface ProfileScreenProps {
  title: string
  /** Serie z co najmniej jedną lotką. */
  series: readonly Series[]
  state: AimingState
  aimLink: string
  onRetry: () => void
}

/** Rozrzut i znoszenie: trafienia, liczby z przedziałami i zmiana z serii na serię. */
export function ProfileScreen({ title, series, state, aimLink, onRetry }: ProfileScreenProps) {
  const targets = useMemo(() => {
    const thrown = new Set(series.map(({ target }) => target))
    return TARGET_ORDER.filter((target) => thrown.has(target))
  }, [series])
  const [choice, setChoice] = useState(savedChoice)
  const estimate = ('estimate' in state && state.estimate) || null
  useScrollBack(estimate !== null)

  const header = (
    <Header>
      <h1>{title}</h1>
    </Header>
  )
  if (!series.length) {
    return (
      <main className="view">
        <div className="view-head">{header}</div>
        <p className="view-rest note-text">
          Nie ma tu jeszcze żadnej lotki. Rzuć {STAGES.initial}, a zobaczysz swój rozrzut i znoszenie.
        </p>
        <NextThrows />
      </main>
    )
  }

  // Przy jednym celu nie ma czego wybierać, więc od razu widać go na tarczy.
  const target = targets.length === 1 ? targets[0] : (targets.find((one) => one === choice) ?? null)
  const choose = (next: string | null) => {
    setChoice(next ?? undefined)
    saveChoice(next ?? '')
  }
  const throws = series.flatMap((one) => one.throws)
  const n = profileDarts(series)
  const enough = n >= STAGES.initial
  const shown = enough && estimate ? (target ? estimate.targets[target].profile : estimate.shared) : null

  let rest: ReactNode
  if (!enough) {
    rest = n < throws.length && (
      <p className="note-text">Do profilu nie liczą się lotki odbite ani cele z samymi pudłami.</p>
    )
  } else if (state.status === 'noSpread') {
    rest = <p className="note-text">{NO_SPREAD}</p>
  } else if (estimate) {
    rest = <Numbers estimate={estimate} target={target} throws={throws} n={n} />
  } else if (state.status === 'error') {
    rest = <p className="note-text">Nie udało się policzyć profilu. Zapisane rzuty są bez zmian.</p>
  }

  return (
    <main className="view">
      <div className="view-head">
        {header}
        <div className="count">
          <b>{throws.length}</b>
          <p>
            <strong>{dartsWords(throws.length, targets)}</strong>
            <span>{stageWords(n)}</span>
          </p>
        </div>
        {targets.length > 1 && (
          <div className="picks" style={{ gridTemplateColumns: `repeat(${Math.min(targets.length + 1, 6)}, minmax(0, 1fr))` }}>
            {[null, ...targets].map((one) => (
              <button key={one} type="button" aria-pressed={one === target} onClick={() => choose(one)}>
                {one ? targetName(one) : 'Razem'}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="view-board">
        <HitsBoard series={series} target={target} profile={state.status === 'noSpread' ? null : shown} />
      </div>
      <div className="view-rest">{rest}</div>
      {!enough || state.status === 'noSpread' ? (
        <NextThrows />
      ) : (
        <div className="view-bottom">
          {state.status === 'error' && !estimate ? (
            <button type="button" className="button button-main" onClick={onRetry}>
              Spróbuj jeszcze raz
            </button>
          ) : (
            <a href={aimLink} className="button button-main">
              Gdzie celować
            </a>
          )}
        </div>
      )}
    </main>
  )
}

export const NO_SPREAD = 'Żeby policzyć rozrzut, potrzeba co najmniej 2 zaznaczonych trafień w jeden cel.'

interface NumbersProps {
  estimate: Estimate
  target: string | null
  throws: Series['throws']
  n: number
}

function Numbers({ estimate, target, throws, n }: NumbersProps) {
  const own = target ? estimate.targets[target] : null
  const profile = own ? own.profile : estimate.shared
  const notes = own ? own.warnings.map(targetWarning) : estimate.warnings.map(profileWarning)
  const cautious = cautiousNote(n)
  // Te dwie liczby, tak jak wykres, dotyczą zawsze wszystkich lotek.
  const bounced = throws.filter(({ segment }) => segment === 'X').length
  const offBoard = throws.filter(({ segment, x }) => segment === '0' && x === null).length
  return (
    <>
      {profile && <Measures profile={profile} ci={own ? own.ci : estimate.sharedCi} />}
      {[...notes, ...(cautious ? [cautious] : [])].map((text) => (
        <p key={text} className="note-text">
          {text}
        </p>
      ))}
      {estimate.circles.length > 1 && <SeriesChart circles={estimate.circles} />}
      {(bounced > 0 || offBoard > 0) && (
        <div className="tallies">
          {bounced > 0 && <Tally name="Odbite" count={bounced} />}
          {offBoard > 0 && <Tally name="Poza tarczą" count={offBoard} />}
        </div>
      )}
    </>
  )
}

const Tally = ({ name, count }: { name: string; count: number }) => (
  <p className="tally">
    {name}
    <strong>{count}</strong>
  </p>
)

/** Gdy po powrocie profil liczy się od nowa, ekran wraca na swoje miejsce razem z wierszami. */
function useScrollBack(hasRows: boolean): void {
  const wanted = useRef(savedScroll())
  useLayoutEffect(() => {
    if (!hasRows) return
    if (scrollY < wanted.current) scrollTo(0, wanted.current)
    wanted.current = 0
  }, [hasRows])
}
