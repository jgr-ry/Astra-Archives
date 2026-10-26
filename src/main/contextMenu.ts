import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'

/**
 * Menú contextual nativo para zonas de texto editables: sugerencias del corrector
 * ortográfico de Windows, añadir al diccionario, y cortar/copiar/pegar.
 * Las zonas con menú propio (listas de archivos, lienzos) cancelan el evento en la interfaz.
 */
export function attachContextMenu(win: BrowserWindow) {
  const wc = win.webContents
  // En Windows y macOS se usa el corrector del sistema. En otros sistemas Chromium descargaría los
  // diccionarios de Internet: se impide (la aplicación no se conecta a nada sin permiso).
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    wc.session.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/')
  }
  wc.session.setSpellCheckerLanguages(
    wc.session.availableSpellCheckerLanguages.filter((l) => ['es-ES', 'es', 'en-US', 'ca'].includes(l)).slice(0, 3)
  )

  wc.on('context-menu', (_e, params) => {
    const items: MenuItemConstructorOptions[] = []
    if (params.misspelledWord) {
      for (const s of params.dictionarySuggestions.slice(0, 6)) {
        items.push({ label: s, click: () => wc.replaceMisspelling(s) })
      }
      if (!params.dictionarySuggestions.length) items.push({ label: 'Sin sugerencias', enabled: false })
      items.push(
        {
          label: 'Añadir al diccionario',
          click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord)
        },
        { type: 'separator' }
      )
    }
    if (params.isEditable) {
      items.push(
        { label: 'Deshacer', role: 'undo', enabled: params.editFlags.canUndo },
        { label: 'Rehacer', role: 'redo', enabled: params.editFlags.canRedo },
        { type: 'separator' },
        { label: 'Cortar', role: 'cut', enabled: params.editFlags.canCut },
        { label: 'Copiar', role: 'copy', enabled: params.editFlags.canCopy },
        { label: 'Pegar', role: 'paste', enabled: params.editFlags.canPaste },
        { label: 'Seleccionar todo', role: 'selectAll' }
      )
    } else if (params.selectionText.trim()) {
      items.push({ label: 'Copiar', role: 'copy' })
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win })
  })
}
