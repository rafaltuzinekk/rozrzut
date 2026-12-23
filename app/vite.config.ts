import basicSsl from '@vitejs/plugin-basic-ssl'
import { defineConfig } from 'vitest/config'

// Tryb phone to podgląd na telefonie w sieci lokalnej, z certyfikatem podpisanym przez siebie. Safari
// od wersji 27 nie kompiluje JavaScriptu (JIT) na stronach http://, a wtedy pomiar czasu nic nie mówi.
export default defineConfig(({ mode }) => ({
  plugins: mode === 'phone' ? [basicSsl()] : [],
  build: { rollupOptions: { input: 'measure.html' } },
  // Testy strategii liczą po kilka sekund, a na obciążonym komputerze dłużej niż domyślne 5 s.
  test: { include: ['src/**/*.test.ts'], testTimeout: 30_000 },
}))
