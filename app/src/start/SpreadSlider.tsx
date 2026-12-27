import { useEffect, useRef } from 'react'
import { MAX_SD, MIN_SD } from './startData'
import { millimetres } from './words'

// Krąg o promieniu 1,5 odchylenia standardowego obejmuje dwie trzecie lotek.
const DIAMETER_SDS = 3

/** Podpis pod suwakiem. */
export interface SliderMark {
  name: string
  sd: number
  /** start: podpis zaczyna się w tym miejscu, a nie jest na nim wyśrodkowany. */
  align?: 'start'
}

const MARKS: SliderMark[] = [
  { name: 'zawodowiec', sd: 8, align: 'start' },
  { name: 'autor', sd: 31 },
  { name: 'początkujący', sd: 50 },
]

const percent = (sd: number) => (100 * (sd - MIN_SD)) / (MAX_SD - MIN_SD)

interface SpreadSliderProps {
  sd: number
  marks?: readonly SliderMark[]
  /** Każda zmiana, także w trakcie przesuwania. */
  onChange: (sd: number) => void
  /** Wybrana wartość: po puszczeniu suwaka i po każdym naciśnięciu klawisza. */
  onCommit?: (sd: number) => void
}

export function SpreadSlider({ sd, marks = MARKS, onChange, onCommit }: SpreadSliderProps) {
  const input = useRef<HTMLInputElement>(null)
  // onChange w Reakcie to zdarzenie input, a puszczenie suwaka to dopiero change przeglądarki.
  useEffect(() => {
    const slider = input.current!
    const commit = () => onCommit?.(slider.valueAsNumber)
    slider.addEventListener('change', commit)
    return () => slider.removeEventListener('change', commit)
  }, [onCommit])
  const diameter = millimetres(DIAMETER_SDS * sd)
  return (
    <div className="spread-slider">
      <div className="spread-label">
        <label htmlFor="spread">Dwie trzecie lotek w kręgu</label>
        <span className="spread-value">{diameter}</span>
      </div>
      <div className="slider">
        <div className="slider-track">
          <div className="slider-fill" style={{ width: `${percent(sd)}%` }} />
        </div>
        <input
          ref={input}
          id="spread"
          type="range"
          min={MIN_SD}
          max={MAX_SD}
          step={1}
          value={sd}
          aria-valuetext={diameter}
          onChange={(event) => onChange(event.target.valueAsNumber)}
        />
      </div>
      <div className="slider-marks" aria-hidden="true">
        {marks.map(({ name, sd: mark, align = 'middle' }) => (
          <span key={name} className={`slider-mark slider-mark-${align}`} style={{ left: `${percent(mark)}%` }}>
            {name}
          </span>
        ))}
      </div>
    </div>
  )
}
