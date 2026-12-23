import { useRegisterSW } from 'virtual:pwa-register/react'

const HOUR_MS = 60 * 60 * 1000

/** Aplikacja z ekranu telefonu bywa otwarta całymi dniami, więc nowej wersji szukamy po powrocie do niej. */
function checkOnReturn(_url: string, registration?: ServiceWorkerRegistration): void {
  if (!registration) return
  let checked = Date.now()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - checked < HOUR_MS) return
    checked = Date.now()
    registration.update().catch(() => {
      // Bez internetu spróbujemy przy następnym powrocie.
    })
  })
}

/** Nowa wersja czeka, aż gracz ją wybierze: przeładowanie w trakcie gry przerwałoby serię albo lega. */
export function UpdateNotice() {
  const {
    needRefresh: [waiting],
    updateServiceWorker,
  } = useRegisterSW({ onRegisteredSW: checkOnReturn })
  if (!waiting) return null

  const refresh = () => {
    // Wtyczka przeładowuje stronę sama, ale nie wtedy, gdy to pierwsze otwarcie aplikacji.
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
    void updateServiceWorker()
  }
  return (
    <div className="notice" role="status">
      Jest nowa wersja
      <button type="button" onClick={refresh}>
        Odśwież
      </button>
    </div>
  )
}
