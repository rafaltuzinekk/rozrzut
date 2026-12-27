import { expect, it } from 'vitest'
import { visitChances } from '../engine/legChance'
import { preparePlayer } from '../engine/legEngine'
import { PLAYERS } from '../legCases'
import { soloVisits } from './simulatedLegs'

it('20 000 legów samego autora ma rozkład liczby podejść z visitChances', { timeout: 120_000 }, () => {
  const legs = 20_000
  const { player } = preparePlayer(PLAYERS.author)
  // Pierwsza szansa dotyczy jednego podejścia.
  const chances = visitChances(player, 501)
  const moment = (power: number) => chances.reduce((sum, p, i) => sum + p * (i + 1) ** power, 0)
  const expected = moment(1)
  const sd = Math.sqrt(moment(2) - expected ** 2)
  // Kontrola samej wartości: 18,48 podejścia, odchylenie 7,65.
  expect(expected).toBeCloseTo(18.48, 1)
  expect(sd).toBeCloseTo(7.65, 1)

  const counts: number[] = []
  let total = 0
  for (let seed = 1; seed <= legs; seed++) {
    const visits = soloVisits(player, seed)
    counts[visits] = (counts[visits] ?? 0) + 1
    total += visits
  }
  let [largest, found, known] = [0, 0, 0]
  for (let n = 1; n < Math.max(counts.length, chances.length + 1); n++) {
    found += (counts[n] ?? 0) / legs
    known += chances[n - 1] ?? 0
    largest = Math.max(largest, Math.abs(found - known))
  }
  const mean = total / legs
  console.info(`20 000 legów: średnia ${mean.toFixed(3)}, oczekiwana ${expected.toFixed(3)}, różnica dystrybuant ${largest.toFixed(4)}`)
  expect(Math.abs(mean - expected)).toBeLessThan((4 * sd) / Math.sqrt(legs))
  expect(largest).toBeLessThan(0.015)
})
