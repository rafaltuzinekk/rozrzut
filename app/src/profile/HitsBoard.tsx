import { cameraTransform } from '../board/camera'
import { Face } from '../board/Face'
import { spreadEllipse } from '../board/shapes'
import { type Point, targetCenter } from '../engine/board'
import type { Profile } from '../engine/profile'
import type { Series } from '../engine/throws'
import { cloudScale } from './scales'

const SIZE = { width: 390, height: 340 }
const TARGET_SCALE = 1.3
// Znaczniki chmury mają na ekranie zawsze tyle samo, a ich wymiary niżej są w mm przy tej skali.
const CLOUD_MARKS_SCALE = 1.5

/** Trafienia w te serie jako punkty względem środka celu, z y w dół. */
const hitsPath = (series: readonly Series[], from: (target: string) => Point) =>
  series
    .flatMap(({ target, throws }) => {
      const [cx, cy] = from(target)
      return throws.map(({ x, y }) => (x === null || y === null ? '' : `M${(x - cx).toFixed(1)} ${(cy - y).toFixed(1)}h.01`))
    })
    .join('')

interface HitsBoardProps {
  series: readonly Series[]
  /** Cel albo null: wszystkie trafienia względem swoich celów. */
  target: string | null
  /** Pomiar, z którego jest elipsa. */
  profile: Profile | null
}

export function HitsBoard({ series, target, profile }: HitsBoardProps) {
  const cov = profile?.cov ?? null
  const cloud = cloudScale(cov)
  const scale = target ? TARGET_SCALE : cloud.scale
  // Tyle mm ma na rysunku jednostka wymiarów znaczników.
  const unit = target ? 1 : CLOUD_MARKS_SCALE / scale
  const aim: Point = target ? targetCenter(target) : [0, 0]
  const hits = target
    ? hitsPath(series.filter((one) => one.target === target), () => [0, 0])
    : hitsPath(series, targetCenter)
  const arm = 10 * unit
  const cross = `M${aim[0] - arm} ${-aim[1]}h${2 * arm}M${aim[0]} ${-aim[1] - arm}v${2 * arm}`
  return (
    <svg
      className="hits"
      viewBox={`0 0 ${SIZE.width} ${SIZE.height}`}
      role="img"
      aria-label={`Trafienia względem celu${cov ? ' i elipsa z dwiema trzecimi lotek' : ''}`}
    >
      <g style={{ transform: cameraTransform({ center: aim, scale }, SIZE) }}>
        {target ? (
          <Face rim="numbers" />
        ) : (
          <g className="rings" strokeWidth={unit}>
            {cloud.rings.map((r) => (
              <circle key={r} r={r} />
            ))}
          </g>
        )}
        {target && <path d={hits} className="hits-rim" strokeWidth={8} />}
        <path d={hits} className={target ? 'hits-marks' : 'hits-marks hits-cloud'} strokeWidth={target ? 5.4 : 3.4 * unit} />
        {!target && (
          <g className="ring-names" fontSize={10.5 * unit} strokeWidth={3 * unit}>
            {cloud.rings.slice(-3).map((r, i) => (
              <text key={r} x={r * Math.SQRT1_2} y={r * Math.SQRT1_2 + 4 * unit}>
                {i < 2 ? r : `${r} mm`}
              </text>
            ))}
          </g>
        )}
        {profile && cov && (
          <g
            className="spread"
            transform={`translate(${aim[0] + profile.shift[0]} ${-aim[1] - profile.shift[1]}) rotate(${spreadEllipse(cov).degrees})`}
          >
            <ellipse {...radii(cov)} className="spread-outline" strokeWidth={4.6 * unit} />
            <ellipse {...radii(cov)} strokeWidth={2.4 * unit} strokeDasharray={`${7 * unit} ${4 * unit}`} />
          </g>
        )}
        <g className="cross">
          <path d={cross} className="cross-outline" strokeWidth={6.5 * unit} />
          <path d={cross} strokeWidth={3.2 * unit} />
        </g>
      </g>
    </svg>
  )
}

function radii(cov: NonNullable<Profile['cov']>) {
  const { rx, ry } = spreadEllipse(cov)
  return { rx, ry }
}
