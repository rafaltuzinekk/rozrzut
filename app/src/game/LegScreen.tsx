import { Header } from '../Header'
import { Problem, storageProblem } from '../series/Problem'
import type { Legs } from './useLegs'
import { legWords } from './words'

/** Leg z adresu. */
export function LegScreen({ id, legs }: { id: string; legs: Legs }) {
  const leg = legs.all?.find((one) => one.id === id)
  const unread = legs.error !== null && <Problem>{storageProblem(legs.error)}</Problem>
  if (!leg) {
    return (
      <main className="leg-gone">
        {unread}
        <Header>{null}</Header>
        {legs.all && !unread && (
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
  return (
    <main className="leg-gone">
      <Header>
        <h1>Leg</h1>
      </Header>
      <p className="note-text">{legWords(leg)}</p>
    </main>
  )
}
