import { Problem } from './Problem'
import { closeProblem, useSaving } from './saving'

/** Komunikat o zapisie lotki, widoczny na każdym ekranie. */
export function SaveNotice() {
  const { slow, problem, retry } = useSaving()
  if (slow) return <Problem>Zapis jeszcze trwa. Nie zamykaj aplikacji.</Problem>
  if (!problem) return null
  return retry ? <Problem onRetry={retry}>{problem}</Problem> : <Problem onClose={closeProblem}>{problem}</Problem>
}
