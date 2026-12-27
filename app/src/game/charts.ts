// Kształty wykresów szansy: mały w trakcie lega i duży po nim. Jednostki to piksele przy szerokości 390.

import type { Course } from './rules'
import { shares } from './words'

export interface Place {
  x: number
  y: number
}

const path = (places: readonly Place[]) => `M${places.map(({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`
// Bez zbędnych zer i bez szumu dodawania.
const short = (value: number) => String(Math.round(value * 10) / 10)

export const LEG_CHART = { width: 390, height: 118, left: 20, right: 288, middle: 61 }
const WIDEST_STEP = 3.55
const HALF_HEIGHT = 43
/** Tyle od 50% mieści się w zwykłej skali. */
const ZOOMED = 0.25

export interface LegChart {
  line: string
  /** Pole między linią a 50%. */
  area: string
  /** Obecna szansa. */
  end: Place
}

/** Szanse gracza przed każdą lotką i teraz. null, dopóki żadnej nie ma. */
export function legChart(chances: readonly number[]): LegChart | null {
  if (!chances.length) return null
  const { left, right, middle } = LEG_CHART
  const step = Math.min(WIDEST_STEP, (right - left) / Math.max(1, chances.length - 1))
  const range = chances.some((chance) => Math.abs(chance - 0.5) > ZOOMED) ? 0.5 : ZOOMED
  const places = chances.map((chance, i) => ({ x: left + i * step, y: middle - ((chance - 0.5) / range) * HALF_HEIGHT }))
  const end = places[places.length - 1]
  const line = path(places)
  return { line, area: `${line}L${short(end.x)} ${middle}L${left} ${middle}Z`, end }
}

export const END_CHART = { width: 390, height: 236, left: 24, right: 366, bottom: 196, top: 46 }
/** Odstęp wartości pod nazwą punktu. */
export const VALUE_DROP = 22
// Nazwa i wartość ostatniej lotki zajmują miejsce od tego x do krawędzi.
const LAST_LABEL_LEFT = 296
const LAST_LABEL_RIGHT = 352

export interface ChartLabel {
  point: Place
  /** Początek, środek albo koniec napisu i linia pisma nazwy. */
  x: number
  y: number
  anchor: 'start' | 'middle' | 'end'
  name: string
  value: string
}

export interface EndChart {
  line: string
  area: string
  /** Wartość jest pod nazwą. stem to pionowa kreska od punktu do napisu. */
  start: ChartLabel & { stem: [from: number, to: number] }
  /** Najniższa szansa, a po przegranej najwyższa. Wartość stoi obok nazwy. null, gdy to start. */
  extreme: ChartLabel | null
  /** Ostatnia lotka, z wartością pod nazwą. */
  last: ChartLabel
  /** Podejścia pod osią: pierwsze, w połowie lega i ostatnie. Powtórzone są puste. */
  axis: [first: string, middle: string, last: string]
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)

/** Szanse od początku do końca lega, ostatnia to 1 albo 0. lastDart to nazwa pola ostatniej lotki. */
export function endChart({ steps }: Course, chances: readonly number[], lastDart: string): EndChart {
  const { left, right, bottom, top } = END_CHART
  const count = chances.length - 1
  const places = chances.map((chance, i) => ({
    x: left + (i * (right - left)) / count,
    y: bottom - chance * (bottom - top),
  }))
  const value = (i: number) => shares(chances[i])[0]
  const won = chances[count] === 1

  // Start: napis nad punktem, a gdy tam nie ma miejsca, pod nim.
  const first = places[0]
  const above = first.y >= 102
  const start = {
    point: first, x: 20, y: above ? 66 : first.y + 42, anchor: 'start' as const, name: 'Start', value: value(0),
    stem: (above ? [short(first.y - 8), 94] : [short(first.y + 8), short(first.y + 26)]).map(Number) as [number, number],
  }

  // Ostatnia lotka: przy samym punkcie, a gdy biegnie tamtędy linia, nad nią albo pod nią.
  const near = places.slice(0, -1).filter(({ x }) => x >= LAST_LABEL_LEFT).map(({ y }) => y)
  const [highest, lowest] = [Math.min(bottom, ...near), Math.max(top, ...near)]
  const lastY = won
    ? highest > 74 ? 44 : Math.min(lowest + 24, bottom - VALUE_DROP - 4)
    : highest < 140 && lowest < 140 ? 160 : Math.max(16, highest - 12 - VALUE_DROP)
  const last = {
    point: places[count], x: LAST_LABEL_RIGHT, y: lastY, anchor: 'end' as const, name: lastDart, value: value(count),
  }

  const peak = chances.indexOf(won ? Math.min(...chances) : Math.max(...chances))
  let extreme: ChartLabel | null = null
  if (peak > 0) {
    const point = places[peak]
    // Dołek ma napis pod punktem, chyba że wszedłby na oś. Obok startu i ostatniej lotki napis się odsuwa.
    const under = won && point.y + 24 <= bottom - 6
    extreme = {
      point, x: clamp(point.x, 114, 250), y: under ? point.y + 24 : Math.max(16, point.y - 14), anchor: 'middle',
      name: won ? 'Dołek' : 'Szczyt', value: value(peak),
    }
    if (under) extreme.x = clamp(point.x, 64, 320)
  }

  const visits = Math.max(...steps.map(({ visit }) => visit))
  const middle = steps[Math.round(count / 2)]?.visit ?? visits
  const line = path(places)
  return {
    line, area: `${line}L${right} ${bottom}L${left} ${bottom}Z`, start, extreme, last,
    axis: ['podejście 1', middle > 1 && middle < visits ? String(middle) : '', visits > 1 ? String(visits) : ''],
  }
}
