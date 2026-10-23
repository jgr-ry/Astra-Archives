import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { StoreProvider } from './state/store'
import { App } from './App'
import './styles/app.css'

// Los errores no controlados de la interfaz se anotan en el registro local de diagnóstico.
window.addEventListener('error', (e) => window.astra?.app.logError(e.message, e.error?.stack))
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason as { message?: string; stack?: string } | undefined
  window.astra?.app.logError(`Promesa rechazada: ${r?.message ?? String(e.reason)}`, r?.stack)
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </StrictMode>
)
