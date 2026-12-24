// Kopia zapasowa: zapis i wczytanie pliku CSV.

import { isApple, isInstalled } from '../device'
import { decodeThrows, formatThrows, parseThrows, type Series, ThrowsError } from '../engine/throws'
import type { StoredSeries } from './series'

/** Ok. 90 tys. lotek. Większy plik to pomyłka, a telefonowi mogłoby zabraknąć pamięci. */
const MAX_BYTES = 10_000_000

const two = (value: number) => String(value).padStart(2, '0')

export function fileName(now: Date): string {
  return `rzuty-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.csv`
}

function download(file: File): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

/**
 * Oddaje plik ze wszystkimi seriami. Zwraca jego nazwę albo null, gdy gracz zamknął udostępnianie.
 *
 * W aplikacji z ekranu głównego iPhone'a pobieranie potrafi zawieść bez błędu (bugs.webkit.org,
 * zgłoszenie 209407), więc tam plik idzie przez udostępnianie. Trzeba je otworzyć od razu po
 * dotknięciu, dlatego serie muszą być już wczytane.
 */
export async function saveFile(series: readonly StoredSeries[], now: Date): Promise<string | null> {
  const file = new File([formatThrows(series)], fileName(now), { type: 'text/csv' })
  if (!(isApple() && isInstalled() && navigator.canShare?.({ files: [file] }))) {
    download(file)
    return file.name
  }
  try {
    await navigator.share({ files: [file] })
    return file.name
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null
    throw error
  }
}

/** Telefon nie oddał treści pliku, np. z dysku w chmurze bez internetu. */
export class FileUnreadableError extends Error {}

/** Serie z pliku albo ThrowsError ze wszystkimi błędami. */
export async function readFile(file: File): Promise<Series[]> {
  if (file.size > MAX_BYTES) {
    throw new ThrowsError([{ line: null, message: 'plik ma ponad 10 MB, więc to nie jest kopia z tej aplikacji' }])
  }
  let bytes: ArrayBuffer
  try {
    bytes = await file.arrayBuffer()
  } catch (cause) {
    throw new FileUnreadableError('nie udało się odczytać pliku', { cause })
  }
  return parseThrows(decodeThrows(bytes))
}
