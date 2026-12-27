// Wczytanie kopii zapasowej: pliku z rzutami, pliku z legami albo obu naraz. Wszystko albo nic.

import { run } from './database'
import { type Issue, parseThrows, type Series, ThrowsError } from './engine/throws'
import { parseLegs } from './game/legFile'
import { planLegs, type StoredLeg } from './game/legs'
import { announceLegs } from './game/store'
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
}

/** Błędy z każdego złego pliku. */
export class BackupError extends Error {
  readonly files: readonly { name: string; issues: readonly Issue[] }[]

  constructor(files: BackupError['files']) {
    super(files.map(({ name }) => name).join(', '))
    this.name = 'BackupError'
    this.files = files
  }
}

/** Plik z legami ma kolumnę leg_id. Każdy inny sprawdzamy jak plik z rzutami, razem z komunikatem. */
async function hasLegs(file: File): Promise<boolean> {
  const head = new TextDecoder().decode(await readBytes(file.slice(0, HEAD_BYTES)))
  const header = head.trimStart().split(/[\r\n]/, 1)[0]
  return header.replaceAll('"', '').split(',').includes('leg_id')
}

/** Sprawdza wszystkie pliki, zanim cokolwiek się zmieni. Przy błędach rzuca BackupError. */
export async function readBackup(files: readonly File[]): Promise<Backup> {
  const backup: Backup = { series: null, legs: null }
  const wrong: { name: string; issues: readonly Issue[] }[] = []
  for (const file of files) {
    try {
      const kind = (await hasLegs(file)) ? 'legs' : 'series'
      if (backup[kind]) {
        const message = `wybrane są dwa pliki z ${kind === 'legs' ? 'legami' : 'rzutami'}, a naraz można wczytać jeden`
        throw new ThrowsError([{ line: null, message }])
      }
      if (kind === 'legs') backup.legs = parseLegs(await readText(file, MAX_LEG_BYTES))
      else backup.series = parseThrows(await readText(file, MAX_BYTES))
    } catch (error) {
      if (!(error instanceof ThrowsError)) throw error
      wrong.push({ name: file.name, issues: error.issues })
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

/** Łączy kopię z zapisanymi danymi w jednej transakcji. Błąd w jednym rodzaju nie zmienia też drugiego. */
export async function importBackup({ series, legs }: Backup): Promise<BackupPlan> {
  const plan = await change(
    run<BackupPlan>(['series', 'legs'], 'readwrite', ({ store, read }, done) =>
      read<StoredSeries[]>(store('series').getAll(), (storedSeries) =>
        read<StoredLeg[]>(store('legs').getAll(), (storedLegs) => {
          const plan = { series: series && planImport(storedSeries, series), legs: legs && planLegs(storedLegs, legs) }
          for (const one of plan.series?.changed ?? []) store('series').put(one)
          for (const one of plan.legs?.changed ?? []) store('legs').put(one)
          done(plan)
        }),
      ),
    ),
  )
  announceLegs()
  return plan
}
