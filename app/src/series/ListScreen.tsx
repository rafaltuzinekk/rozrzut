import { type ReactNode, useState } from 'react'
import { isApple, isInstalled } from '../device'
import { compareSeries } from '../engine/throws'
import { useLegs } from '../game/useLegs'
import { Header } from '../Header'
import { seriesLink } from '../routes'
import { BackupSection } from './BackupSection'
import { Problem, storageProblem } from './Problem'
import type { StoredSeries } from './series'
import { deleteSeries, useSeries } from './useSeries'
import { darts, dayOf, deleteQuestion, targetName } from './words'

export function ListScreen() {
  const { all, error: seriesError } = useSeries()
  const legs = useLegs()
  const error = seriesError ?? legs.error
  const [opened, setOpened] = useState<string | null>(null)
  const [message, setMessage] = useState<ReactNode>(null)

  const title = <h1>Twoje serie</h1>
  if (all === null) {
    return (
      <main className="list">
        {error !== null && <Problem>{storageProblem(error)}</Problem>}
        <Header>{title}</Header>
      </main>
    )
  }
  const now = new Date()
  // Seria cofnięta do zera zostaje w bazie, ale nie ma w niej czego pokazać.
  const series = all.filter(({ throws }) => throws.length > 0).sort((a, b) => compareSeries(b, a))
  const total = series.reduce((sum, { throws }) => sum + throws.length, 0)

  const remove = async (id: string) => {
    try {
      await deleteSeries(id)
      setMessage('Seria usunięta.')
    } catch (cause) {
      setMessage(`Seria nie została usunięta. ${storageProblem(cause)}`)
    }
  }

  return (
    <main className="list">
      {error !== null && <Problem>{storageProblem(error)}</Problem>}
      <Header>
        {title}
        <p className="top-end">{darts(total)}</p>
      </Header>
      {series.length > 0 ? (
        <ul className="rows">
          {series.map((one) => (
            <Row
              key={one.id}
              series={one}
              now={now}
              open={opened === one.id}
              onToggle={() => setOpened(opened === one.id ? null : one.id)}
              onDelete={() => remove(one.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="list-empty">
          Nie ma tu jeszcze żadnej serii.
          {isApple() && isInstalled() && ' Rzuty z Safari nie przechodzą tu same: zapisz tam kopię i wczytaj ją poniżej.'}
        </p>
      )}
      <BackupSection series={series} legs={legs.all} message={message} onMessage={setMessage} />
      <div className="list-new">
        {series.length > 0 && (
          <a href="#profil" className="button">
            Twój profil
          </a>
        )}
        <a href="#nowa-seria" className="button button-main">
          Nowa seria
        </a>
      </div>
    </main>
  )
}

interface RowProps {
  series: StoredSeries
  now: Date
  open: boolean
  onToggle: () => void
  onDelete: () => void
}

function Row({ series, now, open, onToggle, onDelete }: RowProps) {
  const [asked, setAsked] = useState(false)
  const { id, target, throws } = series
  const day = dayOf(throws[0].time, now)
  const toggle = () => {
    setAsked(false)
    onToggle()
  }
  return (
    <li>
      <button type="button" className="row" aria-expanded={open} onClick={toggle}>
        <b>{targetName(target)}</b>
        <span>{day}</span>
        <strong>{throws.length}</strong>
      </button>
      {open && !asked && (
        <div className="row-actions">
          <a href={seriesLink(id)} className="button">
            Rzucaj dalej
          </a>
          <button type="button" className="button" onClick={() => setAsked(true)}>
            Usuń
          </button>
        </div>
      )}
      {open && asked && (
        <div className="row-actions">
          <p>{deleteQuestion(throws.length, target, day)}</p>
          <button type="button" className="button" onClick={onDelete}>
            Usuń serię
          </button>
          <button type="button" className="button" onClick={() => setAsked(false)}>
            Zostaw
          </button>
        </div>
      )}
    </li>
  )
}
