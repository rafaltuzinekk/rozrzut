// Liczby po polsku.

import type { Point } from '../engine/board'

const ONE_PLACE = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export const points = (value: number) => ONE_PLACE.format(value)

export const millimetres = (value: number) => `${Math.round(value)} mm`

/** Przesunięcie słowami, np. „9 mm w lewo, 4 mm w górę”. */
export function drift([x, y]: Point): string {
  const parts = [
    { size: Math.abs(x), way: x < 0 ? 'w lewo' : 'w prawo' },
    { size: Math.abs(y), way: y < 0 ? 'w dół' : 'w górę' },
  ]
  return (
    parts
      .filter(({ size }) => Math.round(size) > 0)
      .map(({ size, way }) => `${millimetres(size)} ${way}`)
      .join(', ') || 'brak'
  )
}
