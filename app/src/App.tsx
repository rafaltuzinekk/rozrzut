import { type ReactNode, useLayoutEffect, useState } from 'react'
import { GameScreens } from './game/GameScreens'
import { savedScroll, useHash } from './history'
import { ExampleScreens, ProfileScreens } from './profile/ProfileScreens'
import { parseRoute } from './routes'
import { ListScreen } from './series/ListScreen'
import { SaveNotice } from './series/SaveNotice'
import { SeriesScreen } from './series/SeriesScreen'
import { TargetScreen } from './series/TargetScreen'
import { StartScreen } from './start/StartScreen'
import './start/start.css'
import './series/series.css'
import './game/game.css'
import { UpdateNotice } from './UpdateNotice'

const START_SD = 26

export function App() {
  const hash = useHash()
  const route = parseRoute(hash)
  // Pierwsza lotka zmienia adres nowej serii, ale ekran zostaje ten sam.
  const screenKey = 'id' in route ? route.id : `${route.screen} ${'example' in route && route.example}`
  const [sd, setSd] = useState(START_SD)
  useLayoutEffect(() => {
    // W klamrach, bo nowe Chromium zwraca tu obietnicę, a React wziąłby ją za funkcję sprzątającą.
    scrollTo(0, savedScroll())
  }, [screenKey])

  let screen: ReactNode
  if (route.screen === 'series') screen = <SeriesScreen key={route.id} id={route.id} draft={route.draft} />
  else if (route.screen === 'target') screen = <TargetScreen forceNew={route.forceNew} />
  else if (route.screen === 'list') screen = <ListScreen />
  else if (route.screen === 'profile' || route.screen === 'aim') {
    // Jeden komponent dla profilu i mapy, żeby przejście między nimi nie przerywało liczenia.
    const Screens = route.example ? ExampleScreens : ProfileScreens
    screen = <Screens screen={route.screen} />
  }
  else if (route.screen === 'rival' || route.screen === 'leg') {
    // Jeden komponent, bo gracze policzeni na wyborze rywala mają zostać na całego lega.
    screen = <GameScreens leg={route.screen === 'leg' ? route.id : null} />
  }
  else screen = <StartScreen sd={sd} onChange={setSd} />
  return (
    <>
      <UpdateNotice />
      {screen}
      <SaveNotice />
    </>
  )
}
