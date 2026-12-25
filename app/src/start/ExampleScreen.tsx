import { BackArrow } from '../Header'
import { Actions, Scores, StartBoard, Title } from './parts'
import { EXAMPLE, NEW_T20_SERIES } from './startData'
import { drift, millimetres, points } from './words'

export function ExampleScreen() {
  const { throws, aim, best, t20, shift, cov } = EXAMPLE
  const [xx, , yy] = cov
  return (
    <main className="start start-example">
      <Title back={<BackArrow />}>Profil autora, {throws} lotek</Title>
      <StartBoard aim={aim} shift={shift} cov={cov} />
      <Scores best={best} t20={t20}>
        <p className="note">
          To przewidywanie modelu. W&nbsp;serii z&nbsp;23 grudnia, której model nie widział, autor zdobył
          w&nbsp;T20 {points(NEW_T20_SERIES)} punktu z&nbsp;trzech lotek. Sprawdzamy, skąd ta różnica.
        </p>
      </Scores>
      <dl className="profile">
        <div>
          <dt>Rozrzut w poziomie</dt>
          <dd>{millimetres(Math.sqrt(xx))}</dd>
        </div>
        <div>
          <dt>Rozrzut w pionie</dt>
          <dd>{millimetres(Math.sqrt(yy))}</dd>
        </div>
        <div>
          <dt>Znoszenie</dt>
          <dd>{drift(shift)}</dd>
        </div>
      </dl>
      <Actions>
        <a href="#" className="button">
          Wróć do suwaka
        </a>
      </Actions>
    </main>
  )
}
