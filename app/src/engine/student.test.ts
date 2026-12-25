import { describe, expect, it } from 'vitest'
import { T_975 } from '../profileCases'
import { studentQuantile } from './student'

describe('kwantyl t Studenta', () => {
  it.each(T_975)('dla %i stopni swobody zgadza się ze SciPy', (dof, expected) => {
    expect(Math.abs(studentQuantile(dof) / expected - 1)).toBeLessThan(1e-9)
  })

  it('odrzuca stopnie swobody, które nie są dodatnią liczbą całkowitą', () => {
    for (const dof of [0, -1, 1.5, NaN]) expect(() => studentQuantile(dof)).toThrow('stopnie swobody')
  })
})
