// Strategia poza głównym wątkiem, żeby strona w tym czasie reagowała na dotyk.

import type { Profile, Targets } from './profile'
import { bestStrategy, type Options, type Solution } from './strategy'

export interface StrategyRequest {
  shared: Profile
  targets: Targets
  options?: Options
}

export type StrategyReply = { solution: Solution } | { error: string }

const reply = (message: StrategyReply, transfer: Transferable[] = []) => postMessage(message, { transfer })

addEventListener('message', ({ data }: MessageEvent<StrategyRequest>) => {
  try {
    const solution = bestStrategy(data.shared, data.targets, data.options)
    const { visits, darts, points, index } = solution
    reply({ solution }, [visits.buffer, darts.buffer, points.buffer, index.buffer])
  } catch (error) {
    reply({ error: error instanceof Error ? error.message : String(error) })
  }
})
