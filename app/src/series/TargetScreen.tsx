import { useState } from 'react'
import { TARGETS } from '../engine/board'
import { Header } from '../Header'
import { goBack, openInstead, previousHash } from '../history'
import { draftLink, parseRoute, seriesLink } from '../routes'
import { InstallHint, needsInstallHint } from './InstallHint'
import { askToKeepData } from './keepData'
import { Problem, storageProblem } from './Problem'
import { unfinishedToday } from './series'
import { useSeries } from './useSeries'
import { FAVOURITES, targetName } from './words'

const GROUPS = [
  { name: 'Potrójne', targets: TARGETS.filter((target) => target.startsWith('T')) },
  { name: 'Podwójne', targets: TARGETS.filter((target) => target.startsWith('D')) },
]

const newId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export function TargetScreen({ forceNew }: { forceNew: boolean }) {
  const { all, error } = useSeries()
  const [skipped, setSkipped] = useState(false)

  if (all === null && error === null) return <main className="targets" />
  const first = all !== null && all.every(({ throws }) => throws.length === 0)
  if (first && !skipped && needsInstallHint()) return <InstallHint onSkip={() => setSkipped(true)} />

  const choose = (target: string) => {
    const started = forceNew ? undefined : unfinishedToday(all ?? [], target, new Date())
    const previous = parseRoute(previousHash() ?? '')
    if (previous.screen === 'series' && (previous.id === started?.id || previous.draft === target)) {
      // Ten sam cel to ta sama seria, także wtedy, gdy nie ma w niej jeszcze lotki.
      goBack('#')
      return
    }
    if (!started) askToKeepData()
    // Bez nowego wpisu w historii: „wstecz” z serii nie wraca do wyboru celu.
    openInstead(started ? seriesLink(started.id) : draftLink(newId(), target))
  }
  const buttons = (targets: readonly string[]) =>
    targets.map((target) => (
      <button key={target} type="button" disabled={all === null} onClick={() => choose(target)}>
        {targetName(target)}
      </button>
    ))

  return (
    <main className="targets">
      {error !== null && <Problem>{storageProblem(error)}</Problem>}
      <Header>
        <h1>W co rzucasz?</h1>
      </Header>
      <div className="target-grid target-favourites">{buttons(FAVOURITES)}</div>
      {GROUPS.map(({ name, targets }) => (
        <section key={name} aria-label={name}>
          <h2>{name}</h2>
          <div className="target-grid">{buttons(targets)}</div>
        </section>
      ))}
      {first && (
        <a href="#serie" className="target-file">
          Masz plik z rzutami? Wczytaj go
        </a>
      )}
    </main>
  )
}
