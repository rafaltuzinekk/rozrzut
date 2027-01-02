import { type ChangeEvent, type ReactNode, useRef } from 'react'
import { flushSync } from 'react-dom'
import { BackupError, importBackup, readBackup } from '../backup'
import type { Issue } from '../engine/throws'
import { interruptedLeg, type StoredLeg } from '../game/legs'
import { backupFiles, canShare, download, FileUnreadableError, share } from './file'
import { askToKeepData } from './keepData'
import { storageProblem } from './Problem'
import type { StoredSeries } from './series'
import { backupAdvice, backupDone, importResult } from './words'

/** Tyle błędów z pliku pokazujemy. Reszta to tylko liczba. */
const SHOWN_ISSUES = 20
const SAVE_FAILED = 'Nie udało się zapisać kopii. Spróbuj jeszcze raz.'

interface Props {
  series: readonly StoredSeries[]
  /** null, zanim baza odpowie. */
  legs: readonly StoredLeg[] | null
  message: ReactNode
  onMessage: (message: ReactNode) => void
}

/** Kopia zapasowa serii i legów: zapis, wczytanie i komunikat o wyniku. */
export function BackupSection({ series, legs, message, onMessage }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const status = useRef<HTMLDivElement>(null)
  const finished = legs?.filter(({ open }) => !open) ?? []

  /** Pokazuje komunikat i przewija do niego, bo pod przyciskami bywa już tylko dolny pasek. */
  const show = (next: ReactNode) => {
    flushSync(() => onMessage(next))
    status.current?.scrollIntoView({ block: 'nearest' })
  }
  const save = async () => {
    try {
      const files = backupFiles(series, finished, new Date())
      const done = backupDone(series.length, finished.length, Boolean(interruptedLeg(legs!)))
      if (canShare(files)) return show((await share(files)) ? done : null)
      const [first, second] = files
      download(first)
      show(second ? <NextFile onSave={() => saveSecond(second, done)} /> : done)
    } catch {
      show(SAVE_FAILED)
    }
  }
  const saveSecond = (file: File, done: string) => {
    try {
      download(file)
      show(done)
    } catch {
      show(SAVE_FAILED)
    }
  }
  const load = async (event: ChangeEvent<HTMLInputElement>) => {
    const field = event.target
    const files = [...(field.files ?? [])]
    if (!files.length) return
    try {
      const plan = await importBackup(await readBackup(files))
      askToKeepData()
      show(importResult(plan))
    } catch (cause) {
      if (cause instanceof BackupError) show(cause.files.map((file, i) => <FileIssues key={i} {...file} />))
      else if (cause instanceof FileUnreadableError) {
        show(`Nie udało się odczytać pliku ${cause.file}. Jeśli jest w chmurze, najpierw pobierz go na telefon.`)
      } else show(storageProblem(cause))
    } finally {
      // Bez tego ponowny wybór tego samego pliku nic by nie zrobił.
      field.value = ''
    }
  }

  return (
    <section className="backup">
      <h2>Kopia zapasowa</h2>
      {legs && <p>{backupAdvice(series.length, finished.length)}</p>}
      <div className="backup-buttons">
        <button type="button" className="button" disabled={!legs || !(series.length || finished.length)} onClick={save}>
          Zapisz kopię
        </button>
        <button type="button" className="button" onClick={() => input.current!.click()}>
          Wczytaj kopię
        </button>
      </div>
      <input ref={input} type="file" accept=".csv,text/csv" multiple aria-label="Pliki kopii" hidden onChange={load} />
      <div ref={status} className="backup-message" role="status">
        {message}
      </div>
    </section>
  )
}

function NextFile({ onSave }: { onSave: () => void }) {
  return (
    <div className="backup-buttons">
      <p>Rzuty są już w pliku. Zostały legi.</p>
      <button type="button" className="button" onClick={onSave}>
        Zapisz legi
      </button>
    </div>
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
