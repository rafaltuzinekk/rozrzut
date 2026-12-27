import { useEffect, useState } from 'react'
import { LegScreen } from './LegScreen'
import { RivalScreen } from './RivalScreen'
import { createSession } from './session'
import { forgetLegs, reloadLegs, useLegs } from './useLegs'

/** Wspólny rodzic wyboru rywala i lega: jedna gra i jeden Worker od wejścia do wyjścia. leg to id lega z adresu. */
export function GameScreens({ leg }: { leg: string | null }) {
  const [session] = useState(() => createSession())
  const legs = useLegs()
  const onLeg = leg !== null
  useEffect(() => void reloadLegs(), [leg])
  useEffect(() => {
    let over = false
    // Bilans zmienia dopiero koniec lega albo jego cofnięcie.
    return session.game.subscribe(() => {
      const { status } = session.game.state()
      if (over === (status === 'finished')) return
      over = !over
      void reloadLegs()
    })
  }, [session])
  // Przy wyjściu rywal staje przed zamknięciem gry, bo efekty sprzątają po sobie w tej kolejności.
  useEffect(() => (onLeg ? session.turns.enter() : undefined), [session, onLeg])
  useEffect(
    () => () => {
      session.close()
      forgetLegs()
    },
    [session],
  )
  if (leg === null) return <RivalScreen session={session} legs={legs} />
  return <LegScreen key={leg} id={leg} session={session} legs={legs} />
}
