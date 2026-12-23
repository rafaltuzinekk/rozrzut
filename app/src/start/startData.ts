// Cele i punkty z shared/start.json, policzone w silniku (engine/scripts/build_start_table.py).

import { example, slider } from '../../../shared/start.json'
import type { Point } from '../engine/board'
import type { Cov } from '../engine/profile'

export interface Aim {
  /** Najlepszy punkt celowania w mm. */
  aim: Point
  /** Punkty z trzech lotek: w najlepszym celu i w środku T20. */
  best: number
  t20: number
}

export interface SliderRow extends Aim {
  /** Rozrzut w mm, równy w obu osiach. */
  sd: number
}

const ROWS: SliderRow[] = slider.map(([sd, x, y, best, t20]) => ({ sd, aim: [x, y], best, t20 }))

export const MIN_SD = ROWS[0].sd
export const MAX_SD = ROWS[ROWS.length - 1].sd

/** Wiersz dla rozrzutu od 5 do 60 mm, co 1 mm. */
export const rowFor = (sd: number): SliderRow => ROWS[sd - MIN_SD]

const [shiftX, shiftY, xx, xy, yy] = example.profile

export const EXAMPLE: Aim & { throws: number; shift: Point; cov: Cov } = {
  throws: example.throws,
  aim: [example.aim[0], example.aim[1]],
  best: example.best,
  t20: example.t20,
  shift: [shiftX, shiftY],
  cov: [xx, xy, yy],
}

// Punkty z trzech lotek w serii 99 lotek w T20 z 23 grudnia 2026. Tych rzutów nie ma jeszcze w danych
// publicznych. W etapie 5 zastąpi tę stałą wartość policzona z danych.
export const NEW_T20_SERIES = 50.2
