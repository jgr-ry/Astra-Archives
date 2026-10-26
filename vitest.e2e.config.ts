import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

/** Pruebas de extremo a extremo: arrancan la aplicación Electron compilada (npm run build). */
export default defineConfig({
  resolve: {
    alias: { '@core': resolve(__dirname, 'src/core'), '@shared': resolve(__dirname, 'src/shared') }
  },
  test: {
    environment: 'node',
    include: ['tests/e2e/**/*.e2e.test.ts'],
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: false
  }
})
