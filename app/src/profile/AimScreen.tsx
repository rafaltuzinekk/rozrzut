import { type ReactNode, useState } from 'react'
import type { Held } from '../board/Board'
import type { AimingState } from '../engine/aiming'
import type { Advice, Aim } from '../engine/aimMap'
import type { Point } from '../engine/board'
import { type Estimate, profileDarts, STAGES } from '../engine/estimate'
import { placeName } from '../engine/mapGrid'
import type { Series } from '../engine/throws'
import { Header } from '../Header'
import { darts } from '../series/words'
import { placeAt } from './aimingStore'
import { heatRange, mapValue, toMap } from './heat'
import { MapBoard } from './MapBoard'
import { NextThrows } from './NextThrows'
import { ScoreField } from './ScoreField'
import { aimValue, missingWords, NO_SPREAD, smallSpread } from './words'

interface AimScreenProps {
  /** Czyj to profil, np. „Twój profil”. */
  title: string
  /** Serie z co najmniej jedną lotką. */
  series: readonly Series[]
  state: AimingState
  score: number
  onScore: (score: number) => void
  profileLink: string
  /** Zdanie pod mapą punktów, czyli od 171. */
  pointsNote?: string
  onRetry: () => void
}

/** Najlepszy cel i mapa dla wyniku od 2 do 501. */
export function AimScreen({ title, series, state, score, onScore, profileLink, pointsNote, onRetry }: AimScreenProps) {
  /** Dotknięte miejsce i profil, z którego jest jego wartość. */
  const [touched, setTouched] = useState<{ place: Aim; estimate: Estimate } | null>(null)
  const thrown = series.reduce((sum, { throws }) => sum + throws.length, 0)
  const missing = STAGES.initial - profileDarts(series)
  const advice = missing <= 0 && state.status === 'ready' ? state.advice : null
  const waiting = missing <= 0 && state.status === 'computing'
  // Po zmianie rzutów profil jest nowy, więc wartość ze starego już się nie liczy.
  const place = touched && state.status === 'ready' && touched.estimate === state.estimate ? touched.place : null

  const change = (next: number) => {
    if (next === score) return
    setTouched(null)
    onScore(next)
  }
  const hold = (held: Held | null) => {
    // Zaraz po zmianie wyniku mapa jest jeszcze poprzednia.
    if (!held || state.status !== 'ready' || advice?.score !== score) return
    const point = toMap(held.point)
    const value = mapValue(advice.map, point)
    setTouched({ place: { point, name: placeName(point), value }, estimate: state.estimate })
  }
  const release = async (from: Point) => {
    const point = toMap(from)
    const exact = await placeAt(point)
    // Gracz mógł już dotknąć gdzie indziej albo zmienić wynik.
    const same = (now: Aim) => now.point[0] === point[0] && now.point[1] === point[1]
    if (exact) setTouched((now) => (now && same(now.place) ? { ...now, place: exact } : now))
  }

  return (
    <main className="view view-aim">
      <div className="view-head">
        <Header parent={profileLink}>
          <div className="top-titles">
            <h1>Gdzie celować</h1>
            <p>{thrown ? `${title}, ${darts(thrown)}` : title}</p>
          </div>
        </Header>
        {(advice || waiting) && <ScoreField score={score} onChange={change} />}
      </div>
      <div className="view-board">
        <MapBoard advice={advice} place={advice && place && place.point} onHold={hold} onPoint={release} />
      </div>
      <div className="view-rest">
        {advice ? (
          <Values advice={advice} place={place} />
        ) : (
          <p className="note-text">{noMapWords(state, thrown, missing)}</p>
        )}
        {advice?.kind === 'points' && pointsNote && <p className="unit unit-more">{pointsNote}</p>}
      </div>
      {advice || waiting ? null : missing <= 0 && state.status === 'error' ? (
        <div className="view-bottom">
          <button type="button" className="button button-main" onClick={onRetry}>
            Spróbuj jeszcze raz
          </button>
        </div>
      ) : (
        <NextThrows />
      )}
    </main>
  )
}

function Values({ advice, place }: { advice: Advice; place: Aim | null }) {
  const { kind, best, simple } = advice
  const show = (value: number) => aimValue(value, kind)
  const { worst } = heatRange(advice)
  return (
    <>
      <div className="scale">
        <span>{kind === 'points' ? `do ${Math.round(worst)}` : show(worst)}</span>
        <i />
        <span>{show(best.value)}</span>
      </div>
      <div aria-live="polite">
        <p className="aim-best">
          <b>{best.name}</b>
          najlepszy cel
          <strong className="value">{show(best.value)}</strong>
        </p>
        <p className="aim-other">
          {place ? `Tutaj, ${place.name}` : `Środek ${simple.name}`}
          <strong className="value">{show((place ?? simple).value)}</strong>
        </p>
      </div>
      <p className="unit">
        {kind === 'points'
          ? 'Punkty z trzech lotek. Od 171 mapa się nie zmienia.'
          : 'Średnia liczba podejść do zera. Im mniej, tym lepiej.'}
      </p>
    </>
  )
}

/** Dlaczego nie ma mapy. */
function noMapWords(state: AimingState, thrown: number, missing: number): ReactNode {
  if (!thrown) return `Mapa powstaje z twoich rzutów. Potrzeba co najmniej ${STAGES.initial} lotek.`
  if (missing > 0) return `Do mapy brakuje ${missingWords(missing)}.`
  if (state.status === 'noSpread') return NO_SPREAD
  if (state.status === 'narrow') {
    return `Twoje lotki leżą zbyt blisko siebie, żeby policzyć mapę. Najmniejszy rozrzut to ${smallSpread(state.smallest)}, a potrzeba ok. 0,6 mm.`
  }
  if (state.status === 'error') return 'Nie udało się policzyć mapy. Zapisane rzuty są bez zmian.'
  return 'Liczymy mapę…'
}
