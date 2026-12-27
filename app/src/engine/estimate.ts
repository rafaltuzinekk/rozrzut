// Profil gracza z serii zapisanych na telefonie, jak estimate_profile(…, intervals="jackknife")
// w engine/src/rozrzut/profile.py. Reguły są w docs/SPEC.md: „Szacowanie”, „Przedziały w aplikacji”
// i „Przypadki brzegowe”.

import { type Point, targetCenter } from './board'
import { type BoundedParameter, censoredFit, MIN_POSITIONED_WITH_MISSES } from './censored'
import { cautiousProfile, type Cov, type Profile, spreadOf, type Targets } from './profile'
import { studentQuantile } from './student'
import { compareSeries, type Series, visitOf } from './throws'

const BOUNCED_WARNING_SHARE = 0.05
/** Krąg serii pokazujemy od tylu lotek bez odbitych. */
const MIN_CIRCLE_DARTS = 15

/** Od tylu lotek profil jest wstępny, podstawowy i dokładny. */
export const STAGES = { initial: 15, basic: 30, full: 99 } as const
export type Stage = keyof typeof STAGES

export function stageOf(n: number): Stage | null {
  if (n >= STAGES.full) return 'full'
  if (n >= STAGES.basic) return 'basic'
  return n >= STAGES.initial ? 'initial' : null
}

// Korelację w przedziałach przycinamy, żeby atanh było skończone.
const MAX_ABS_CORR = 0.999
// Mniejsza zmiana profilu po usunięciu podejścia to zaokrąglenia, a nie niepewność.
const SMALLEST_ERROR = 1e-9

export interface Interval {
  low: number
  high: number
}

/** Przedziały ufności 95%, [poziomo, pionowo]. */
export interface ProfileCI {
  shift: [Interval, Interval]
  sd: [Interval, Interval]
  corr: Interval
}

export type TargetWarning =
  | { code: 'oneThrow' | 'twoThrows' | 'noInterval' }
  /** Same pudła, same odbite albo za mało lotek z pozycją przy pudłach. */
  | { code: 'noProfile' }
  | { code: 'zeroSpread'; axes: ('x' | 'y')[] }
  | { code: 'bound'; parameters: BoundedParameter[] }
  | { code: 'bounced'; share: number }

export type ProfileWarning =
  | { code: 'bounced'; share: number }
  /** Żaden cel nie ma przedziału, więc profil wspólny też go nie ma. */
  | { code: 'noIntervals' }
  /** Przedział wspólny nie obejmuje niepewności tych celów. */
  | { code: 'intervalWithout'; targets: string[] }

export interface TargetEstimate {
  /** Lotki z pozycją i pudła bez pozycji. */
  n: number
  positioned: number
  censored: number
  bounced: number
  visits: number
  bouncedShare: number
  profile: Profile | null
  ci: ProfileCI | null
  warnings: TargetWarning[]
}

/** Średnica w mm kręgu z dwiema trzecimi lotek jednej serii. */
export interface Circle {
  /** Seria, jej cel i chwila pierwszej lotki. */
  id: string
  target: string
  time: string
  value: number
  ci: Interval | null
}

export interface Estimate {
  targets: Record<string, TargetEstimate>
  /** Suma n celów, które mają profil. */
  n: number
  thrown: number
  censored: number
  bounced: number
  bouncedShare: number
  /** Sam pomiar. null, gdy w żadnym celu nie ma 2 lotek z pozycją. */
  shared: (Profile & { cov: Cov }) | null
  sharedCi: ProfileCI | null
  /** Tylko do wyboru celu, mapy i strategii. */
  cautious: (Profile & { cov: Cov }) | null
  /** Kręgi serii od najstarszej. */
  circles: Circle[]
  warnings: ProfileWarning[]
}

interface Visit {
  points: Point[]
  censored: number
  bounced: number
}

type Input = { n: number; profile: Profile }
/** Przesunięcie x i y, log σx, log σy, atanh korelacji: na tej skali liczymy przedziały. */
type Scaled = [number, number, number, number, number]

function visitsByTarget(series: readonly Series[]): Map<string, Visit[]> {
  const out = new Map<string, Visit[]>()
  for (const { target, throws } of series) {
    if (!throws.length) continue
    const visits: Visit[] = []
    for (const [i, { x, y, segment }] of throws.entries()) {
      const visit = (visits[visitOf(i) - 1] ??= { points: [], censored: 0, bounced: 0 })
      if (x !== null && y !== null) visit.points.push([x, y])
      else if (segment === 'X') visit.bounced += 1
      else visit.censored += 1
    }
    out.set(target, [...(out.get(target) ?? []), ...visits])
  }
  return out
}

/** Podejście z samymi odbitymi nic nie mówi o rozrzucie. */
const isInformative = ({ points, censored }: Visit) => points.length + censored > 0

function pool(visits: readonly Visit[]): Visit {
  return {
    points: visits.flatMap(({ points }) => points),
    censored: visits.reduce((sum, { censored }) => sum + censored, 0),
    bounced: visits.reduce((sum, { bounced }) => sum + bounced, 0),
  }
}

/** Średnia przesunięć i kowariancja z dzielnikiem n − 1. */
function moments(center: Point, points: readonly Point[]): Profile {
  const n = points.length
  const mean = [0, 1].map((axis) => points.reduce((sum, p) => sum + p[axis], 0) / n)
  const shift: Point = [mean[0] - center[0], mean[1] - center[1]]
  if (n < 2) return { shift, cov: null }
  // Ta sama współrzędna we wszystkich lotkach to dokładnie zero, a nie szum zaokrągleń średniej.
  const still = [0, 1].map((axis) => points.every((p) => p[axis] === points[0][axis]))
  const from = (p: Point, axis: number) => (still[axis] ? 0 : p[axis] - mean[axis])
  const moment = (i: number, j: number) => points.reduce((sum, p) => sum + from(p, i) * from(p, j), 0) / (n - 1)
  return { shift, cov: [moment(0, 0), moment(0, 1), moment(1, 1)] }
}

const hasProfile = ({ points, censored }: Visit) =>
  points.length >= (censored > 0 ? MIN_POSITIONED_WITH_MISSES : 1)

/** Lotki do profilu, czyli n z estimateProfile, ale bez szacowania. */
export function profileDarts(series: readonly Series[]): number {
  const targets = [...visitsByTarget(series).values()].map(pool).filter(hasProfile)
  return targets.reduce((sum, { points, censored }) => sum + points.length + censored, 0)
}

/** Profil celu albo null, gdy nie da się go policzyć. */
function fitTarget(target: string, visit: Visit, start?: Profile): { profile: Profile; bounds: BoundedParameter[] } | null {
  if (!hasProfile(visit)) return null
  const { points, censored } = visit
  const center = targetCenter(target)
  if (!censored) return { profile: moments(center, points), bounds: [] }
  const { profile, bounds } = censoredFit(center, points, censored, start?.cov ? { ...start, cov: start.cov } : undefined)
  // Poprawka, przy której wynik bez pudeł zgadza się ze zwykłym wzorem.
  const n = points.length + censored
  const [xx, xy, yy] = profile.cov
  const factor = n / (n - 1)
  return { profile: { shift: profile.shift, cov: [xx * factor, xy * factor, yy * factor] }, bounds }
}

const hasSpread = (cov: Cov | null): cov is Cov => cov !== null && cov[0] > 0 && cov[2] > 0

/** Kowariancje celów z wagami n − 1, przesunięcia z wagami n. null, gdy żaden cel nie ma rozrzutu. */
function sharedProfile(inputs: Iterable<Input>): (Profile & { cov: Cov }) | null {
  let [total, dof, x, y, xx, xy, yy] = [0, 0, 0, 0, 0, 0, 0]
  for (const { n, profile } of inputs) {
    total += n
    x += n * profile.shift[0]
    y += n * profile.shift[1]
    if (!profile.cov) continue
    dof += n - 1
    xx += (n - 1) * profile.cov[0]
    xy += (n - 1) * profile.cov[1]
    yy += (n - 1) * profile.cov[2]
  }
  return dof > 0 ? { shift: [x / total, y / total], cov: [xx / dof, xy / dof, yy / dof] } : null
}

function toScale({ shift }: Profile, cov: Cov): Scaled {
  const { sd, corr } = spreadOf(cov)
  const cut = Math.min(Math.max(corr, -MAX_ABS_CORR), MAX_ABS_CORR)
  return [shift[0], shift[1], Math.log(sd[0]), Math.log(sd[1]), Math.atanh(cut)]
}

/** Wariancja z usuwania po jednym podejściu: (V − 1) / V · Σ (θ − średnia θ)². */
function jackknifeVariance(values: readonly (readonly number[])[]): number[] {
  const count = values.length
  return values[0].map((_, i) => {
    const mean = values.reduce((sum, v) => sum + v[i], 0) / count
    return ((count - 1) / count) * values.reduce((sum, v) => sum + (v[i] - mean) ** 2, 0)
  })
}

function toInterval(estimate: Profile, cov: Cov, variance: readonly number[], dof: number): ProfileCI | null {
  const errors = variance.map(Math.sqrt)
  if (errors.slice(0, 4).some((error) => error < SMALLEST_ERROR)) return null
  const t = studentQuantile(dof)
  const back = [(v: number) => v, (v: number) => v, Math.exp, Math.exp, Math.tanh]
  const [x, y, sdX, sdY, corr] = toScale(estimate, cov).map((value, i) => ({
    low: back[i](value - t * errors[i]),
    high: back[i](value + t * errors[i]),
  }))
  // Dwa różne punkty dają zawsze korelację ±1: o niepewności nie wiemy nic.
  return { shift: [x, y], sd: [sdX, sdY], corr: errors[4] < SMALLEST_ERROR ? { low: -1, high: 1 } : corr }
}

/** Profile celu bez każdego podejścia po kolei albo null, gdy któremuś brakuje profilu lub rozrzutu. */
function withoutOneVisit(target: string, visits: readonly Visit[], full: Profile): (Profile & { cov: Cov })[] | null {
  const out: (Profile & { cov: Cov })[] = []
  for (const left of visits) {
    let fit: ReturnType<typeof fitTarget> = null
    try {
      fit = fitTarget(target, pool(visits.filter((visit) => visit !== left)), full)
    } catch {
      // Szacowanie się nie zbiegło, więc przedziału nie ma.
    }
    if (!fit || !hasSpread(fit.profile.cov)) return null
    out.push({ shift: fit.profile.shift, cov: fit.profile.cov })
  }
  return out
}

const circleOf = ([xx, , yy]: Cov) => 3 * Math.sqrt((xx + yy) / 2)

/** Krąg jednej serii, jak series_circle w silniku. null, gdy nie da się policzyć jej rozrzutu. */
export function seriesCircle(series: Series): Circle | null {
  const { id, target, throws } = series
  const visits = (visitsByTarget([series]).get(target) ?? []).filter(isInformative)
  let fit: ReturnType<typeof fitTarget> = null
  try {
    fit = fitTarget(target, pool(visits))
  } catch {
    // Szacowanie się nie zbiegło. Wykres pominie tę serię, a profil i mapa nie muszą na tym ucierpieć.
  }
  if (!fit?.profile.cov) return null
  const value = circleOf(fit.profile.cov)
  const circle = { id, target, time: throws[0].time, value, ci: null }
  const reduced =
    visits.length >= 2 && hasSpread(fit.profile.cov) ? withoutOneVisit(target, visits, fit.profile) : null
  if (!reduced) return circle
  const error = Math.sqrt(jackknifeVariance(reduced.map(({ cov }) => [Math.log(circleOf(cov))]))[0])
  if (error < SMALLEST_ERROR) return circle
  const factor = Math.exp(studentQuantile(visits.length - 1) * error)
  return { ...circle, ci: { low: value / factor, high: value * factor } }
}

function seriesCircles(series: readonly Series[]): Circle[] {
  const enough = ({ throws }: Series) => throws.filter(({ segment }) => segment !== 'X').length >= MIN_CIRCLE_DARTS
  return series.filter(enough).sort(compareSeries).flatMap((one) => seriesCircle(one) ?? [])
}

/** Profile celów po kolei według nazwy i złożony z nich profil wspólny i ostrożny. */
function fitTargets(series: readonly Series[]) {
  const visits = visitsByTarget(series)
  const inputs = new Map<string, Input>()
  const fits = [...visits].sort(([a], [b]) => (a < b ? -1 : 1)).map(([target, list]) => {
    const all = pool(list)
    const fit = fitTarget(target, all)
    if (fit) inputs.set(target, { n: all.points.length + all.censored, profile: fit.profile })
    return { target, visits: list.length, all, fit }
  })
  const n = [...inputs.values()].reduce((total, one) => total + one.n, 0)
  const shared = sharedProfile(inputs.values())
  return { visits, fits, inputs, n, shared, cautious: shared && cautiousProfile(shared.shift, shared.cov, n, inputs.size) }
}

/** Profil do gry i do wyboru celu: to samo co z estimateProfile, ale bez przedziałów, więc dużo szybciej. */
export function playerProfile(series: readonly Series[]): Pick<Estimate, 'n' | 'cautious'> & { targets: Targets } {
  const { n, cautious, inputs } = fitTargets(series)
  return { n, cautious, targets: Object.fromEntries(inputs) }
}

/** Profil wspólny, profile celów i przedziały ufności 95%. Czego nie da się policzyć, jest null. */
export function estimateProfile(series: readonly Series[]): Estimate {
  const { visits, fits, inputs, n, shared, cautious } = fitTargets(series)
  const targets: Record<string, TargetEstimate> = {}
  for (const { target, visits: count, all, fit } of fits) {
    const [positioned, n] = [all.points.length, all.points.length + all.censored]
    const share = all.bounced / (n + all.bounced)
    const warnings: TargetWarning[] = []
    if (!fit) warnings.push({ code: 'noProfile' })
    else {
      if (positioned === 1) warnings.push({ code: 'oneThrow' })
      if (positioned === 2) warnings.push({ code: 'twoThrows' })
      const { cov } = fit.profile
      const axes = (['x', 'y'] as const).filter((_, i) => cov && cov[2 * i] <= 0)
      if (axes.length) warnings.push({ code: 'zeroSpread', axes })
      if (fit.bounds.length) warnings.push({ code: 'bound', parameters: fit.bounds })
    }
    if (share > BOUNCED_WARNING_SHARE) warnings.push({ code: 'bounced', share })
    targets[target] = {
      n,
      positioned,
      censored: all.censored,
      bounced: all.bounced,
      visits: count,
      bouncedShare: share,
      profile: fit?.profile ?? null,
      ci: null,
      warnings,
    }
  }

  const sum = (pick: (one: TargetEstimate) => number) => Object.values(targets).reduce((total, one) => total + pick(one), 0)
  const [censored, bounced] = [sum((one) => one.censored), sum((one) => one.bounced)]
  const thrown = sum((one) => one.n) + bounced
  const bouncedShare = thrown ? bounced / thrown : 0
  const warnings: ProfileWarning[] = []
  if (bouncedShare > BOUNCED_WARNING_SHARE) warnings.push({ code: 'bounced', share: bouncedShare })
  let sharedCi: ProfileCI | null = null
  if (shared) {
    const total = [0, 0, 0, 0, 0]
    const missing: string[] = []
    let dof = 0
    for (const [target, { n, profile }] of inputs) {
      const units = visits.get(target)!.filter(isInformative)
      const reduced = units.length >= 2 && hasSpread(profile.cov) ? withoutOneVisit(target, units, profile) : null
      const own = reduced && jackknifeVariance(reduced.map((one) => toScale(one, one.cov)))
      const ci = own && toInterval(profile, profile.cov!, own, units.length - 1)
      if (!reduced || !ci) {
        missing.push(target)
        targets[target].warnings.push({ code: 'noInterval' })
        continue
      }
      targets[target].ci = ci
      dof += units.length - 1
      // Cel bez jednego podejścia zachowuje w profilu wspólnym wagi z pełnych danych.
      const changed = reduced.map((one) => {
        const pooled = sharedProfile([...inputs].map(([name, input]) => (name === target ? { n, profile: one } : input)))!
        return toScale(pooled, pooled.cov)
      })
      jackknifeVariance(changed).forEach((v, i) => (total[i] += v))
    }
    if (dof > 0) sharedCi = toInterval(shared, shared.cov, total, dof)
    if (!sharedCi) warnings.push({ code: 'noIntervals' })
    else if (missing.length) warnings.push({ code: 'intervalWithout', targets: missing })
  }
  return { targets, n, thrown, censored, bounced, bouncedShare, shared, sharedCi, cautious, circles: seriesCircles(series), warnings }
}

/** Cele, które wchodzą do profilu w punkcie celowania. */
export const mapTargets = ({ targets }: Estimate): Targets =>
  Object.fromEntries(Object.entries(targets).flatMap(([name, { n, profile }]) => (profile ? [[name, { n, profile }]] : [])))
