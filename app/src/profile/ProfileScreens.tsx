import { useMemo, useState } from 'react'
import type { Series } from '../engine/throws'
import { Header } from '../Header'
import { Problem, storageProblem } from '../series/Problem'
import { useSeries } from '../series/useSeries'
import { AimScreen } from './AimScreen'
import { showAiming, useAiming } from './aimingStore'
import { exampleSeries, NEW_T20_SERIES } from './example'
import { readLastScore, saveLastScore, START_SCORE } from './lastScore'
import './profile.css'
import { ProfileScreen } from './ProfileScreen'
import { aimValue } from './words'

type ScreenProps = { screen: 'profile' | 'aim' }

const PLAYER = { title: 'Twój profil', profileLink: '#profil', aimLink: '#gdzie-celowac' }
const EXAMPLE = {
  title: 'Profil autora',
  profileLink: '#przyklad',
  aimLink: '#przyklad/gdzie-celowac',
  pointsNote: `W serii z 23 grudnia, której model nie widział, autor rzucał w T20 i zdobywał średnio ${aimValue(NEW_T20_SERIES, 'points')} punktu z trzech lotek, czyli więcej, niż przewiduje mapa. Sprawdzamy, skąd ta różnica.`,
}

/** Ekrany gracza, ze wszystkich serii z telefonu. */
export function ProfileScreens({ screen }: ScreenProps) {
  const { all, error } = useSeries()
  // Seria cofnięta do zera zostaje w bazie, ale nie ma w niej żadnej lotki.
  const series = useMemo(() => all && all.filter(({ throws }) => throws.length > 0), [all])
  const [score, setScore] = useState(readLastScore)
  const changeScore = (next: number) => {
    setScore(next)
    saveLastScore(next)
  }
  return (
    <>
      {error !== null && <Problem>{storageProblem(error)}</Problem>}
      <Screens {...PLAYER} screen={screen} series={series} score={score} onScore={changeScore} />
    </>
  )
}

/** Te same ekrany z rzutami autora. Mapa zaczyna zawsze od 501. */
export function ExampleScreens({ screen }: ScreenProps) {
  const [score, setScore] = useState(START_SCORE)
  return <Screens {...EXAMPLE} screen={screen} series={exampleSeries()} score={score} onScore={setScore} />
}

interface ScreensProps extends ScreenProps {
  title: string
  profileLink: string
  aimLink: string
  pointsNote?: string
  /** null, dopóki rzuty się nie wczytają. */
  series: readonly Series[] | null
  score: number
  onScore: (score: number) => void
}

/** Wspólny rodzic profilu i mapy, więc przejście między nimi nie przerywa liczenia. */
function Screens({ screen, title, profileLink, aimLink, pointsNote, series, score, onScore }: ScreensProps) {
  const state = useAiming(series, score)
  if (!series) {
    return (
      <main className="view">
        <Header parent={screen === 'aim' ? profileLink : undefined}>
          <h1>{screen === 'aim' ? 'Gdzie celować' : title}</h1>
        </Header>
      </main>
    )
  }
  const shared = { title, series, state, onRetry: () => showAiming(series, score) }
  if (screen === 'profile') return <ProfileScreen {...shared} aimLink={aimLink} />
  return <AimScreen {...shared} score={score} onScore={onScore} profileLink={profileLink} pointsNote={pointsNote} />
}
