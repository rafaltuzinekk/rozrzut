import type { ReactNode } from 'react'
import { LegChangedError } from '../game/legs'
import { LegGoneError, LegOpenError } from '../game/store'
import { SeriesGoneError } from './store'

/** Dlaczego telefon nie zapisał albo nie odczytał serii albo lega. */
export function storageProblem(error: unknown): string {
  if (error instanceof SeriesGoneError) return 'Tę serię usunięto w innej karcie.'
  if (error instanceof LegGoneError) return 'Tego lega usunięto w innej karcie.'
  if (error instanceof LegChangedError) return 'Leg zmienił się w innej karcie.'
  if (error instanceof LegOpenError) return 'Trwa już inny leg.'
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'VersionError') return 'W innej karcie działa nowsza wersja aplikacji. Odśwież tę stronę.'
  if (name === 'QuotaExceededError') return 'W telefonie brakuje miejsca.'
  return 'Przeglądarka nie daje dostępu do zapisanych danych. Odśwież stronę, a jeśli to nie pomoże, wyłącz tryb prywatny.'
}

/** Pasek nad ekranem, widoczny od razu, gdy zapis się nie uda. */
export function Problem({ children, onClose, onRetry }: { children: ReactNode; onClose?: () => void; onRetry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <p>{children}</p>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Spróbuj ponownie
        </button>
      )}
      {onClose && (
        <button type="button" onClick={onClose}>
          Zamknij
        </button>
      )}
    </div>
  )
}
