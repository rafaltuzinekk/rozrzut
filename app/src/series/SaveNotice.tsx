import { Problem } from './Problem'
import { closeProblem, useSaving } from './saving'

/** Komunikat o zapisie lotki, widoczny na każdym ekranie. */
export function SaveNotice() {
  const { slow, problem } = useSaving()
  if (slow) return <Problem>Zapis jeszcze trwa. Nie zamykaj aplikacji.</Problem>
  return problem && <Problem onClose={closeProblem}>{problem}</Problem>
}
