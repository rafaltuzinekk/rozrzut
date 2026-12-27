import { useEffect, useSyncExternalStore } from 'react'
import { BackArrow, Header } from '../Header'
import { Problem, storageProblem } from '../series/Problem'
import { EndScreen } from './EndScreen'
import { PlayScreen } from './PlayScreen'
import type { Session } from './session'
import type { Legs } from './useLegs'

interface LegScreenProps {
  id: string
  session: Session
  legs: Legs
}

/** Leg z adresu. Zaczęty przed chwilą już trwa, a otwarty z linku albo po odświeżeniu wznawiamy. */
export function LegScreen({ id, session, legs }: LegScreenProps) {
  const { game, turns } = session
  const picture = useSyncExternalStore(turns.subscribe, turns.state)
  const stored = legs.all?.find((one) => one.id === id)
  const { status, leg, position, visit, scores } = picture
  // status, bo po nieudanym starcie rewanżu gra jest pusta i „Cofnij” potrzebuje lega z powrotem.
  useEffect(() => {
    const now = game.state()
    // Rewanż się przygotowuje, a wznowienie by go przerwało.
    if (now.status === 'preparing' && !now.leg) return
    if (stored?.play && now.leg?.id !== id) void game.resume(stored)
  }, [game, id, stored, status])

  const shown = leg?.id === id
  const removed = shown && status === 'gone'
  // W przerwie po ostatniej lotce rywala leg ma już zwycięzcę, ale na ekranie jeszcze trwa. Bez gry zostaje leg
  // z bazy: przed wznowieniem, w trakcie startu rewanżu i zawsze, gdy jest z pliku.
  const ended = shown ? (position?.winner && status !== 'playing' ? leg : null) : stored && !stored.open ? stored : null
  if (ended && !removed) {
    return <EndScreen leg={ended} canUndo={shown && picture.canUndo} session={session} legs={legs.all ?? []} />
  }
  if (shown && position && visit && scores && !removed) {
    return <PlayScreen {...picture} leg={leg} position={position} visit={visit} scores={scores} turns={turns} legs={legs.all ?? []} />
  }
  // Lega zaczętego przed chwilą nie ma jeszcze w odczytanych, ale gra już go zna.
  const gone = removed || (legs.all !== null && !stored && game.state().leg?.id !== id)
  if (!gone && legs.error === null) {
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
    </main>
  )
}
