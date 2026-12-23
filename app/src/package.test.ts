import { expect, it } from 'vitest'
import { scripts } from '../package.json'

it('podgląd na telefonie najpierw buduje stronę, żeby nie mierzyć starego kodu', () => {
  // Strona pomiarowa jest tylko w trybie phone, więc budowanie i podgląd muszą go mieć oba.
  expect(scripts['preview:phone']).toMatch(/^vite build --mode phone && vite preview --mode phone /)
})
