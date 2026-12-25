import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: { '@core': resolve(__dirname, 'src/core'), '@shared': resolve(__dirname, 'src/shared') }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/e2e/**', 'node_modules/**'],
    // Los equipos de GitHub van mucho más lentos que un PC normal.
    testTimeout: process.env.CI ? 60000 : 20000
  }
})
