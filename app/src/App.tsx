import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { ExampleScreen } from './start/ExampleScreen'
import { StartScreen } from './start/StartScreen'
import './start/start.css'
import { UpdateNotice } from './UpdateNotice'

const START_SD = 26

// Ekran wybiera część adresu po #, więc działa „wstecz” i link prosto do przykładu.
function subscribe(changed: () => void): () => void {
  addEventListener('hashchange', changed)
  return () => removeEventListener('hashchange', changed)
}

export function App() {
  const example = useSyncExternalStore(subscribe, () => location.hash) === '#przyklad'
  const [sd, setSd] = useState(START_SD)
  useLayoutEffect(() => {
    // W klamrach, bo nowe Chromium zwraca tu obietnicę, a React wziąłby ją za funkcję sprzątającą.
    scrollTo(0, 0)
  }, [example])
  return (
    <>
      <UpdateNotice />
      {example ? <ExampleScreen /> : <StartScreen sd={sd} onChange={setSd} />}
    </>
  )
}
