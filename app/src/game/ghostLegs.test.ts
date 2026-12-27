import { expect, it } from 'vitest'
import { preparePlayer } from '../engine/legEngine'
import { PLAYERS } from '../legCases'
import { compareWithChance } from './simulatedLegs'

// Osobny plik dla każdego rywala, żeby Vitest liczył je równolegle.
it('1000 legów autora z duchem zgadza się z szansą na lega', { timeout: 120_000 }, () => {
  const author = preparePlayer(PLAYERS.author).player
  const { chance, won, wonErrors, gapErrors, darts } = compareWithChance({ player: author, rival: author })
  console.info(`1000 legów autora z duchem: wygrane ${won}, szansa ${chance.toFixed(4)}, ${wonErrors.toFixed(2)} błędu; po lotce ${gapErrors.toFixed(2)} błędu; lotek ${darts}`)
  expect(Math.abs(wonErrors)).toBeLessThan(4)
  expect(Math.abs(gapErrors)).toBeLessThan(4)
})
