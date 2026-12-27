import basicSsl from '@vitejs/plugin-basic-ssl'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => {
  // Tryb phone to podgląd na telefonie w sieci lokalnej, z certyfikatem podpisanym przez siebie. Safari
  // od wersji 27 nie kompiluje JavaScriptu (JIT) na stronach http://, a wtedy pomiar czasu nic nie mówi.
  // Tylko w nim jest strona pomiarowa measure.html.
  const phone = mode === 'phone'
  return {
    // Adres na GitHub Pages: https://rafaltuzinekk.github.io/rozrzut/
    base: '/rozrzut/',
    plugins: [
      react(),
      VitePWA({
        registerType: 'prompt',
        manifest: {
          name: 'Rozrzut',
          short_name: 'Rozrzut',
          description: 'Gdzie celować w darta przy twojej celności?',
          lang: 'pl',
          display: 'standalone',
          background_color: '#4a0f1c',
          theme_color: '#4a0f1c',
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,png,woff2}'],
          // Interfejs jest po polsku, więc cyrylicy i greki nie trzymamy w pamięci telefonu.
          globIgnores: ['**/*-cyrillic-*', '**/*-greek-*', 'measure.html', 'assets/measure*'],
          navigateFallbackDenylist: [/\/measure\.html$/],
          // Bez tego „Odśwież” nie działa w aplikacji otwartej pierwszy raz.
          clientsClaim: true,
        },
      }),
      phone && basicSsl(),
    ],
    build: { rollupOptions: { input: phone ? ['index.html', 'measure.html'] : 'index.html' } },
    // Testy strategii liczą po kilka sekund, a na obciążonym komputerze dłużej niż domyślne 5 s.
    // Najwyżej 4 pliki naraz, jak w silniku: przy większej liczbie procesów te testy przekraczają limit.
    test: { include: ['src/**/*.test.ts'], testTimeout: 30_000, maxWorkers: 4 },
  }
})
