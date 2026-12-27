import { describe, expect, it } from 'vitest'
import { ThrowsError } from '../engine/csv'
import { formatLegs, parseLegs } from './legFile'
import { courseOf, mergeLegs, type StoredLeg } from './legs'
import { sampleLeg } from './sampleLegs'

const withoutPlay = ({ play: _, ...leg }: StoredLeg): StoredLeg => leg
const ghost = sampleLeg({ id: 'g', seed: 3, starts: 'rival', rival: { kind: 'ghost' }, start: '2026-12-27T20:00:00.000Z' })
const LEG = sampleLeg()
const TEXT = formatLegs([LEG])
const LINES = TEXT.trimEnd().split('\n')
const HEADER = LINES[0].split(',')
const { steps, winner } = courseOf(LEG)

/** Plik z LEG, w którym w podanym wierszu (nagłówek to 1) zmieniono pola. */
function changed(line: number, fields: Record<string, string>): string {
  const lines = [...LINES]
  const cells = lines[line - 1].split(',')
  for (const [name, value] of Object.entries(fields)) cells[HEADER.indexOf(name)] = value
  lines[line - 1] = cells.join(',')
  return lines.join('\n')
}
const cell = (line: number, name: string) => LINES[line - 1].split(',')[HEADER.indexOf(name)]

function issuesOf(text: string): [number | null, string][] {
  try {
    parseLegs(text)
  } catch (error) {
    if (error instanceof ThrowsError) return error.issues.map(({ line, message }) => [line, message])
    throw error
  }
  return []
}

describe('zapis i odczyt', () => {
  it('po zapisie i odczycie są te same legi', () => {
    const legs = Array.from({ length: 30 }, (_, i) =>
      sampleLeg({
        id: `leg-${i}`, seed: i + 1, starts: i % 2 ? 'rival' : 'player',
        rival: i % 3 ? { kind: 'level', sd: 5 + i } : { kind: 'ghost' },
        start: new Date(Date.UTC(2026, 11, 27, 0, i)).toISOString(),
      }),
    )
    expect(parseLegs(formatLegs(legs))).toEqual(legs.map(withoutPlay))
    expect(formatLegs(parseLegs(formatLegs(legs)))).toBe(formatLegs(legs))
  })

  it('ma kolumny ze SPEC i jeden wiersz na lotkę', () => {
    expect(LINES[0]).toBe(
      'leg_id,leg_start_iso,leg_updated_iso,starts,rival,rival_sd_mm,throw_no,thrower,visit,dart,score_before,score_after,' +
        'aim,aim_x_mm,aim_y_mm,x_mm,y_mm,segment,chance_before,chance_after,finish_before,time_iso',
    )
    expect(LINES).toHaveLength(LEG.darts.length + 1)
    expect(LINES.at(-1)!.split(',')[HEADER.indexOf('chance_after')]).toBe(winner === 'player' ? '1.000000' : '0.000000')
    expect(cell(2, 'chance_after')).toBe(cell(3, 'chance_before'))
    expect(formatLegs([ghost]).split('\n')[1]).toMatch(/^g,[^,]+,[^,]+,rival,ghost,,1,rival,1,1,501,/)
  })

  it('niedokończony leg nie trafia do pliku', () => {
    const open: StoredLeg = { ...ghost, darts: ghost.darts.slice(0, 5), open: 1 }
    expect(formatLegs([open, LEG])).toBe(TEXT)
    expect(parseLegs(formatLegs([]))).toEqual([])
  })

  it('kolejność wierszy i kolumn jest dowolna, a BOM i CRLF są dozwolone', () => {
    const shuffled = [LINES[0], ...LINES.slice(1).reverse()].map((line) => line.split(',').reverse().join(','))
    expect(parseLegs(`\uFEFF${shuffled.join('\r\n')}\r\n`)).toEqual([withoutPlay(LEG)])
  })

  it('łączenie nie zależy od kolejności plików, a wygrywa późniejsza zmiana', () => {
    const later = { ...LEG, updated: '2026-12-28T00:00:00.000Z', darts: sampleLeg({ seed: 2 }).darts }
    const files = [[LEG], [later, ghost], [LEG]]
    expect(mergeLegs(files)).toEqual([later, ghost])
    expect(mergeLegs([...files].reverse())).toEqual([later, ghost])
    expect(() => mergeLegs([[LEG], [{ ...later, updated: LEG.updated }]])).toThrow('dwie różne wersje')
  })
})

describe('złe wartości w polach', () => {
  it.each<[string, Record<string, string>, string]>([
    ['pusty identyfikator', { leg_id: '' }, 'leg_id'],
    ['zły początek', { leg_start_iso: '2026-12-27' }, 'leg_start_iso'],
    ['nieistniejąca data zmiany', { leg_updated_iso: '2026-02-30T10:00:00Z' }, 'leg_updated_iso'],
    ['zła chwila lotki', { time_iso: 'wczoraj' }, 'time_iso'],
    ['nieznany zaczynający', { starts: 'ja' }, 'starts'],
    ['nieznany rywal', { rival: 'duch' }, 'rival'],
    ['duch z rozrzutem', { rival: 'ghost' }, 'rival_sd_mm'],
    ['poziom bez rozrzutu', { rival_sd_mm: '' }, 'rival_sd_mm'],
    ['poziom poza suwakiem', { rival_sd_mm: '61' }, 'rival_sd_mm'],
    ['poziom poniżej suwaka', { rival_sd_mm: '4' }, 'rival_sd_mm'],
    ['poziom co pół milimetra', { rival_sd_mm: '20.5' }, 'rival_sd_mm'],
    ['numer lotki', { throw_no: '0' }, 'throw_no'],
    ['nieznany rzucający', { thrower: 'X' }, 'thrower'],
    ['podejście', { visit: '1.5' }, 'visit'],
    ['lotka w podejściu', { dart: '-1' }, 'dart'],
    ['wynik przed', { score_before: 'a' }, 'score_before'],
    ['wynik po', { score_after: '-3' }, 'score_after'],
    ['cel, którego nie ma', { aim: 'T21' }, 'cel'],
    ['cel „0”', { aim: '0' }, 'cel'],
    ['cel BULL z serii', { aim: 'BULL' }, 'cel'],
    ['punkt celowania nie jest liczbą', { aim_x_mm: '1,5' }, 'liczba pól'],
    ['punkt celowania z wykładnikiem', { aim_x_mm: '1e2' }, 'aim_x_mm'],
    ['pusty punkt celowania', { aim_y_mm: '' }, 'aim_y_mm'],
    ['punkt celowania poza tarczą', { aim_x_mm: '200', aim_y_mm: '200' }, 'poza tarczą'],
    ['tylko jedna współrzędna', { x_mm: '' }, 'jedna współrzędna'],
    ['pole bez pozycji', { x_mm: '', y_mm: '', segment: 'S5' }, 'nie ma pozycji'],
    ['pole niezgodne z pozycją', { x_mm: '0', y_mm: '0', segment: 'T20' }, 'nie zgadza się'],
    ['pudło w polu punktowanym', { x_mm: '0', y_mm: '103', segment: '0' }, 'polu punktowanym'],
    ['odbita', { x_mm: '', y_mm: '', segment: 'X' }, 'odbit'],
    ['szansa powyżej 1', { chance_before: '1.2' }, 'chance_before'],
    ['ujemna szansa', { chance_after: '-0.1' }, 'chance_after'],
    ['za dokładna szansa', { finish_before: '0.1234567' }, 'finish_before'],
  ])('%s', (_, fields, message) => {
    const found = issuesOf(changed(4, fields))
    expect(found.map(([line]) => line)).toEqual([4])
    expect(found[0][1]).toContain(message)
  })

  it('zgłasza wszystkie, w kolejności wierszy', () => {
    const text = changed(3, { aim: 'T21', chance_before: 'x' }).split('\n')
    text[5] = 'za,mało,pól'
    expect(issuesOf(text.join('\n')).map(([line]) => line)).toEqual([3, 3, 6])
  })

  it('zły nagłówek', () => {
    const header = (names: string[]) => issuesOf(`${names.join(',')}\n`)
    expect(header(HEADER.slice(1))).toEqual([[1, 'brak kolumn: leg_id']])
    expect(header([...HEADER, 'extra'])).toEqual([[1, 'nieznane kolumny: „extra”']])
    expect(header([...HEADER, 'aim'])[0][1]).toContain('więcej niż raz')
    expect(issuesOf('')).toEqual([[null, 'plik jest pusty, brakuje nagłówka']])
  })
})

describe('leg niezgodny z zasadami', () => {
  const only = (text: string, line: number, message: string) => {
    const found = issuesOf(text)
    expect(found).toHaveLength(1)
    expect(found[0][0]).toBe(line)
    expect(found[0][1]).toContain(message)
  }

  it.each([
    ['starts', 'rival'],
    ['leg_start_iso', '2026-12-27T17:00:00.000Z'],
    ['leg_updated_iso', '2026-12-27T23:00:00.000Z'],
    ['rival_sd_mm', '21'],
  ])('różne %s w wierszach jednego lega', (name, value) => {
    only(changed(5, { [name]: value }), 5, name)
  })

  it('ta sama chwila i liczba zapisana inaczej to nie różnica', () => {
    expect(issuesOf(changed(5, { leg_start_iso: '2026-12-27T18:00:00Z', rival_sd_mm: '20.0' }))).toEqual([])
  })

  it('luka i powtórzenie w throw_no', () => {
    // Bez piątej lotki w szóstym wierszu jest szósta.
    only(LINES.filter((_, i) => i !== 5).join('\n'), 6, 'zamiast 5 jest 6')
    only([...LINES, LINES[4]].join('\n'), LINES.length + 1, 'powtarza się')
  })

  it.each([
    ['thrower', 'rival'],
    ['visit', '2'],
    ['dart', '2'],
    ['score_before', '500'],
    ['score_after', '2'],
  ])('%s niezgodne z przebiegiem', (name, value) => {
    // Czwarty wiersz to trzecia lotka gracza.
    only(changed(4, { [name]: value }), 4, `${name} ma być`)
  })

  it('zgłasza tylko pierwszy taki wiersz lega, ale każdy leg osobno', () => {
    const other = formatLegs([ghost]).trimEnd().split('\n').slice(1)
    const spoiled = (line: string) => line.replace(/^(([^,]*,){10})\d+/, '$1499')
    const lines = [LINES[0], ...LINES.slice(1).map(spoiled), ...other.map(spoiled)]
    expect(issuesOf(lines.join('\n')).map(([line]) => line)).toEqual([2, LINES.length + 1])
  })

  it('lotka po „bust”', () => {
    // Pierwsze podejście z „bust” i dołożona po nim lotka tego samego gracza.
    const seeds = Array.from({ length: 40 }, (_, i) => sampleLeg({ seed: i + 1 }))
    const leg = seeds.find((one) => courseOf(one).steps.some(({ bust, dart }) => bust && dart < 3))!
    const at = courseOf(leg).steps.findIndex(({ bust, dart }) => bust && dart < 3)
    const lines = formatLegs([leg]).trimEnd().split('\n')
    const cells = lines[at + 1].split(',')
    cells[HEADER.indexOf('dart')] = String(Number(cells[HEADER.indexOf('dart')]) + 1)
    cells[HEADER.indexOf('chance_before')] = cells[HEADER.indexOf('chance_after')]
    lines.splice(at + 2, 0, cells.join(','))
    const numbered = lines.map((line, i) => {
      const parts = line.split(',')
      if (i) parts[HEADER.indexOf('throw_no')] = String(i)
      return parts.join(',')
    })
    only(numbered.join('\n'), at + 3, 'thrower ma być')
  })

  it('lotka po wygranej i leg bez zwycięzcy', () => {
    const extra = LINES.at(-1)!.split(',')
    extra[HEADER.indexOf('throw_no')] = String(LINES.length)
    only([...LINES, extra.join(',')].join('\n'), LINES.length + 1, 'po wygranej')
    only(LINES.slice(0, -1).join('\n'), LINES.length - 1, 'zwycięzcy')
  })

  it('szansa po lotce różna od szansy przed następną albo od wyniku lega', () => {
    only(changed(6, { chance_after: '0.111111' }), 6, 'chance_after')
    only(changed(LINES.length, { chance_after: steps.at(-1)!.side === 'player' ? '0' : '1' }), LINES.length, 'chance_after')
  })
})
