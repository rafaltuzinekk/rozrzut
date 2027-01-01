import { useEffect, useId, useState } from 'react'
import type { AimChoice, LegView } from '../engine/legEngine'
import { aimTiles } from './words'

interface AimPickerProps {
  view: LegView
  /** Pyta o listę pól. null: odpowiedź już nie pasuje do lega. */
  choices: () => Promise<AimChoice[] | null>
  onChoose: (name: string) => void
  onCancel: () => void
}

/** Zmiana celu: pole programu i pięć następnych. Stoi zamiast wykresu, planu B i przycisków, więc ma ich wysokość. */
export function AimPicker({ view, choices, onChoose, onCancel }: AimPickerProps) {
  const id = useId()
  const [list, setList] = useState<AimChoice[] | null>(null)
  useEffect(() => {
    let shown = true
    void choices().then((answer) => {
      if (shown) setList(answer)
    })
    return () => {
      shown = false
    }
  }, [choices])
  return (
    <section className="aim-picker" aria-labelledby={id}>
      <div className="aim-picker-top">
        <div>
          <h2 id={id}>W co celujesz?</h2>
          <p>Wybierz albo dotknij pola na tarczy</p>
        </div>
        <button type="button" className="aim-cancel" onClick={onCancel}>
          Anuluj
        </button>
      </div>
      <div className="aim-tiles">
        {aimTiles(view, list).map((tile, i) =>
          tile ? (
            <button key={i} type="button" className="aim-tile" aria-pressed={tile.chosen} onClick={() => onChoose(tile.name)}>
              <b>{tile.name}</b>
              <span>{tile.note}</span>
            </button>
          ) : (
            <div key={i} className="aim-tile" />
          ),
        )}
      </div>
    </section>
  )
}
