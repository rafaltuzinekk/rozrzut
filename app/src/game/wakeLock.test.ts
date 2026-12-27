import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { keepScreenOn } from './wakeLock'

class FakeDocument extends EventTarget {
  visibilityState = 'visible'
  show(state: 'visible' | 'hidden') {
    this.visibilityState = state
    this.dispatchEvent(new Event('visibilitychange'))
  }
}

let page: FakeDocument
let locks: { release: ReturnType<typeof vi.fn> }[]
beforeEach(() => {
  page = new FakeDocument()
  locks = []
  vi.stubGlobal('document', page)
  const request = async () => {
    locks.push({ release: vi.fn(async () => {}) })
    return locks.at(-1)
  }
  vi.stubGlobal('navigator', { wakeLock: { request } })
})
afterEach(() => vi.unstubAllGlobals())
const flush = async () => {
  for (let i = 0; i < 10; i++) await null
}

it('prosi od razu i po każdym powrocie do aplikacji, a na koniec zwalnia', async () => {
  const stop = keepScreenOn()
  await flush()
  expect(locks).toHaveLength(1)
  page.show('hidden')
  await flush()
  expect(locks).toHaveLength(1)
  page.show('visible')
  await flush()
  expect(locks).toHaveLength(2)
  stop()
  expect(locks[1].release).toHaveBeenCalledOnce()
  page.show('visible')
  await flush()
  expect(locks).toHaveLength(2)
})

it('zgoda, która przyszła po wyjściu, od razu się zwalnia', async () => {
  keepScreenOn()()
  await flush()
  expect(locks[0].release).toHaveBeenCalledOnce()
})

it('odmowa i przeglądarka bez tej funkcji niczego nie psują', async () => {
  vi.stubGlobal('navigator', { wakeLock: { request: () => Promise.reject(new DOMException('nie', 'NotAllowedError')) } })
  keepScreenOn()()
  vi.stubGlobal('navigator', {})
  keepScreenOn()()
  await flush()
})
