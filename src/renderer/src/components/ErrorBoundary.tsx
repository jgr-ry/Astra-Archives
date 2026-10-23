import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  /** Qué ha fallado, en palabras del usuario («el editor de documentos»). */
  what: string
  onRetry?: () => void
}

/**
 * Si un editor falla, el fallo se queda en su pestaña: el resto de la aplicación sigue funcionando,
 * el error se anota en el registro y se ofrece volver a intentarlo. Las copias de recuperación
 * siguen disponibles.
 */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  override state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    window.astra?.app.logError(`Fallo en ${this.props.what}: ${error.message}`, `${error.stack ?? ''}\n${info.componentStack ?? ''}`)
  }

  override render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="pdf-message">
        <div className="dialog" role="alert">
          <h2>Ha fallado {this.props.what}</h2>
          <p>
            El error se ha anotado en el registro de diagnóstico. Tus cambios sin guardar pueden estar en la última
            copia de recuperación.
          </p>
          <p style={{ marginTop: 8, fontSize: 12 }}>{this.state.error.message}</p>
          <div className="dialog-actions">
            <button className="btn" onClick={() => void window.astra.app.openLogs()}>
              Ver registros
            </button>
            {this.props.onRetry && (
              <button
                className="btn btn-primary"
                onClick={() => {
                  this.setState({ error: null })
                  this.props.onRetry?.()
                }}
              >
                Volver a abrir
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }
}
