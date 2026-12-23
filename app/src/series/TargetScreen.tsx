import { useState } from 'react'
import { TARGETS } from '../engine/board'
import { draftLink, seriesLink } from '../routes'
import { InstallHint, needsInstallHint } from './InstallHint'
import { Problem, storageProblem } from './Problem'
import { unfinishedToday } from './series'
import { useSeries } from './useSeries'
import { targetName } from './words'

const FAVOURITES = ['BULL', 'T20', 'T19', 'D20', 'D16']
const GROUPS = [
  { name: 'Potrójne', targets: TARGETS.filter((target) => target.startsWith('T')) },
  { name: 'Podwójne', targets: TARGETS.filter((target) => target.startsWith('D')) },
]

const newId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Prosi, żeby przeglądarka nie usuwała rzutów sama. Odmowa niczego nie blokuje, bo jest kopia w pliku. */
function askToKeepData(): void {
  navigator.storage?.persist?.().catch(() => {})
}

export function TargetScreen({ forceNew }: { forceNew: boolean }) {
  const { all, error } = useSeries()
  const [skipped, setSkipped] = useState(false)

  if (all === null && error === null) return <main className="targets" />
  const first = all !== null && all.every(({ throws }) => throws.length === 0)
  if (first && !skipped && needsInstallHint()) return <InstallHint onSkip={() => setSkipped(true)} />

  const choose = (target: string) => {
    const started = forceNew ? undefined : unfinishedToday(all ?? [], target, new Date())
    if (!started) askToKeepData()
    // Bez nowego wpisu w historii: „wstecz” z serii nie wraca do wyboru celu.
    location.replace(started ? seriesLink(started.id) : draftLink(newId(), target))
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
      <header className="targets-top">
        <h1>W co rzucasz?</h1>
        <a href="#serie" className="to-list">
          Twoje serie
        </a>
      </header>
      <div className="target-grid target-favourites">{buttons(FAVOURITES)}</div>
      {GROUPS.map(({ name, targets }) => (
        <section key={name} aria-label={name}>
          <h2>{name}</h2>
          <div className="target-grid">{buttons(targets)}</div>
        </section>
      ))}
    </main>
  )
}
