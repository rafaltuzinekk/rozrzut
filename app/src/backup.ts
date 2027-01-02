// Wczytanie kopii zapasowej: pliku z rzutami, pliku z legami albo obu naraz. Wszystko albo nic.

import { run } from './database'
import { type Issue, parseThrows, type Series, ThrowsError } from './engine/throws'
import { parseLegs } from './game/legFile'
import { planLegs, type StoredLeg } from './game/legs'
import { announceLegs } from './game/store'
import { reloadLegs } from './game/useLegs'
import { MAX_BYTES, readBytes, readText } from './series/file'
import { type ImportPlan, planImport, type StoredSeries } from './series/series'
import { change } from './series/useSeries'

/** Ok. 1700 legów. */
const MAX_LEG_BYTES = 30_000_000
/** Tyle bajtów z początku pliku wystarcza na nagłówek. */
const HEAD_BYTES = 4096

/** null, gdy pliku tego rodzaju nie było. */
export interface Backup {
  series: Series[] | null
  legs: StoredLeg[] | null
  /** Nazwy plików, do komunikatu o błędach. */
  names: { series?: string; legs?: string }
}

interface WrongFile {
  name: string
  issues: readonly Issue[]
}

/** Błędy z każdego złego pliku. */
export class BackupError extends Error {
  readonly files: readonly WrongFile[]

  constructor(files: readonly WrongFile[]) {
    super(files.map(({ name }) => name).join(', '))
    this.name = 'BackupError'
    this.files = files
  }
}

/** Błędy w treści pliku. Każdy inny wyjątek leci dalej. */
function wrongFile(name: string, error: unknown): WrongFile {
  if (!(error instanceof ThrowsError)) throw error
  return { name, issues: error.issues }
}

/** Plik z legami ma kolumnę leg_id. Każdy inny sprawdzamy jak plik z rzutami, razem z komunikatem. */
async function hasLegs(file: File): Promise<boolean> {
  const head = new TextDecoder().decode(await readBytes(file.slice(0, HEAD_BYTES), file.name))
  const header = head.trimStart().split(/[\r\n]/, 1)[0]
  return header.replaceAll('"', '').split(',').includes('leg_id')
}

/** Sprawdza wszystkie pliki, zanim cokolwiek się zmieni. Przy błędach rzuca BackupError. */
export async function readBackup(files: readonly File[]): Promise<Backup> {
  const backup: Backup = { series: null, legs: null, names: {} }
  const wrong: WrongFile[] = []
  for (const file of files) {
    try {
      const kind = (await hasLegs(file)) ? 'legs' : 'series'
      if (backup[kind]) {
        const message = `wybrane są dwa pliki z ${kind === 'legs' ? 'legami' : 'rzutami'}, a naraz można wczytać jeden`
        throw new ThrowsError([{ line: null, message }])
      }
      if (kind === 'legs') backup.legs = parseLegs(await readText(file, MAX_LEG_BYTES))
      else backup.series = parseThrows(await readText(file, MAX_BYTES))
      backup.names[kind] = file.name
    } catch (error) {
      wrong.push(wrongFile(file.name, error))
    }
  }
  if (wrong.length) throw new BackupError(wrong)
  return backup
}

/** Co się zmieniło. null, gdy pliku tego rodzaju nie było. */
export interface BackupPlan {
  series: ImportPlan | null
  legs: ImportPlan<StoredLeg> | null
}

/**
 * Łączy kopię z zapisanymi danymi w jednej transakcji i odświeża ekrany. Błąd w jednym rodzaju nie zmienia też
 * drugiego. Gdy treść pliku kłóci się z zapisaną, rzuca BackupError.
 */
export async function importBackup({ series, legs, names }: Backup): Promise<BackupPlan> {
  const plan = await change(
    run<BackupPlan>(['series', 'legs'], 'readwrite', ({ store, read }, done) =>
      read<StoredSeries[]>(store('series').getAll(), (storedSeries) =>
        read<StoredLeg[]>(store('legs').getAll(), (storedLegs) => {
          const wrong: WrongFile[] = []
          const planned = <T>(name: string | undefined, plan: () => T): T | null => {
            try {
              return plan()
            } catch (error) {
              wrong.push(wrongFile(name ?? '', error))
              return null
            }
          }
          const plan: BackupPlan = {
            series: series && planned(names.series, () => planImport(storedSeries, series)),
            legs: legs && planned(names.legs, () => planLegs(storedLegs, legs)),
          }
          if (wrong.length) throw new BackupError(wrong)
          for (const one of plan.series?.changed ?? []) store('series').put(one)
          for (const one of plan.legs?.changed ?? []) store('legs').put(one)
          done(plan)
        }),
      ),
    ),
  )
  announceLegs()
  await reloadLegs()
  return plan
}
