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
      ['Ctrl W', 'Cerrar pestaña'],
      ['Ctrl Mayús T', 'Reabrir la última pestaña cerrada']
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
      ['Ctrl + rueda del ratón', 'Acercar o alejar']
    ]
  },
  {
    title: 'Documentos',
    items: [
      ['Ctrl B / Ctrl I / Ctrl U', 'Negrita / cursiva / subrayado'],
      ['Ctrl Intro', 'Salto de página'],
      ['Tab', 'Tabulación (en listas: aumentar nivel)'],
      ['Ctrl + clic', 'Abrir un enlace'],
      ['Doble clic en el encabezado o el pie', 'Editarlos']
    ]
  },
  {
    title: 'Hojas de cálculo',
    items: [
      ['F2', 'Editar la celda'],
      ['Intro / Mayús Intro', 'Confirmar y bajar / subir'],
      ['Tab / Mayús Tab', 'Confirmar y pasar a la derecha / izquierda'],
      ['Ctrl Intro', 'Escribir lo mismo en toda la selección'],
      ['Alt Intro', 'Salto de línea dentro de la celda'],
      ['Ctrl flechas', 'Ir al borde de los datos'],
      ['Mayús flechas', 'Ampliar la selección'],
      ['Ctrl Inicio / Ctrl Fin', 'Primera / última celda con datos'],
      ['Ctrl Av Pág / Ctrl Re Pág', 'Hoja siguiente / anterior'],
      ['Ctrl A', 'Seleccionar la región de datos (dos veces: toda la hoja)'],
      ['Ctrl espacio / Mayús espacio', 'Seleccionar columnas / filas'],
      ['Ctrl + / Ctrl −', 'Insertar / eliminar filas, columnas o celdas'],
      ['Ctrl D / Ctrl R', 'Rellenar hacia abajo / a la derecha'],
      ['Ctrl Mayús , / Ctrl Mayús .', 'Fecha / hora actual (en teclado inglés: Ctrl ; / Ctrl Mayús ;)'],
      ['Alt =', 'Autosuma'],
      ['F4', 'Alternar referencias absolutas ($) al escribir una fórmula'],
      ['Ctrl 1', 'Formato de celdas'],
      ['Ctrl T', 'Dar formato como tabla'],
      ['Ctrl Mayús L', 'Activar o quitar el filtro'],
      ['F9', 'Recalcular (HOY, AHORA, ALEATORIO…)'],
      ['Mayús F11', 'Nueva hoja'],
      ['Supr', 'Borrar el contenido']
    ]
  },
  {
    title: 'Presentaciones',
    items: [
      ['F5 / Mayús F5', 'Presentar desde el principio / desde la diapositiva actual'],
      ['Alt F5', 'Vista del moderador'],
      ['Rueda del ratón, flechas, espacio', 'Avanzar o retroceder durante la presentación'],
      ['Ctrl M', 'Nueva diapositiva'],
      ['Ctrl D', 'Duplicar los elementos (o la diapositiva)'],
      ['Ctrl G / Ctrl Mayús G', 'Agrupar / desagrupar'],
      ['Ctrl Mayús > / <', 'Aumentar / reducir la letra'],
      ['Flechas', 'Mover 1 pt (con Mayús, 10 pt); sin selección, cambiar de diapositiva'],
      ['Intro o F2', 'Editar el texto del elemento elegido'],
      ['Supr', 'Eliminar los elementos (o la diapositiva desde las miniaturas)']
    ]
  },
  {
    title: 'PDF',
    items: [
      ['Ctrl + / Ctrl − / Ctrl 0', 'Acercar / alejar / ajustar al ancho'],
      ['Esc', 'Volver a la herramienta de selección'],
      ['Supr', 'Eliminar la anotación elegida'],
      ['Doble clic en el organizador', 'Ir a la página']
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
