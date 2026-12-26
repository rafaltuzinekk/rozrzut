import { seriesLink } from '../routes'
import { seriesToResume } from '../series/series'
import { useSeries } from '../series/useSeries'

/** Przycisk ekranu, któremu brakuje lotek: do niedokończonej serii albo do wyboru celu. */
export function NextThrows() {
  const all = useSeries().all ?? []
  const resumed = seriesToResume(all)
  const any = all.some(({ throws }) => throws.length > 0)
  return (
    <div className="view-bottom">
      <a href={resumed ? seriesLink(resumed.id) : '#cel'} className="button button-main">
        {any ? 'Rzucaj dalej' : 'Zmierz siebie'}
      </a>
    </div>
  )
}
