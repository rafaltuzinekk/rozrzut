import type { ReactNode } from 'react'
import { goBack } from './history'

/** Strzałka „Wstecz”. parent to ekran nadrzędny, na który prowadzi po wejściu z linku. */
export function BackArrow({ parent = '#' }: { parent?: string }) {
  return (
    <button type="button" className="back" aria-label="Wstecz" onClick={() => goBack(parent)}>
      <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
        <path d="M34 22H12M21 12 11 22l10 10" />
      </svg>
    </button>
  )
}

/** Nagłówek każdego ekranu poza startem: strzałka, tytuł i najwyżej jedna rzecz po prawej. */
export function Header({ parent, children }: { parent?: string; children: ReactNode }) {
  return (
    <header className="top">
      <BackArrow parent={parent} />
      {children}
    </header>
  )
}
