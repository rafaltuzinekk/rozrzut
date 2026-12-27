// Kopia zapasowa: zapis i wczytanie pliku CSV.

import { isApple, isInstalled } from '../device'
import { decodeThrows, formatThrows, parseThrows, type Series, ThrowsError } from '../engine/throws'
import type { StoredSeries } from './series'

/** Ok. 90 tys. lotek. Większy plik to pomyłka, a telefonowi mogłoby zabraknąć pamięci. */
export const MAX_BYTES = 10_000_000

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

/** Treść pliku. Za duży odrzuca, zanim go odczyta. */
export async function readText(file: File, maxBytes: number): Promise<string> {
  if (file.size > maxBytes) {
    const message = `plik ma ponad ${maxBytes / 1e6} MB, więc to nie jest kopia z tej aplikacji`
    throw new ThrowsError([{ line: null, message }])
  }
  return decodeThrows(await readBytes(file))
}

export async function readBytes(file: Blob): Promise<ArrayBuffer> {
  try {
    return await file.arrayBuffer()
  } catch (cause) {
    throw new FileUnreadableError('nie udało się odczytać pliku', { cause })
  }
}

/** Serie z pliku albo ThrowsError ze wszystkimi błędami. */
export const readFile = async (file: File): Promise<Series[]> => parseThrows(await readText(file, MAX_BYTES))
