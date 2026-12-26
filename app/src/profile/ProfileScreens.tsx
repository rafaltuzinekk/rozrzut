import { useMemo } from 'react'
import { Header } from '../Header'
import { Problem, storageProblem } from '../series/Problem'
import { useSeries } from '../series/useSeries'
import { showAiming, useAiming } from './aimingStore'
import './profile.css'
import { ProfileScreen } from './ProfileScreen'

const TITLE = 'Twój profil'

/** Oba ekrany gracza. Mają wspólnego rodzica, więc przejście między nimi nie przerywa liczenia. */
export function ProfileScreens() {
  const { all, error } = useSeries()
  // Seria cofnięta do zera zostaje w bazie, ale nie ma w niej żadnej lotki.
  const series = useMemo(() => all && all.filter(({ throws }) => throws.length > 0), [all])
  const score = 501
  const state = useAiming(series, score)
  const problem = error !== null && <Problem>{storageProblem(error)}</Problem>
  if (!series) {
    return (
      <main className="view">
        {problem}
        <Header>
          <h1>{TITLE}</h1>
        </Header>
      </main>
    )
  }
  return (
    <>
      {problem}
      <ProfileScreen
        title={TITLE}
        series={series}
        state={state}
        aimLink="#gdzie-celowac"
        onRetry={() => showAiming(series, score)}
      />
    </>
  )
}
