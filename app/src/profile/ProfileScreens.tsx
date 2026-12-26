import { useMemo, useState } from 'react'
import { Header } from '../Header'
import { Problem, storageProblem } from '../series/Problem'
import { useSeries } from '../series/useSeries'
import { AimScreen } from './AimScreen'
import { showAiming, useAiming } from './aimingStore'
import { readLastScore, saveLastScore } from './lastScore'
import './profile.css'
import { ProfileScreen } from './ProfileScreen'

const TITLE = 'Twój profil'

/** Oba ekrany gracza. Mają wspólnego rodzica, więc przejście między nimi nie przerywa liczenia. */
export function ProfileScreens({ screen }: { screen: 'profile' | 'aim' }) {
  const { all, error } = useSeries()
  // Seria cofnięta do zera zostaje w bazie, ale nie ma w niej żadnej lotki.
  const series = useMemo(() => all && all.filter(({ throws }) => throws.length > 0), [all])
  const [score, setScore] = useState(readLastScore)
  const state = useAiming(series, score)
  const problem = error !== null && <Problem>{storageProblem(error)}</Problem>
  if (!series) {
    return (
      <main className="view">
        {problem}
        <Header parent={screen === 'aim' ? '#profil' : undefined}>
          <h1>{screen === 'aim' ? 'Gdzie celować' : TITLE}</h1>
        </Header>
      </main>
    )
  }
  const shared = { title: TITLE, series, state, onRetry: () => showAiming(series, score) }
  const changeScore = (next: number) => {
    setScore(next)
    saveLastScore(next)
  }
  return (
    <>
      {problem}
      {screen === 'aim' ? (
        <AimScreen {...shared} score={score} onScore={changeScore} profileLink="#profil" />
      ) : (
        <ProfileScreen {...shared} aimLink="#gdzie-celowac" />
      )}
    </>
  )
}
