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
      checked = -Infinity
    })
  })
}

/** Zastępuje przeładowanie z wtyczki, bo ono obejmuje też karty, w których nikt nie nacisnął „Odśwież”. */
const stayOnPage = () => {}

/** Nowa wersja czeka, aż gracz ją wybierze: przeładowanie w trakcie gry przerwałoby serię albo lega. */
export function UpdateNotice() {
  const {
    needRefresh: [waiting],
    updateServiceWorker,
  } = useRegisterSW({ onRegisteredSW: checkOnReturn, onNeedReload: stayOnPage })
  if (!waiting) return null

  const refresh = async () => {
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
    const registration = await navigator.serviceWorker.getRegistration()
    // Gdy nową wersję włączyła już inna karta, nic nie czeka i wystarczy przeładować stronę.
    if (registration?.waiting) void updateServiceWorker()
    else location.reload()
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
