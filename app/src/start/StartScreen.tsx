import { Actions, Scores, StartBoard, Title } from './parts'
import { SpreadSlider } from './SpreadSlider'
import { rowFor } from './startData'

export function StartScreen({ sd, onChange }: { sd: number; onChange: (sd: number) => void }) {
  const { aim, best, t20 } = rowFor(sd)
  return (
    <main className="start">
      <Title>Gdzie celować przy twojej celności?</Title>
      <StartBoard aim={aim} shift={[0, 0]} cov={[sd * sd, 0, sd * sd]} />
      <Scores best={best} t20={t20} />
      <SpreadSlider sd={sd} onChange={onChange} />
      <Actions>
        <a href="#przyklad" className="button button-main">
          Zobacz przykład
        </a>
      </Actions>
    </main>
  )
}
