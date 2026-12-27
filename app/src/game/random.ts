// Liczby losowe jednej lotki. Zależą tylko od ziarna lega, strony, numeru podejścia i numeru lotki, więc
// cofnięcie nie daje nowych rzutów.

import type { Side } from './rules'

export interface DartPlace {
  /** Ziarno lega: 32 bity. */
  seed: number
  side: Side
  /** Od 1. */
  visit: number
  dart: number
}

// Sąsiednie lotki startują z prawie tych samych liczb. Do 6 odrzuconych są wyraźnie zależne, a od ok. 12 już nie.
const SKIPPED = 16
const TWO_31 = 2 ** 31

/** Generator sfc32: tylko działania na liczbach 32-bitowych, więc w każdej przeglądarce taki sam. */
function sfc32(a: number, b: number, c: number): () => number {
  let counter = 1
  const next = () => {
    const out = (((a + b) | 0) + counter) | 0
    counter = (counter + 1) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 3)) | 0
    c = (c << 21) | (c >>> 11)
    c = (c + out) | 0
    return out >>> 0
  }
  for (let i = 0; i < SKIPPED; i++) next()
  return next
}

/** Dwie niezależne liczby z rozkładu normalnego 0, 1, metodą biegunową. */
export function dartNormals({ seed, side, visit, dart }: DartPlace): [number, number] {
  const next = sfc32(seed | 0, visit, 4 * (side === 'player' ? 0 : 1) + dart)
  const uniform = () => (next() + 0.5) / TWO_31 - 1
  for (;;) {
    const [u, v] = [uniform(), uniform()]
    const s = u * u + v * v
    if (s >= 1) continue
    const factor = Math.sqrt((-2 * Math.log(s)) / s)
    return [u * factor, v * factor]
  }
}
