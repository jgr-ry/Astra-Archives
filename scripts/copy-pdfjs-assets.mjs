// Copia los recursos que pdf.js carga en tiempo de ejecución (CMaps, fuentes estándar,
// decodificadores WASM y perfiles ICC) a la carpeta pública de la interfaz.
// Se ejecuta tras `npm install`; el resultado no se versiona.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'node_modules', 'pdfjs-dist')
const dest = join(root, 'src', 'renderer', 'public', 'pdfjs')

if (!existsSync(src)) {
  console.error('pdfjs-dist no está instalado; ejecuta npm install')
  process.exit(1)
}
rmSync(dest, { recursive: true, force: true })
mkdirSync(dest, { recursive: true })
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  if (existsSync(join(src, dir))) cpSync(join(src, dir), join(dest, dir), { recursive: true })
}
console.log('Recursos de pdf.js copiados a', dest)
