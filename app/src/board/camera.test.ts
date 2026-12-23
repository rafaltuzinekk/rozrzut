import { expect, it } from 'vitest'
import type { Point } from '../engine/board'
import { cameraTransform, pointFromScreen } from './camera'

const SIZE = { width: 390, height: 386 }
const POINTS: Point[] = [[0, 0], [0, 103], [-37, -101], [166, 0], [-159.4, 159.4], [0.1, -225.5]]
const CAMERAS = [
  { center: [0, 0], scale: 0.9 },
  { center: [0, 0], scale: 0.77 },
  { center: [-106.6, -67.2], scale: 1.6 },
  { center: [0, 159.4], scale: 4 },
] as const

it.each(CAMERAS)('dotknięty punkt wraca do tych samych milimetrów, skala $scale', ({ center, scale }) => {
  // Tarcza na telefonie 360 px, przewinięta, i w polu szerszym niż rysunek.
  const boxes = [
    { left: 0, top: 93, width: 360, height: 356.3 },
    { left: 40.5, top: -120, width: 700, height: 386 },
  ]
  for (const box of boxes) {
    const fit = Math.min(box.width / SIZE.width, box.height / SIZE.height)
    for (const [x, y] of POINTS) {
      // Środek kamery jest w środku pola, a y na ekranie rośnie w dół.
      const clientX = box.left + box.width / 2 + (x - center[0]) * scale * fit
      const clientY = box.top + box.height / 2 - (y - center[1]) * scale * fit
      const matrix = {
        a: scale,
        e: SIZE.width / 2 - scale * center[0],
        f: SIZE.height / 2 + scale * center[1],
      }
      const point = pointFromScreen([clientX, clientY], box, SIZE, matrix)
      expect(point[0]).toBeCloseTo(x, 9)
      expect(point[1]).toBeCloseTo(y, 9)
    }
  }
})

it('zbliżenie odwraca znak y tylko przy rysowaniu', () => {
  expect(cameraTransform({ center: [-10, 20], scale: 1.6 }, SIZE)).toBe(
    'translate(195px, 193px) scale(1.6) translate(10px, 20px)',
  )
})
