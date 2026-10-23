import type { AstraApi } from '../shared/api'

declare global {
  interface Window {
    astra: AstraApi
  }
}

export {}
