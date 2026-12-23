// Sama tarcza do testów w przeglądarce: zbliżenie z przycisku, a dotknięcia trafiają do window.points.
import '@fontsource-variable/sofia-sans-extra-condensed/wght.css'
import '../src/styles.css'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Board } from '../src/board/Board'
import { MarkBoard } from '../src/series/MarkBoard'
import type { Camera } from '../src/board/camera'
import type { Point } from '../src/engine/board'

declare global {
  interface Window {
    points: Point[]
    hits: Point[]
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

createRoot(document.getElementById('root')!).render(location.search === '?seria' ? <SeriesPage /> : <Page />)
