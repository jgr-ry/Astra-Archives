// Copia a la carpeta pública de la interfaz los recursos que se cargan en tiempo de ejecución:
//  - pdf.js: CMaps, fuentes estándar, decodificadores WASM y perfiles ICC
//  - tesseract.js (OCR local): worker, núcleo WASM y datos de idioma español e inglés
// Se ejecuta tras `npm install`; el resultado no se versiona. Todo funciona sin Internet.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const nm = join(root, 'node_modules')
const pub = join(root, 'src', 'renderer', 'public')

function fresh(dir) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
}

function need(p) {
  if (!existsSync(p)) {
    console.error(`Falta ${p}; ejecuta npm install`)
    process.exit(1)
  }
  return p
}

// pdf.js
const pdfjs = need(join(nm, 'pdfjs-dist'))
fresh(join(pub, 'pdfjs'))
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  if (existsSync(join(pdfjs, dir))) cpSync(join(pdfjs, dir), join(pub, 'pdfjs', dir), { recursive: true })
}

// tesseract.js
const ocr = join(pub, 'ocr')
fresh(ocr)
cpSync(need(join(nm, 'tesseract.js', 'dist', 'worker.min.js')), join(ocr, 'worker.min.js'))
mkdirSync(join(ocr, 'core'), { recursive: true })
const core = need(join(nm, 'tesseract.js-core'))
for (const f of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) {
  for (const ext of ['.wasm.js', '.wasm', '.js']) {
    if (existsSync(join(core, f + ext))) cpSync(join(core, f + ext), join(ocr, 'core', f + ext))
  }
}
mkdirSync(join(ocr, 'lang'), { recursive: true })
for (const lang of ['spa', 'eng']) {
  cpSync(
    need(join(nm, '@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`)),
    join(ocr, 'lang', `${lang}.traineddata.gz`)
  )
}

console.log('Recursos de pdf.js y OCR copiados a', pub)
