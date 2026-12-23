import basicSsl from '@vitejs/plugin-basic-ssl'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => {
  // Tryb phone to podgląd na telefonie w sieci lokalnej, z certyfikatem podpisanym przez siebie. Safari
  // od wersji 27 nie kompiluje JavaScriptu (JIT) na stronach http://, a wtedy pomiar czasu nic nie mówi.
  // Tylko w nim jest strona pomiarowa measure.html.
  const phone = mode === 'phone'
  return {
    // Adres na GitHub Pages: https://rafaltuzinekk.github.io/rozrzut/
    base: '/rozrzut/',
    plugins: [react(), phone && basicSsl()],
    build: { rollupOptions: { input: phone ? ['index.html', 'measure.html'] : 'index.html' } },
    // Testy strategii liczą po kilka sekund, a na obciążonym komputerze dłużej niż domyślne 5 s.
    test: { include: ['src/**/*.test.ts'], testTimeout: 30_000 },
  }
})
