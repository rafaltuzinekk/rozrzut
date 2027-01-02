import { describe, expect, it } from 'vitest'
import cases from '../../shared/csv_cases.json'
import { BackupError, readBackup } from './backup'
import { formatThrows, parseThrows } from './engine/throws'
import { formatLegs } from './game/legFile'
import { sampleLeg } from './game/sampleLegs'

const THROWS = (cases.files as { text?: string }[])[0].text!
const { play: _, ...leg } = sampleLeg()
const LEGS = formatLegs([leg])
const file = (text: string, name = 'plik.csv') => new File([text], name)

async function problems(files: File[]) {
  try {
    await readBackup(files)
  } catch (error) {
    if (error instanceof BackupError) return error.files.map(({ name, issues }) => [name, issues.map(({ line }) => line)])
    throw error
  }
  return null
}

describe('rodzaj pliku', () => {
  it('poznaje po nagłówku, a nie po nazwie ani kolejności', async () => {
    const both = { series: parseThrows(THROWS), legs: [leg], names: { series: 'legi.csv', legs: 'rzuty.csv' } }
    expect(await readBackup([file(THROWS, 'legi.csv'), file(LEGS, 'rzuty.csv')])).toEqual(both)
    expect(await readBackup([file(LEGS, 'rzuty.csv'), file(THROWS, 'legi.csv')])).toEqual(both)
  })

  it('jeden plik nie rusza drugiego rodzaju, a sam nagłówek to pusta lista', async () => {
    expect(await readBackup([file(LEGS)])).toEqual({ series: null, legs: [leg], names: { legs: 'plik.csv' } })
    expect(await readBackup([file(THROWS)])).toEqual({ series: parseThrows(THROWS), legs: null, names: { series: 'plik.csv' } })
    expect(await readBackup([file(formatLegs([]))])).toEqual({ series: null, legs: [], names: { legs: 'plik.csv' } })
    expect(await readBackup([file(formatThrows([]))])).toEqual({ series: [], legs: null, names: { series: 'plik.csv' } })
  })

  it('rozumie BOM, CRLF, cudzysłowy, puste linie i inną kolejność kolumn', async () => {
    const reversed = LEGS.trimEnd().split('\n').map((line) => line.split(',').reverse().map((cell) => `"${cell}"`).join(','))
    expect(await readBackup([file(`\uFEFF\r\n${reversed.join('\r\n')}`)])).toEqual({ series: null, legs: [leg], names: { legs: 'plik.csv' } })
  })
})

describe('błędne pliki', () => {
  it('gdy jeden jest zły, nie oddaje żadnego, a podaje nazwę i wiersze', async () => {
    const spoiled = LEGS.replace(',player,1,1,501,', ',player,1,1,500,')
    expect(await problems([file(THROWS), file(spoiled, 'zle-legi.csv')])).toEqual([['zle-legi.csv', [2]]])
    expect(await problems([file('co to jest', 'inny.csv'), file(spoiled, 'zle-legi.csv')])).toEqual([
      ['inny.csv', [1, 1]], ['zle-legi.csv', [2]],
    ])
  })

  it('podaje nazwę pliku, którego telefon nie oddał', async () => {
    const lost = file(LEGS, 'z-chmury.csv')
    lost.slice = () => Object.assign(new Blob(), { arrayBuffer: () => Promise.reject(new DOMException('', 'NotReadableError')) })
    await expect(readBackup([file(THROWS), lost])).rejects.toMatchObject({ name: 'FileUnreadableError', file: 'z-chmury.csv' })
  })

  it('dwa pliki tego samego rodzaju to błąd', async () => {
    expect(await problems([file(LEGS, 'a.csv'), file(LEGS, 'b.csv')])).toEqual([['b.csv', [null]]])
    expect(await problems([file(THROWS, 'a.csv'), file(LEGS), file(THROWS, 'b.csv')])).toEqual([['b.csv', [null]]])
  })

  it('rzuty mają limit 10 MB, a legi 30 MB', async () => {
    const padded = (text: string, bytes: number) => file(text + '\n'.repeat(bytes - text.length))
    expect(await problems([padded(THROWS, 10_000_001)])).toEqual([['plik.csv', [null]]])
    expect(await problems([padded(LEGS, 10_000_001)])).toBeNull()
    expect(await problems([padded(LEGS, 30_000_001)])).toEqual([['plik.csv', [null]]])
  })
})
