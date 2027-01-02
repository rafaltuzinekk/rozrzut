// Kopia zapasowa: pliki CSV z rzutami i legami, oddanie ich graczowi i odczyt treści.

import { isApple } from '../device'
import { decodeThrows, formatThrows, type Series, ThrowsError } from '../engine/throws'
import { formatLegs } from '../game/legFile'
import type { StoredLeg } from '../game/legs'

/** Ok. 90 tys. lotek. Większy plik to pomyłka, a telefonowi mogłoby zabraknąć pamięci. */
export const MAX_BYTES = 10_000_000

const two = (value: number) => String(value).padStart(2, '0')

function csv(name: string, text: string, now: Date): File {
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
  return new File([text], `${name}-${day}.csv`, { type: 'text/csv' })
}

/** Pliki kopii, najpierw rzuty. Rodzaj, którego nie ma, nie dostaje pliku. */
export function backupFiles(series: readonly Series[], legs: readonly StoredLeg[], now: Date): File[] {
  const files: File[] = []
  if (series.length) files.push(csv('rzuty', formatThrows(series), now))
  if (legs.length) files.push(csv('legi', formatLegs(legs), now))
  return files
}

/** Jedno dotknięcie to jedno pobranie, bo drugie przeglądarka potrafi zablokować bez żadnego błędu. */
export function download(file: File): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

/**
 * Czy pliki idą przez udostępnianie. Na iPhonie i iPadzie mieszczą się w nim oba naraz, a pobieranie w aplikacji
 * z ekranu głównego potrafi zawieść bez błędu (bugs.webkit.org, zgłoszenie 209407).
 */
export const canShare = (files: File[]) => isApple() && Boolean(navigator.canShare?.({ files }))

/**
 * Otwiera udostępnianie. Zwraca false, gdy gracz je zamknął.
 *
 * iPhone pozwala na to tylko od razu po dotknięciu, więc serie i legi muszą być już wczytane.
 */
export async function share(files: File[]): Promise<boolean> {
  try {
    await navigator.share({ files })
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return false
    throw error
  }
}

/** Telefon nie oddał treści pliku, np. z dysku w chmurze bez internetu. */
export class FileUnreadableError extends Error {
  /** Nazwa pliku. */
  readonly file: string

  constructor(file: string, cause: unknown) {
    super(`nie udało się odczytać pliku ${file}`, { cause })
    this.name = 'FileUnreadableError'
    this.file = file
  }
}

/** Treść pliku. Za duży odrzuca, zanim go odczyta. */
export async function readText(file: File, maxBytes: number): Promise<string> {
  if (file.size > maxBytes) {
    const message = `plik ma ponad ${maxBytes / 1e6} MB, więc to nie jest kopia z tej aplikacji`
    throw new ThrowsError([{ line: null, message }])
  }
  return decodeThrows(await readBytes(file, file.name))
}

/** Bajty pliku name albo jego części. */
export async function readBytes(part: Blob, name: string): Promise<ArrayBuffer> {
  try {
    return await part.arrayBuffer()
  } catch (cause) {
    throw new FileUnreadableError(name, cause)
  }
}
