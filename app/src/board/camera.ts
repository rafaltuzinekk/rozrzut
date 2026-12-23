// Przeliczanie między ekranem a tarczą. W tarczy są milimetry i y w górę, na ekranie y w dół.
// Znak y odwracamy tylko tutaj i w shapes.ts.

import type { Point } from '../engine/board'

export interface Camera {
  /** Punkt tarczy w środku widoku, w mm. */
  center: Point
  /** Jednostki rysunku na milimetr. */
  scale: number
}

export interface Size {
  width: number
  height: number
}

/** Transformacja CSS grupy, w której tarcza jest narysowana w milimetrach. */
export function cameraTransform({ center: [x, y], scale }: Camera, { width, height }: Size): string {
  return `translate(${width / 2}px, ${height / 2}px) scale(${scale}) translate(${-x}px, ${y}px)`
}

/**
 * Punkt tarczy w mm pod punktem ekranu.
 *
 * box to położenie rysunku na ekranie, size jego viewBox, a matrix aktualna transformacja grupy:
 * a to skala, e i f przesunięcie.
 */
export function pointFromScreen(
  [clientX, clientY]: Point,
  box: Size & { left: number; top: number },
  { width, height }: Size,
  { a, e, f }: Pick<DOMMatrixReadOnly, 'a' | 'e' | 'f'>,
): Point {
  // Rysunek mieści się w polu z zachowaniem proporcji i jest w nim wyśrodkowany.
  const fit = Math.min(box.width / width, box.height / height)
  const x = (clientX - box.left - box.width / 2) / fit + width / 2
  const y = (clientY - box.top - box.height / 2) / fit + height / 2
  return [(x - e) / a, (f - y) / a]
}
