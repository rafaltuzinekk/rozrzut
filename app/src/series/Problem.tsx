import type { ReactNode } from 'react'
import { SeriesGoneError } from './store'

/** Dlaczego telefon nie zapisał albo nie odczytał serii. */
export function storageProblem(error: unknown): string {
  if (error instanceof SeriesGoneError) return 'Tę serię usunięto w innej karcie.'
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'VersionError') return 'W innej karcie działa nowsza wersja aplikacji. Odśwież tę stronę.'
  if (name === 'QuotaExceededError') return 'W telefonie brakuje miejsca.'
  return 'Przeglądarka nie daje dostępu do zapisanych danych. Odśwież stronę, a jeśli to nie pomoże, wyłącz tryb prywatny.'
}

/** Pasek nad ekranem, widoczny od razu, gdy zapis się nie uda. */
export function Problem({ children, onClose }: { children: ReactNode; onClose?: () => void }) {
  return (
    <div className="problem" role="alert">
      <p>{children}</p>
      {onClose && (
        <button type="button" onClick={onClose}>
          Zamknij
        </button>
      )}
    </div>
  )
}
