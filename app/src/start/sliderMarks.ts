// Podpisy pod suwakiem celności.

import { MAX_SD, MIN_SD } from './startData'

export interface SliderMark {
  name: string
  sd: number
  /** start: podpis zaczyna się w tym miejscu, a nie jest na nim wyśrodkowany. */
  align?: 'start'
}

const PRO: SliderMark = { name: 'zawodowiec', sd: 8, align: 'start' }
const BEGINNER: SliderMark = { name: 'początkujący', sd: 50 }

export const START_MARKS: readonly SliderMark[] = [PRO, { name: 'autor', sd: 31 }, BEGINNER]

/** Położenia gracza, przy których „ty” zachodziłoby na podpis, w mm. Zmierzone na najwęższym ekranie, 360 px. */
const COVERED: readonly [SliderMark, from: number, to: number][] = [
  [PRO, 6, 25],
  [BEGINNER, 40, 59],
]

/** Podpisy na wyborze rywala: „ty” w miejscu gracza, bez tych, na które by zachodziło. */
export function marksWithPlayer(sd: number): SliderMark[] {
  const inRange = sd >= MIN_SD && sd <= MAX_SD
  const [pro, beginner] = COVERED.map(([mark, from, to]) => (sd >= from && sd <= to ? [] : [mark]))
  return [...pro, ...(inRange ? [{ name: 'ty', sd }] : []), ...beginner]
}
