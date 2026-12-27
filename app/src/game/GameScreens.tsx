import { useEffect, useState } from 'react'
import { LegScreen } from './LegScreen'
import { RivalScreen } from './RivalScreen'
import { createSession } from './session'
import { forgetLegs, reloadLegs, useLegs } from './useLegs'

/** Wspólny rodzic wyboru rywala i lega: jedna gra i jeden Worker od wejścia do wyjścia. leg to id lega z adresu. */
export function GameScreens({ leg }: { leg: string | null }) {
  const [session] = useState(() => createSession())
  const legs = useLegs()
  useEffect(() => void reloadLegs(), [leg])
  useEffect(
    () => () => {
      session.close()
      forgetLegs()
    },
    [session],
  )
  if (leg === null) return <RivalScreen session={session} legs={legs} />
  return <LegScreen key={leg} id={leg} legs={legs} />
}
