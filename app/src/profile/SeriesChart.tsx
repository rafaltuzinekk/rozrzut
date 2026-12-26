import { useLayoutEffect, useRef } from 'react'
import type { Circle } from '../engine/estimate'
import { targetName } from '../series/words'
import { Section } from './Measures'
import { CHART_COLUMN, CHART_TOP_STEPS, chartScale, daysOf } from './scales'

const HEIGHT = 208
const FIRST_X = 78
const RIGHT = 30
/** Wysokości trzech kresek osi, od najniższej. */
const LINES = [150, 108, 66]
const STEP_PX = 42
// Pasek dłuższy niż wykres kończy się nad najwyższą kreską i tuż pod najniższą.
const TOP = LINES[0] - CHART_TOP_STEPS * STEP_PX
const BOTTOM = LINES[0] + 5

/** Średnica kręgu z dwiema trzecimi lotek w kolejnych seriach. */
export function SeriesChart({ circles }: { circles: readonly Circle[] }) {
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // Najnowsze serie są po prawej i to od nich zaczyna gracz.
    scroller.current!.scrollLeft = scroller.current!.scrollWidth
  }, [circles.length])

  const { base, step } = chartScale(circles)
  const y = (value: number) => Math.min(BOTTOM, Math.max(TOP, LINES[0] - ((value - base) / step) * STEP_PX))
  const x = (i: number) => FIRST_X + i * CHART_COLUMN
  const values = circles.map(({ value }) => Math.round(value))
  const width = x(circles.length - 1) + RIGHT
  const label = `Średnica kręgu z dwiema trzecimi lotek w ${circles.length} seriach, od ${Math.min(...values)} do ${Math.max(...values)} mm`
  return (
    <Section name="Seria po serii" note="krąg z 2/3 lotek">
      <div className="chart">
        <div className="chart-lines">
          {LINES.map((top) => (
            <i key={top} style={{ top }} />
          ))}
        </div>
        <div className="chart-scroll" ref={scroller}>
          <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={label}>
            {circles.map(({ id, target, value, ci }, i) => (
              <g key={id}>
                {ci && <path d={`M${x(i)} ${y(ci.low)}V${y(ci.high)}`} className="chart-bar" />}
                <circle cx={x(i)} cy={y(value)} r="7" />
                <text x={x(i)} y="178" className="chart-target">
                  {targetName(target)}
                </text>
              </g>
            ))}
            {daysOf(circles, new Date()).map(({ first, label }) => (
              <g key={first}>
                {first > 0 && <path d={`M${x(first) - 25} 30V204`} className="chart-day" />}
                <text x={x(first) - 17} y="200" className="chart-date">
                  {label}
                </text>
              </g>
            ))}
          </svg>
        </div>
        <div className="chart-axis" aria-hidden="true">
          {LINES.map((top, i) => (
            <span key={top} style={{ top }}>
              {base + i * step}
              {i === LINES.length - 1 && ' mm'}
            </span>
          ))}
        </div>
      </div>
    </Section>
  )
}
