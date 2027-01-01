import { describe, expect, it } from 'vitest'
import { type LoupeSide, loupePlace } from './Loupe'

const PHONE = { left: 0, right: 393, top: 0 }
const SERIES = { left: 0, right: 393, top: 202 }
const NARROW = { left: 0, right: 360, top: 0 }

describe('miejsce lupy', () => {
  it.each<[string, typeof PHONE, number, number, LoupeSide | null, LoupeSide, number, number]>([
    ['leg', PHONE, 160, 150, null, 'right', 239, 4],
    ['leg', PHONE, 181, 150, null, 'right', 239, 4],
    ['leg', PHONE, 182, 150, null, 'left', 4, 4],
    ['leg', PHONE, 100, 205, null, 'right', 239, 4],
    ['leg', PHONE, 100, 206, null, 'left', 4, 4],
    ['leg', PHONE, 211, 150, 'right', 'right', 239, 4],
    ['leg', PHONE, 212, 150, 'right', 'left', 4, 4],
    ['seria', SERIES, 196, 310, null, 'left', 4, 102],
    ['seria', SERIES, 141, 303, null, 'right', 239, 102],
    ['seria', SERIES, 141, 304, null, 'left', 4, 102],
    ['wąski ekran', NARROW, 180, 100, null, 'left', 4, 4],
    ['wąski ekran', NARROW, 180, 100, 'right', 'right', 206, 4],
  ])('%s %o, palec %i, %i, była %s: %s', (_, board, x, y, was, side, left, top) => {
    expect(loupePlace(board, x, y, was)).toEqual({ side, left, top })
  })

  it('na laptopie stoi przy krawędzi tarczy, a nie ekranu', () => {
    expect(loupePlace({ left: 124, right: 804, top: 110 }, 464, 300, null)).toEqual({ side: 'left', left: 128, top: 10 })
  })

  it('mieści się na ekranie i nigdy nie leży pod palcem', () => {
    for (const width of [360, 375, 390, 393, 430, 480]) {
      for (const top of [0, 60, 202]) {
        for (const was of [null, 'left', 'right'] as const) {
          // Palec wychodzi też ponad tarczę, bo przytrzymanie trwa poza nią.
          for (let x = 0; x <= width; x += 3) {
            for (let y = 0; y <= top + 300; y += 3) {
              const place = loupePlace({ left: 0, right: width, top }, x, y, was)
              const seen = place.left >= 4 && place.left + 150 <= width - 4 && place.top >= 4 && place.top >= top - 100
              const under = x >= place.left && x <= place.left + 150 && y >= place.top && y <= place.top + 174
              if (!seen || under) expect.fail(`ekran ${width}, góra ${top}, palec ${x}, ${y}, była ${was}`)
            }
          }
        }
      }
    }
  })
})
