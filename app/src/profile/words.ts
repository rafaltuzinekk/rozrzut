// Napisy ekranów profilu i mapy.

import type { Advice } from '../engine/aimMap'
import type { BoundedParameter } from '../engine/censored'
import { type Interval, type ProfileWarning, type Stage, stageOf, STAGES, type TargetWarning } from '../engine/estimate'
import { counted, darts, targetName } from '../series/words'

const STAGE_NAMES: Record<Stage, string> = {
  initial: 'profil wstępny',
  basic: 'profil podstawowy',
  full: 'profil dokładny',
}

/** Napis obok liczby lotek, np. „lotki w 5 celów” albo „lotek w T20”. */
export function dartsWords(count: number, targets: readonly string[]): string {
  const [only] = targets
  const where = targets.length > 1 ? counted(targets.length, 'cel', 'cele', 'celów') : only === 'BULL' ? 'środek' : only
  return `${darts(count).replace(/^\d+ /, '')} w ${where}`
}

/** Jaki to profil, a poniżej 15 lotek ile do niego brakuje. */
export function stageWords(n: number): string {
  const stage = stageOf(n)
  return stage ? STAGE_NAMES[stage] : `do profilu brakuje ${STAGES.initial - n}`
}

export const NO_SPREAD = 'Żeby policzyć rozrzut, potrzeba co najmniej 2 zaznaczonych trafień w jeden cel.'

/** Ile brakuje, w dopełniaczu: „8 lotek”, „1 lotki”. */
export const missingWords = (missing: number) => `${missing} ${missing === 1 ? 'lotki' : 'lotek'}`

const MIN_SCORE = 2
const MAX_SCORE = 501

export const clampScore = (score: number) => Math.min(Math.max(score, MIN_SCORE), MAX_SCORE)

/** Wynik z pola „Zostało” albo null, gdy to nie liczba od 2 do 501. */
export function parseScore(text: string): number | null {
  const score = Number(text)
  return score >= MIN_SCORE && score <= MAX_SCORE ? score : null
}

/** Puste pole i „1” mogą być początkiem dobrej liczby. */
export const isUnfinished = (text: string) => text === '' || text === '1'

const decimals = (places: number) =>
  new Intl.NumberFormat('pl-PL', { minimumFractionDigits: places, maximumFractionDigits: places })
const VALUES = { points: decimals(1), visits: decimals(2) }

export const aimValue = (value: number, kind: Advice['kind']) => VALUES[kind].format(value)

/** Rozrzut za mały na mapę albo szanse. Liczba jest zaokrąglona w dół, żeby nie wyglądała na wystarczającą. */
export function tooNarrow(smallest: number, what: 'mapę' | 'szanse'): string {
  const value = VALUES.points.format(Math.floor(smallest * 10) / 10)
  return `Twoje lotki leżą zbyt blisko siebie, żeby policzyć ${what}. Najmniejszy rozrzut to ${value} mm, a potrzeba ok. 0,6 mm.`
}

const whole = (value: number) => Math.round(Math.abs(value))

export const spreadRange = ({ low, high }: Interval) => `${whole(low)}–${whole(high)} mm`

const WAYS = { x: ['w lewo', 'w prawo'], y: ['w dół', 'w górę'] }

/** Znoszenie w jednej osi, np. „8 mm w lewo”. Zero nie ma kierunku. */
export function driftWords(value: number, axis: 'x' | 'y'): string {
  const size = `${whole(value)} mm`
  return whole(value) ? `${size} ${WAYS[axis][value < 0 ? 0 : 1]}` : size
}

export function driftRange({ low, high }: Interval): string {
  if (low < 0 && high > 0) return 'może być 0'
  return spreadRange(high <= 0 ? { low: high, high: low } : { low, high })
}

/** Dlaczego cel na mapie jest ostrożny. null, gdy profil jest za krótki albo już dokładny. */
export function cautiousNote(n: number): string | null {
  const stage = stageOf(n)
  if (!stage || stage === 'full') return null
  const note =
    'Cel liczymy ostrożnie: zakładamy, że znoszenie oraz różnica między rozrzutem w pionie i w poziomie są mniejsze, niż wyszło. Z każdą lotką to założenie znaczy mniej.'
  return stage === 'initial' ? `Do ${STAGES.basic} lotek profil jest wstępny. ${note}` : note
}

const PERCENT = new Intl.NumberFormat('pl-PL', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 })
// Intl wstawia przed % twardą spację, a w aplikacji procent stoi przy liczbie.
export const percent = (share: number) => PERCENT.format(share).replace(/\s/g, '')

/** „T19”, „T19 i D16”, „T19, D16 i D20”. */
function listed(names: readonly string[]): string {
  const last = names.at(-1)!
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} i ${last}` : last
}

export function profileWarning(warning: ProfileWarning): string {
  if (warning.code === 'bounced') {
    return `Odbite to ${percent(warning.share)} lotek. Nie wiadomo, gdzie by trafiły, więc profil może być mniej dokładny.`
  }
  if (warning.code === 'noIntervals') return 'Nie da się jeszcze podać przedziałów. Potrzeba więcej podejść w jeden cel.'
  const { targets } = warning
  const names = `${targets.length > 1 ? 'celów' : 'celu'} ${listed(targets.map(targetName))}`
  return `Przedziały nie uwzględniają ${names}, bo jest tam za mało podejść.`
}

const BOUNDED: Record<BoundedParameter, string> = {
  shiftX: 'znoszenie w poziomie',
  shiftY: 'znoszenie w pionie',
  sdX: 'rozrzut w poziomie',
  sdY: 'rozrzut w pionie',
  corr: 'kształt elipsy',
}

function boundWords(parameters: readonly BoundedParameter[]): string {
  const limits =
    parameters.length > 1
      ? 'Podane liczby to granice obliczeń.'
      : parameters[0] === 'corr'
        ? 'Narysowany kształt to granica obliczeń.'
        : 'Podana liczba to granica obliczeń.'
  return `Za dużo pudeł poza tarczą, żeby dobrze zmierzyć ${listed(parameters.map((name) => BOUNDED[name]))}. ${limits}`
}

export function targetWarning(warning: TargetWarning): string {
  switch (warning.code) {
    case 'bounced':
      return `Odbite to ${percent(warning.share)} lotek w ten cel. Nie wiadomo, gdzie by trafiły.`
    case 'noInterval':
      return 'Dla tego celu nie da się jeszcze podać przedziału. Potrzeba więcej podejść.'
    case 'noProfile':
      return 'Za mało zaznaczonych trafień, żeby policzyć ten cel. Jego lotki nie liczą się do profilu.'
    case 'oneThrow':
      return 'Jedno trafienie to za mało, żeby policzyć rozrzut.'
    case 'twoThrows':
      return 'Rozrzut z dwóch trafień jest bardzo niepewny.'
    case 'zeroSpread':
      if (warning.axes.length > 1) return 'Wszystkie trafienia są w jednym punkcie, więc rozrzut wynosi 0.'
      return `Rozrzut w ${warning.axes[0] === 'x' ? 'poziomie' : 'pionie'} wynosi 0, bo wszystkie trafienia są w jednej linii.`
    case 'bound':
      return boundWords(warning.parameters)
  }
}
