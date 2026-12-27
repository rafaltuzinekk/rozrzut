import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Board } from '../board/Board'
import type { Camera } from '../board/camera'
import { spreadAt } from '../engine/profile'
import { Header } from '../Header'
import { openInstead } from '../history'
import { NextThrows } from '../profile/NextThrows'
import { legLink } from '../routes'
import { Problem, storageProblem } from '../series/Problem'
import { closeProblem, reportFailure } from '../series/saving'
import type { StoredSeries } from '../series/series'
import { useSeries } from '../series/useSeries'
import { darts } from '../series/words'
import { marksWithPlayer } from '../start/sliderMarks'
import { SpreadSlider } from '../start/SpreadSlider'
import { rowFor } from '../start/startData'
import { readLastRival, saveLastRival } from './lastRival'
import { interruptedLeg, openLeg, type Rival, suggestedStarter } from './legs'
import type { LineupState } from './lineup'
import { readiness } from './readiness'
import type { Side } from './rules'
import type { Session } from './session'
import { levelProfile } from './simulate'
import type { Legs } from './useLegs'
import { replaceQuestion, rivalName, shares, unreadyWords } from './words'

const TITLE = <h1>Zagraj lega</h1>
const SIZE = { width: 390, height: 290 }
const CAMERA: Camera = { center: [0, 0], scale: 0.66 }

interface RivalScreenProps {
  session: Session
  legs: Legs
}

/** Wybór rywala: czeka na dane i mówi, czego brakuje, gdy nie da się jeszcze grać. */
export function RivalScreen({ session, legs }: RivalScreenProps) {
  const { all: series, error } = useSeries()
  const ready = useMemo(() => series && readiness(series), [series])
  const thrown = series?.reduce((sum, { throws }) => sum + throws.length, 0) ?? 0
  const unread = error ?? legs.error
  const problem = unread !== null && <Problem>{storageProblem(unread)}</Problem>
  if (!series || !ready || (legs.all === null && legs.error === null)) {
    return (
      <main className="view">
        {problem}
        <Header>{TITLE}</Header>
      </main>
    )
  }
  if (ready.status !== 'ready') {
    return (
      <main className="view">
        {problem}
        <Header>{TITLE}</Header>
        <p className="note-text view-rest">{unreadyWords(ready, thrown)}</p>
        <NextThrows />
      </main>
    )
  }
  return (
    <>
      {problem}
      <Choice session={session} legs={legs} series={series} sd={ready.sd} thrown={thrown} />
    </>
  )
}

interface ChoiceProps extends RivalScreenProps {
  series: readonly StoredSeries[]
  /** Celność gracza na skali suwaka. */
  sd: number
  thrown: number
}

function Choice({ session: { lineup, game }, legs, series, sd, thrown }: ChoiceProps) {
  const [{ kind, sd: level }, setLast] = useState(readLastRival)
  /** Suwak w trakcie przesuwania. Rywal zmienia się dopiero po puszczeniu. */
  const [moved, setMoved] = useState(level)
  /** Kto zaczyna, jeśli gracz sam wybrał. */
  const [picked, setPicked] = useState<Side | null>(null)
  const [asked, setAsked] = useState(false)
  const state = useSyncExternalStore(lineup.subscribe, lineup.state)

  const rival = useMemo<Rival>(() => (kind === 'ghost' ? { kind } : { kind, sd: level }), [kind, level])
  useEffect(() => lineup.choose({ series, rival }), [lineup, series, rival])

  const all = legs.all ?? []
  const starts = picked ?? suggestedStarter(all, rival, new Date())
  const interrupted = interruptedLeg(all)

  const change = (next: { kind: Rival['kind']; sd: number }) => {
    setLast(next)
    saveLastRival(next)
  }
  const move = (next: number) => {
    lineup.cancel()
    setMoved(next)
  }
  const commit = useCallback(
    (next: number) => {
      setMoved(next)
      change({ kind: 'level', sd: next })
    },
    [],
  )
  const begin = async () => {
    closeProblem()
    try {
      const started = await lineup.start(starts, openLeg(all)?.id ?? null)
      if (started) openInstead(legLink(game.state().leg!.id))
    } catch (error) {
      reportFailure(error, 'Leg się nie zaczął.')
    }
  }

  return (
    <main className="rival-choice">
      {state.status === 'failed' && (
        <Problem onRetry={lineup.retry}>Nie udało się policzyć szans. Zapisane rzuty są bez zmian.</Problem>
      )}
      <Header>{TITLE}</Header>
      <div className="tabs" role="group" aria-label="Rywal">
        <button type="button" aria-pressed={kind === 'ghost'} onClick={() => change({ kind: 'ghost', sd: level })}>
          Duch
        </button>
        <button type="button" aria-pressed={kind === 'level'} onClick={() => change({ kind: 'level', sd: level })}>
          Poziom
        </button>
      </div>
      <div className="rival-board">
        <RivalBoard sd={kind === 'level' ? moved : null} player={state.player} />
      </div>
      {kind === 'level' ? (
        <SpreadSlider sd={moved} marks={marksWithPlayer(sd)} onChange={move} onCommit={commit} />
      ) : (
        <div className="rival-ghost">
          <p>Duch rzuca tak samo jak ty</p>
          <p className="rival-note">Twój profil, {darts(thrown)}</p>
        </div>
      )}
      <div className="starts" role="group" aria-label="Zaczyna">
        <span>Zaczyna</span>
        {(['player', 'rival'] as const).map((side) => (
          <button
            key={side}
            type="button"
            aria-pressed={starts === side}
            onClick={() => {
              lineup.cancel()
              setPicked(side)
            }}
          >
            {side === 'player' ? 'Ty' : rivalName(rival)}
          </button>
        ))}
      </div>
      <p className="rival-chance" aria-live="polite">
        Twoja szansa
        <strong>{state.chances ? shares(state.chances[starts])[0] : '…'}</strong>
      </p>
      {asked && interrupted ? (
        <div className="rival-bottom rival-question">
          <p>{replaceQuestion(interrupted)}</p>
          <button type="button" className="button" onClick={begin}>
            {state.starting ? 'Zaczynamy…' : 'Usuń i zacznij'}
          </button>
          <button type="button" className="button" onClick={() => openInstead(legLink(interrupted.id))}>
            Wróć do lega
          </button>
        </div>
      ) : (
        <div className="rival-bottom">
          <button type="button" className="button button-main" onClick={interrupted ? () => setAsked(true) : begin}>
            {state.starting ? 'Zaczynamy…' : 'Zacznij lega'}
          </button>
        </div>
      )}
    </main>
  )
}

/** Rozrzut rywala wokół jego najlepszego celu przy 501. sd to poziom, a null to Duch, którego cel dopiero się liczy. */
function RivalBoard({ sd, player }: { sd: number | null; player: LineupState['player'] }) {
  const profile = sd === null ? player?.profile : levelProfile(sd)
  const aim = sd === null ? player?.aim : rowFor(sd).aim
  const spread = useMemo(
    () => (aim && profile ? spreadAt(aim, profile.shared, profile.targets) : undefined),
    [aim, profile],
  )
  return <Board label="Tarcza z rozrzutem rywala" size={SIZE} camera={CAMERA} aim={aim} spread={spread} />
}
