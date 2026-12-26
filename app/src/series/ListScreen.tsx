import { type ChangeEvent, type ReactNode, useRef, useState } from 'react'
import { isApple, isInstalled } from '../device'
import { compareSeries, type Issue, ThrowsError } from '../engine/throws'
import { Header } from '../Header'
import { seriesLink } from '../routes'
import { FileUnreadableError, readFile, saveFile } from './file'
import { askToKeepData } from './keepData'
import { Problem, storageProblem } from './Problem'
import type { StoredSeries } from './series'
import { deleteSeries, importSeries, useSeries } from './useSeries'
import { darts, dayOf, deleteQuestion, importResult, targetName } from './words'

/** Tyle błędów z pliku pokazujemy. Reszta to tylko liczba. */
const SHOWN_ISSUES = 20

export function ListScreen() {
  const { all, error } = useSeries()
  const [opened, setOpened] = useState<string | null>(null)
  const [message, setMessage] = useState<ReactNode>(null)
  const input = useRef<HTMLInputElement>(null)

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

  const save = async () => {
    try {
      const name = await saveFile(series, new Date())
      setMessage(name && `Plik ${name} jest gotowy.`)
    } catch {
      setMessage('Nie udało się zapisać pliku. Spróbuj jeszcze raz.')
    }
  }
  const load = async (event: ChangeEvent<HTMLInputElement>) => {
    const field = event.target
    const file = field.files?.[0]
    if (!file) return
    try {
      const plan = await importSeries(await readFile(file))
      askToKeepData()
      setMessage(importResult(plan))
    } catch (cause) {
      if (cause instanceof ThrowsError) setMessage(<FileIssues name={file.name} issues={cause.issues} />)
      else if (cause instanceof FileUnreadableError) {
        setMessage(`Nie udało się odczytać pliku ${file.name}. Jeśli jest w chmurze, najpierw pobierz go na telefon.`)
      } else setMessage(storageProblem(cause))
    } finally {
      // Bez tego ponowny wybór tego samego pliku nic by nie zrobił.
      field.value = ''
    }
  }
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
          {isApple() && isInstalled() && ' Rzuty z Safari nie przechodzą tu same: zapisz tam plik i wczytaj go poniżej.'}
        </p>
      )}
      <section className="backup">
        <h2>Kopia zapasowa</h2>
        <p>Rzuty są tylko na tym telefonie. Zapisz plik, zanim go zmienisz albo wyczyścisz przeglądarkę.</p>
        <div className="backup-buttons">
          <button type="button" className="button" disabled={!series.length} onClick={save}>
            Zapisz plik
          </button>
          <button type="button" className="button" onClick={() => input.current!.click()}>
            Wczytaj plik
          </button>
        </div>
        <input ref={input} type="file" accept=".csv,text/csv" aria-label="Plik z rzutami" hidden onChange={load} />
        <div className="backup-message" role="status">
          {message}
        </div>
      </section>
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

function FileIssues({ name, issues }: { name: string; issues: readonly Issue[] }) {
  const more = issues.length - SHOWN_ISSUES
  return (
    <>
      <p>
        <strong>Plik {name} ma błędy, więc nic się nie zmieniło.</strong>
      </p>
      <ul>
        {issues.slice(0, SHOWN_ISSUES).map(({ line, message }, i) => (
          <li key={i}>{line === null ? message[0].toUpperCase() + message.slice(1) : `Wiersz ${line}: ${message}`}</li>
        ))}
      </ul>
      {more > 0 && <p>Pozostałych błędów: {more}</p>}
    </>
  )
}
