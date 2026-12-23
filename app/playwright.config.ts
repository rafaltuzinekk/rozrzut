import { defineConfig, devices } from '@playwright/test'

// Inne porty niż podgląd (4173), żeby testy nie trafiły w starą wersję strony.
export const APP_PORT = 4174
export const BOARD_PORT = 4175

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  reporter: 'line',
  use: { baseURL: `http://localhost:${APP_PORT}/rozrzut/`, locale: 'pl-PL' },
  projects: [
    // Chromium sprawdza wszystko, WebKit to silnik Safari. Pracę bez internetu testuje tylko Chromium.
    { name: 'chromium', use: { ...devices['Desktop Chrome'], hasTouch: true } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], hasTouch: true }, testIgnore: 'offline.spec.ts' },
  ],
  // --bypass-lock, bo inaczej Vite nie uruchomi serwera, gdy obok jest otwarty podgląd aplikacji.
  webServer: [
    {
      command: `npm run build && npm run preview -- --port ${APP_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${APP_PORT}/rozrzut/`,
    },
    {
      // Strona tests/board.html pokazuje samą tarczę. Nie ma jej w zbudowanej aplikacji.
      command: `npm run dev -- --port ${BOARD_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${BOARD_PORT}/rozrzut/tests/board.html`,
    },
  ],
})
