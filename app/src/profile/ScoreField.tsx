import { type MouseEvent, useRef, useState } from 'react'
import { clampScore, isUnfinished, parseScore } from './words'

const PICKS = [501, 170, 121, 81, 60, 40, 32]

/** Ile zostało: pole, przyciski − i + oraz skróty. */
export function ScoreField({ score, onChange }: { score: number; onChange: (score: number) => void }) {
  /** To, co gracz właśnie pisze. null: w polu jest wynik mapy. */
  const [typed, setTyped] = useState<string | null>(null)
  const [left, setLeft] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const entered = useRef(false)
  const wrong = typed !== null && parseScore(typed) === null && (left || !isUnfinished(typed))

  const put = (next: number) => {
    setTyped(null)
    onChange(clampScore(next))
    input.current!.blur()
  }
  const type = (text: string) => {
    const digits = text.replace(/\D/g, '').slice(0, 3)
    setTyped(digits)
    setLeft(false)
    const next = parseScore(digits)
    if (next !== null) onChange(next)
  }
  const leave = () => {
    setLeft(true)
    if (typed !== null && parseScore(typed) !== null) setTyped(null)
  }
  // Pisanie od razu zastępuje cały wynik. Safari przy puszczeniu palca zamienia zaznaczenie na kursor, więc
  // przy pierwszym dotknięciu to blokujemy.
  const enter = () => {
    entered.current = true
    input.current!.select()
  }
  const lift = (event: MouseEvent) => {
    if (entered.current) event.preventDefault()
    entered.current = false
  }
  return (
    <>
      <div className="score-field">
        <label htmlFor="score">Zostało</label>
        <button type="button" aria-label="Mniej" onClick={() => put(score - 1)}>
          −
        </button>
        <input
          ref={input}
          id="score"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          enterKeyHint="done"
          value={typed ?? score}
          aria-invalid={wrong}
          aria-describedby={wrong ? 'score-hint' : undefined}
          onChange={(event) => type(event.target.value)}
          onFocus={enter}
          onMouseUp={lift}
          onBlur={leave}
          onKeyDown={(event) => event.key === 'Enter' && input.current!.blur()}
        />
        <button type="button" aria-label="Więcej" onClick={() => put(score + 1)}>
          +
        </button>
      </div>
      {wrong ? (
        <p id="score-hint" className="score-hint" role="status">
          Wpisz liczbę od 2 do 501.
        </p>
      ) : (
        // Bez wyjścia z pola przy dotknięciu skrótu, bo podpowiedź zajęłaby jego miejsce, zanim zadziała.
        <div className="picks score-picks" onMouseDown={(event) => event.preventDefault()}>
          {PICKS.map((one) => (
            <button key={one} type="button" aria-pressed={one === score} onClick={() => put(one)}>
              {one}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
