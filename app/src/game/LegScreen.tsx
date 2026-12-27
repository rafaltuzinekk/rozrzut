import { useEffect, useSyncExternalStore } from 'react'
import { BackArrow, Header } from '../Header'
import { Problem, storageProblem } from '../series/Problem'
import { PlayScreen } from './PlayScreen'
import type { Session } from './session'
import type { Legs } from './useLegs'
import { legWords } from './words'

interface LegScreenProps {
  id: string
  session: Session
  legs: Legs
}

/** Leg z adresu. Zaczęty przed chwilą już trwa, a otwarty z linku albo po odświeżeniu wznawiamy. */
export function LegScreen({ id, session: { game, turns }, legs }: LegScreenProps) {
  const picture = useSyncExternalStore(turns.subscribe, turns.state)
  const stored = legs.all?.find((one) => one.id === id)
  useEffect(() => {
    if (stored?.play && game.state().leg?.id !== id) void game.resume(stored)
  }, [game, id, stored])

  const { status, leg, position, visit, scores } = picture
  if (leg?.id === id && position && visit && scores && status !== 'gone') {
    return <PlayScreen {...picture} leg={leg} position={position} visit={visit} scores={scores} turns={turns} legs={legs.all ?? []} />
  }
  // Lega zaczętego przed chwilą nie ma jeszcze w odczytanych, ale gra już go zna.
  const gone = status === 'gone' || (legs.all !== null && !stored && game.state().leg?.id !== id)
  const locked = stored !== undefined && !stored.play
  if (!gone && !locked && legs.error === null) {
    // Leg pokaże się za chwilę, więc strzałka i tarcza mają już swoje miejsce.
    return (
      <main className="play">
        <div className="leg-board">
          <BackArrow />
        </div>
      </main>
    )
  }
  return (
    <main className="leg-gone">
      {legs.error !== null && <Problem>{storageProblem(legs.error)}</Problem>}
      <Header>{null}</Header>
      {gone && legs.error === null && (
        <div className="gone">
          <h1>Tego lega już nie ma</h1>
          <p>Mógł zostać usunięty w innej karcie.</p>
          <a href="#gra" className="button button-main">
            Zagraj lega
          </a>
        </div>
      )}
      {/* Leg z pliku nie ma profilu, więc nie da się go grać dalej. */}
      {locked && <p className="note-text">{legWords(stored)}</p>}
    </main>
  )
}
