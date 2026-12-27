import { afterEach, expect, it, vi } from 'vitest'
import { readLastRival, saveLastRival } from './lastRival'

const memory = new Map<string, string>()
const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) }

afterEach(() => {
  vi.unstubAllGlobals()
  memory.clear()
})

it('za pierwszym razem Duch, a pod „Poziom” 60 mm', () => {
  vi.stubGlobal('localStorage', storage)
  expect(readLastRival()).toEqual({ kind: 'ghost', sd: 20 })
})

it('wraca ostatni rywal, a po Duchu nadal ostatni poziom', () => {
  vi.stubGlobal('localStorage', storage)
  for (const last of [{ kind: 'level', sd: 34 }, { kind: 'ghost', sd: 34 }] as const) {
    saveLastRival(last)
    expect(readLastRival()).toEqual(last)
  }
})

it('uszkodzony zapis i zablokowana pamięć to wybór początkowy', () => {
  vi.stubGlobal('localStorage', storage)
  for (const text of ['', 'level', 'level 4', 'level 61', 'level 20.5', 'inny 20', 'level x']) {
    memory.set('rozrzut-rywal', text)
    expect(readLastRival(), text).toEqual({ kind: 'ghost', sd: 20 })
  }
  const blocked = () => {
    throw new DOMException('nie', 'SecurityError')
  }
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked })
  saveLastRival({ kind: 'level', sd: 34 })
  expect(readLastRival()).toEqual({ kind: 'ghost', sd: 20 })
})
