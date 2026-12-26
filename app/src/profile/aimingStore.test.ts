import { beforeEach, expect, it, vi } from 'vitest'
import type { AimingRequest } from '../engine/aimingEngine'
import { seriesOf } from '../profileCases'

vi.mock('../series/store', () => ({ saveThrow: async () => {}, readSeries: async () => [] }))

/** Worker, który na każde pytanie o serie od razu odpowiada gotową mapą. */
class FakeWorker {
  static all: FakeWorker[] = []
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror = null
  asked: string[] = []
  running = true
  constructor() {
    FakeWorker.all.push(this)
  }
  postMessage({ type, id, score }: AimingRequest & { score: number }) {
    this.asked.push(type)
    if (answering) this.onmessage?.({ data: { type: 'outcome', id, outcome: { status: 'ready', advice: { score } } } })
  }
  terminate() {
    this.running = false
  }
}
let answering: boolean
vi.stubGlobal('Worker', FakeWorker)

const series = [seriesOf('T20', [[0, 100]])]
const load = async () => {
  vi.resetModules()
  const store = await import('./aimingStore')
  const { addThrow } = await import('../series/useSeries')
  const time = '2026-12-26T10:00:00.000Z'
  return { ...store, save: () => addThrow({ id: 'a', target: 'T20' }, { x: 0, y: 0, segment: 'DB', time }, true) }
}

beforeEach(() => {
  FakeWorker.all = []
  answering = true
})

it('po wyjściu z ekranów wynik zostaje, a powrót niczego nie liczy', async () => {
  const { aimingState, leaveAiming, showAiming } = await load()
  showAiming(series, 501)
  expect(aimingState().status).toBe('ready')
  leaveAiming()
  showAiming(structuredClone(series), 501)
  expect(aimingState().status).toBe('ready')
  expect(FakeWorker.all.map(({ asked }) => asked)).toEqual([['series']])
})

it('stan należy tylko do rzutów, dla których powstał', async () => {
  const { aimingStateFor, showAiming } = await load()
  const others = [seriesOf('T18', [[0, 100]])]
  showAiming(series, 501)
  expect(aimingStateFor(structuredClone(series)).status).toBe('ready')
  expect(aimingStateFor(others)).toEqual({ status: 'computing', estimate: null })
  expect(aimingStateFor(null)).toEqual({ status: 'computing', estimate: null })
  showAiming(others, 501)
  expect(aimingStateFor(others).status).toBe('ready')
  expect(aimingStateFor(series).status).toBe('computing')
})

it('wyjście w trakcie liczenia je przerywa', async () => {
  const { leaveAiming, showAiming } = await load()
  answering = false
  showAiming(series, 501)
  leaveAiming()
  expect(FakeWorker.all[0].running).toBe(false)
})

it('zapisana lotka zwalnia pamięć, ale tylko wtedy, gdy ekrany są zamknięte', async () => {
  const { aimingState, leaveAiming, save, showAiming } = await load()
  showAiming(series, 501)
  await save()
  expect(FakeWorker.all[0].running).toBe(true)
  leaveAiming()
  await save()
  expect(FakeWorker.all[0].running).toBe(false)
  expect(aimingState()).toEqual({ status: 'computing', estimate: null })
})
