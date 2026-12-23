// Na czym działa aplikacja. Od tego zależy zapis pliku i podpowiedź o ekranie głównym.

/** iPhone albo iPad. iPad przedstawia się jak Mac, ale ma ekran dotykowy. */
export const isApple = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

export const isAndroid = () => /Android/.test(navigator.userAgent)

/** Otwarta z ekranu głównego, a nie w karcie przeglądarki. */
export const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
