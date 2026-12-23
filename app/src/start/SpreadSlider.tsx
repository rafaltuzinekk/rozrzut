import { MAX_SD, MIN_SD } from './startData'
import { millimetres } from './words'

// Krąg o promieniu 1,5 odchylenia standardowego obejmuje dwie trzecie lotek.
const DIAMETER_SDS = 3

const MARKS = [
  { name: 'zawodowiec', sd: 8, align: 'start' },
  { name: 'autor', sd: 31, align: 'middle' },
  { name: 'początkujący', sd: 50, align: 'middle' },
]

const percent = (sd: number) => (100 * (sd - MIN_SD)) / (MAX_SD - MIN_SD)

export function SpreadSlider({ sd, onChange }: { sd: number; onChange: (sd: number) => void }) {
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
        {MARKS.map(({ name, sd: mark, align }) => (
          <span key={name} className={`slider-mark slider-mark-${align}`} style={{ left: `${percent(mark)}%` }}>
            {name}
          </span>
        ))}
      </div>
    </div>
  )
}
