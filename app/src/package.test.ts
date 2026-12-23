import { expect, it } from 'vitest'
import { scripts } from '../package.json'

it('podgląd na telefonie najpierw buduje stronę, żeby nie mierzyć starego kodu', () => {
  expect(scripts['preview:phone']).toMatch(/^vite build && vite preview /)
})
