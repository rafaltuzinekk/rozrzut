/**
 * Prosi, żeby ekran telefonu nie gasł. Zwrócona funkcja to kończy.
 *
 * Przeglądarka sama zwalnia blokadę, gdy aplikacja idzie w tło, więc po powrocie prosimy jeszcze raz.
 * Bez zgody albo bez tej funkcji w przeglądarce ekran gaśnie jak zwykle.
 */
export function keepScreenOn(): () => void {
  let wanted = true
  let lock: WakeLockSentinel | null = null
  const ask = async () => {
    if (document.visibilityState !== 'visible') return
    try {
      const given = await navigator.wakeLock.request('screen')
      if (wanted) lock = given
      else await given.release()
    } catch {
      // Odmowa, np. przy słabej baterii, albo przeglądarka tego nie umie.
    }
  }
  document.addEventListener('visibilitychange', ask)
  void ask()
  return () => {
    wanted = false
    document.removeEventListener('visibilitychange', ask)
    void lock?.release()
  }
}
