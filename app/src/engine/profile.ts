// Profil w punkcie celowania, jak profiles_at w engine/src/rozrzut/profile.py.

import { type Point, targetCenter } from './board'

/** Kowariancja w mm²: xx, xy, yy. */
export type Cov = readonly [xx: number, xy: number, yy: number]

export interface Profile {
  shift: Point
  /** null tylko dla celu z jedną lotką z pozycją. */
  cov: Cov | null
}

/** Cel → liczba lotek i profil. */
export type Targets = Readonly<Record<string, { n: number; profile: Profile }>>

export const K_DEFAULT = 100
export const H_DEFAULT_MM = 30

// Tyle lotek „waży” brak znoszenia i kołowy rozrzut w profilu ostrożnym.
const CAUTIOUS_WEIGHT = 15

/** Rozrzut w poziomie i w pionie oraz korelacja. */
export function spreadOf([xx, xy, yy]: Cov): { sd: Point; corr: number } {
  const sd: Point = [Math.sqrt(Math.max(xx, 0)), Math.sqrt(Math.max(yy, 0))]
  const product = sd[0] * sd[1]
  return { sd, corr: product > 0 ? Math.min(Math.max(xy / product, -1), 1) : 0 }
}

/**
 * Profil wspólny do wyboru celu: bliżej koła i braku znoszenia, tym bardziej, im mniej lotek.
 *
 * n to suma lotek celów z profilem, a count liczba tych celów. Wielkość rozrzutu zostaje z pomiaru.
 */
export function cautiousProfile(shift: Point, [xx, xy, yy]: Cov, n: number, count: number): Profile & { cov: Cov } {
  const pull = n / (n + CAUTIOUS_WEIGHT)
  const dof = n - count
  const total = dof + CAUTIOUS_WEIGHT
  const round = (CAUTIOUS_WEIGHT * (xx + yy)) / 2
  return {
    shift: [shift[0] * pull, shift[1] * pull],
    cov: [(dof * xx + round) / total, (dof * xy) / total, (dof * yy + round) / total],
  }
}

/** Liczb na punkt w wyniku profilesAt: przesunięcie x i y, kowariancja xx, xy, yy. */
export const PROFILE_SIZE = 5

/** Średnia ważona profilu wspólnego i profili celów dla punktów [x0, y0, x1, y1, …]. */
export function profilesAt(
  points: Float64Array,
  shared: Profile,
  targets: Targets,
  k = K_DEFAULT,
  h = H_DEFAULT_MM,
): Float64Array {
  const sharedCov = shared.cov
  if (!sharedCov) throw new Error('profil wspólny musi mieć rozrzut')
  if (!(k >= 0 && h > 0)) throw new Error('k musi być nieujemne, a h dodatnie')
  const base = [...shared.shift, ...sharedCov]
  const sources = Object.entries(targets).map(([name, { n, profile }]) => ({
    n,
    center: targetCenter(name),
    values: [...profile.shift, ...(profile.cov ?? sharedCov)],
  }))
  const count = points.length / 2
  const out = new Float64Array(count * PROFILE_SIZE)
  for (let i = 0; i < count; i++) {
    const row = i * PROFILE_SIZE
    let weight = k
    for (let j = 0; j < PROFILE_SIZE; j++) out[row + j] = k * base[j]
    for (const { n, center, values } of sources) {
      const dx = points[2 * i] - center[0]
      const dy = points[2 * i + 1] - center[1]
      const w = n * Math.exp(-(dx * dx + dy * dy) / (2 * h * h))
      weight += w
      for (let j = 0; j < PROFILE_SIZE; j++) out[row + j] += w * values[j]
    }
    if (!(weight > 0)) throw new Error('profil w punkcie wymaga k > 0 albo celów w pobliżu')
    for (let j = 0; j < PROFILE_SIZE; j++) out[row + j] /= weight
  }
  return out
}

/** Profil w jednym punkcie celowania. */
export function spreadAt(point: Point, shared: Profile, targets: Targets): { shift: Point; cov: Cov } {
  const [x, y, xx, xy, yy] = profilesAt(Float64Array.from(point), shared, targets)
  return { shift: [x, y], cov: [xx, xy, yy] }
}

/** Najmniejsze i największe odchylenie standardowe w dowolnym kierunku. */
export function sdRange(xx: number, xy: number, yy: number): [min: number, max: number] {
  const middle = (xx + yy) / 2
  const half = Math.hypot((xx - yy) / 2, xy)
  return [Math.sqrt(Math.max(middle - half, 0)), Math.sqrt(middle + half)]
}

/** Najmniejszy rozrzut w dowolnym kierunku wśród wyników profilesAt. */
export function smallestSd(profiles: Float64Array): number {
  let smallest = Infinity
  for (let i = 0; i < profiles.length; i += PROFILE_SIZE) {
    smallest = Math.min(smallest, sdRange(profiles[i + 2], profiles[i + 3], profiles[i + 4])[0])
  }
  return smallest
}
