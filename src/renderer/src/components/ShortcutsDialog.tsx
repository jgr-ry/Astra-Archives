import { useStore } from '../state/store'
import { Modal } from './Dialogs'

const GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: 'General',
    items: [
      ['Ctrl K', 'Buscar archivos y acciones'],
      ['Ctrl O', 'Abrir archivo'],
      ['Ctrl ,', 'Ajustes'],
      ['F1', 'Atajos de teclado'],
      ['Ctrl Tab / Ctrl Mayús Tab', 'Pestaña siguiente / anterior'],
      ['Ctrl W', 'Cerrar pestaña']
    ]
  },
  {
    title: 'Archivo',
    items: [
      ['Ctrl S', 'Guardar'],
      ['Ctrl Mayús S', 'Guardar como'],
      ['Ctrl P', 'Imprimir']
    ]
  },
  {
    title: 'Edición (en todos los editores)',
    items: [
      ['Ctrl Z / Ctrl Y', 'Deshacer / rehacer'],
      ['Ctrl C / Ctrl X / Ctrl V', 'Copiar / cortar / pegar'],
      ['Ctrl F', 'Buscar'],
      ['Ctrl H', 'Buscar y reemplazar'],
      ['Ctrl + / Ctrl −', 'Acercar / alejar']
    ]
  }
]

export function ShortcutsDialog() {
  const { actions } = useStore()
  return (
    <Modal onClose={() => actions.setDialog(null)} label="Atajos de teclado">
      <div className="settings">
        <h2>Atajos de teclado</h2>
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h2 className="settings-group">{g.title}</h2>
            <dl className="shortcuts">
              {g.items.map(([keys, what]) => (
                <div key={keys}>
                  <dt>
                    {keys.split(' / ').map((k, i) => (
                      <span key={k}>
                        {i > 0 && ' / '}
                        <kbd>{k}</kbd>
                      </span>
                    ))}
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <div className="dialog-actions">
          <button className="btn btn-primary" onClick={() => actions.setDialog(null)}>
            Listo
          </button>
        </div>
      </div>
    </Modal>
  )
}
