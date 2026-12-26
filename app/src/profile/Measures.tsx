import type { ReactNode } from 'react'
import type { ProfileCI } from '../engine/estimate'
import { type Profile, spreadOf } from '../engine/profile'
import { axisMax } from './scales'
import { driftRange, driftWords, spreadRange } from './words'

// Osie mają 350 jednostek, a na szerszym ekranie się rozciągają.
const WIDTH = 350
const SPREAD_AXIS_MM = 60
const DRIFT_AXIS_MM = 30
// Tyle zostaje na kreskę na końcach osi.
const SPREAD_WIDTH = 348
const DRIFT_HALF = 168
// Pasek dłuższy niż oś kończy się tuż za ostatnią kreską.
const DRIFT_OVER = 31 / 30

/** Rozrzut i znoszenie w obu osiach, z paskiem przedziału. */
export function Measures({ profile, ci }: { profile: Profile; ci: ProfileCI | null }) {
  const sd = profile.cov && spreadOf(profile.cov).sd
  return (
    <>
      {sd && <Spread sd={sd} intervals={ci?.sd} />}
      <Drift shift={profile.shift} intervals={ci?.shift} hasNote={!sd && ci !== null} />
    </>
  )
}

const NAMES = ['W poziomie', 'W pionie']
const INTERVAL_NOTE = 'kreska: 95% przedział ufności'

function Spread({ sd, intervals }: { sd: readonly number[]; intervals?: ProfileCI['sd'] }) {
  const max = axisMax(sd, SPREAD_AXIS_MM)
  const at = (value: number) => 1 + (Math.min(value, max) / max) * SPREAD_WIDTH
  const ticks = [0, 1, 2, 3].map((i) => (i * max) / 3)
  return (
    <Section name="Rozrzut" note={intervals && INTERVAL_NOTE}>
      {sd.map((value, i) => (
        <Measure
          key={i}
          name={NAMES[i]}
          value={`${Math.round(value)} mm`}
          range={intervals && spreadRange(intervals[i])}
          axis={ticks.map((tick) => `M${at(tick)} 7v12`).join('')}
          bar={intervals && [at(intervals[i].low), at(intervals[i].high)]}
          mark={at(value)}
        />
      ))}
      {/* Zero stoi cały w obrębie osi. */}
      <Axis labels={ticks.map((tick) => [Math.max(4, at(tick)), tick])} />
    </Section>
  )
}

function Drift({ shift, intervals, hasNote }: { shift: readonly number[]; intervals?: ProfileCI['shift']; hasNote: boolean }) {
  const max = axisMax(shift, DRIFT_AXIS_MM)
  const at = (value: number) => {
    const cut = Math.min(Math.max(value / max, -DRIFT_OVER), DRIFT_OVER)
    return WIDTH / 2 + cut * DRIFT_HALF
  }
  const ticks = [-3, -2, -1, 0, 1, 2, 3].map((i) => (i * max) / 3)
  return (
    <Section name="Znoszenie" note={hasNote ? INTERVAL_NOTE : undefined}>
      {shift.map((value, i) => (
        <Measure
          key={i}
          name={NAMES[i]}
          value={driftWords(value, i ? 'y' : 'x')}
          range={intervals && driftRange(intervals[i])}
          axis={ticks.map((tick) => (tick ? `M${at(tick)} 8v10` : `M${at(0)} 3v20`)).join('')}
          bar={intervals && [at(intervals[i].low), at(intervals[i].high)]}
          mark={at(value)}
        />
      ))}
      <Axis labels={ticks.map((tick) => [at(tick), Math.abs(tick)])} />
    </Section>
  )
}

export function Section({ name, note, children }: { name: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={name}>
      <div className="section-top">
        <h2>{name}</h2>
        {note && <p>{note}</p>}
      </div>
      {children}
    </section>
  )
}

interface MeasureProps {
  name: string
  value: string
  range?: string
  axis: string
  /** Początek i koniec przedziału na osi. */
  bar?: [number, number]
  mark: number
}

function Measure({ name, value, range, axis, bar, mark }: MeasureProps) {
  return (
    <div className="measure">
      <div className="measure-text">
        <span>{name}</span>
        <span className="measure-value">
          {range && <span className="range">{range}</span>}
          <strong>{value}</strong>
        </span>
      </div>
      <svg viewBox={`0 0 ${WIDTH} 26`} preserveAspectRatio="none" aria-hidden="true">
        <path d={`M0 13H${WIDTH}${axis}`} className="measure-axis" />
        {bar && <path d={`M${bar[0]} 13H${bar[1]}`} className="measure-bar" />}
        <path d={`M${mark} 4v18`} className="measure-mark" />
      </svg>
    </div>
  )
}

/** Liczby pod osią: [miejsce na osi, wartość]. Ostatnia ma jednostkę. */
function Axis({ labels }: { labels: [number, number][] }) {
  return (
    <div className="axis" aria-hidden="true">
      {labels.map(([at, value], i) => (
        <span key={i} style={{ left: `${(100 * at) / WIDTH}%` }}>
          {value}
          {i === labels.length - 1 && ' mm'}
        </span>
      ))}
    </div>
  )
}
