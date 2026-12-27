import { openInstead } from '../history'
import { legLink } from '../routes'
import type { StoredLeg } from './legs'
import { replaceQuestion } from './words'

interface ReplaceQuestionProps {
  leg: StoredLeg
  starting: boolean
  onReplace: () => void
}

/** Pytanie w miejscu dolnych przycisków: nowy leg usunie przerwany. */
export const ReplaceQuestion = ({ leg, starting, onReplace }: ReplaceQuestionProps) => (
  <div className="rival-bottom rival-question">
    <p>{replaceQuestion(leg)}</p>
    <button type="button" className="button" onClick={onReplace}>
      {starting ? 'Zaczynamy…' : 'Usuń i zacznij'}
    </button>
    <button type="button" className="button" onClick={() => openInstead(legLink(leg.id))}>
      Wróć do lega
    </button>
  </div>
)
