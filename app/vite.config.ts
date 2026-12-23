import { defineConfig } from 'vitest/config'

export default defineConfig({
  build: { rollupOptions: { input: 'measure.html' } },
  test: { include: ['src/**/*.test.ts'] },
})
