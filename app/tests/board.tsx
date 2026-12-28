// Sama tarcza do testów w przeglądarce: zbliżenie z przycisku, a dotknięcia trafiają do window.points.
import '@fontsource-variable/sofia-sans-extra-condensed/wght.css'
import '@fontsource-variable/sofia-sans-semi-condensed/wght.css'
import '../src/styles.css'
import '../src/start/start.css'
import { type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Board } from '../src/board/Board'
import type { Camera } from '../src/board/camera'
import { useMarking } from '../src/board/useMarking'
import type { Point } from '../src/engine/board'
import { MarkBoard } from '../src/series/MarkBoard'
import { marksWithPlayer } from '../src/start/sliderMarks'
import { SpreadSlider } from '../src/start/SpreadSlider'

declare global {
  interface Window {
    points: Point[]
    hits: Point[]
    /** Tarcza lega, pod ?leg: zbliżenie i czyje jest podejście. */
    showLeg: (change: { camera?: string; rival?: boolean }) => void
    /** Suwak, pod ?suwak: wartości po puszczeniu. */
    commits: number[]
    /** Przesuwa znacznik „ty” na suwaku. */
    movePlayer: (sd: number) => void
  }
}

const CAMERAS: Record<string, Camera> = {
  cała: { center: [0, 0], scale: 0.77 },
  T20: { center: [0, 98.9], scale: 1.6 },
  D16: { center: [-128.9, -93.7], scale: 1.6 },
  środek: { center: [0, 0], scale: 4 },
}
const HITS: Point[] = [[0, 0], [12, 96], [-30.5, 140], [-134.3, -97.6], [-150, -60], [-18, 9.5]]
window.points = []
window.hits = HITS

function Page() {
  const [name, setName] = useState('cała')
  return (
    <>
      {Object.keys(CAMERAS).map((key) => (
        <button key={key} type="button" onClick={() => setName(key)}>
          {key}
        </button>
      ))}
      <div style={{ height: 352 }}>
        <Board
          label="Tarcza"
          size={{ width: 390, height: 352 }}
          rim="edge"
          camera={CAMERAS[name]}
          aim={[-111, -70]}
          spread={{ shift: [-9, 4], cov: [676, -200, 1296] }}
          hits={HITS}
          onPoint={(point) => window.points.push(point)}
        />
      </div>
      <div style={{ height: 1000 }} />
    </>
  )
}

/** Tarcza serii z lupą, pod ?seria. */
function SeriesPage() {
  return (
    <>
      <div style={{ height: 200 }} />
      <div style={{ height: 400 }}>
        <MarkBoard
          label="Tarcza"
          aim={[0, 103]}
          hits={HITS.slice(0, 2)}
          olderHits={HITS.slice(2)}
          onMark={({ x, y }) => window.points.push([x!, y!])}
        />
      </div>
      <div style={{ height: 1000 }} />
    </>
  )
}

/** Tarcza lega z lupą i następnym celem, pod ?leg. */
function LegPage() {
  const [{ camera, rival }, setLeg] = useState({ camera: 'T20', rival: false })
  window.showLeg = (change) => setLeg((leg) => ({ ...leg, ...change }))
  const { loupe, ...touch } = useMarking(rival ? null : ({ x, y }) => window.points.push([x!, y!]))
  return (
    <>
      <div style={{ height: 200 }} />
      <div style={{ height: 352 }}>
        <Board
          label="Tarcza"
          size={{ width: 390, height: 352 }}
          rim="edge"
          camera={CAMERAS[camera]}
          aim={[-10, 103]}
          spread={{ shift: [-9, 4], cov: [676, -200, 1296] }}
          next={[-16, 90]}
          hits={HITS}
          rival={rival}
          {...touch}
        />
      </div>
      {loupe}
    </>
  )
}

window.commits = []
/** Suwak ze znacznikiem gracza, pod ?suwak. */
function SliderPage() {
  const [sd, setSd] = useState(20)
  const [player, setPlayer] = useState(31)
  window.movePlayer = setPlayer
  return <SpreadSlider sd={sd} marks={marksWithPlayer(player)} onChange={setSd} onCommit={(value) => window.commits.push(value)} />
}

const PAGES: Record<string, () => ReactNode> = { '?seria': SeriesPage, '?leg': LegPage, '?suwak': SliderPage }
const Shown = PAGES[location.search] ?? Page
createRoot(document.getElementById('root')!).render(<Shown />)
