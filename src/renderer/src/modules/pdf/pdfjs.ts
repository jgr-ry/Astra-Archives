import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/** Recursos copiados por scripts/copy-pdfjs-assets.mjs a la carpeta pública. */
const asset = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href

export function loadPdf(data: Uint8Array, password?: string) {
  return pdfjs.getDocument({
    data,
    password,
    cMapUrl: asset('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'),
    iccUrl: asset('iccs'),
    // Seguridad: no se renderizan formularios XFA. El JavaScript del PDF nunca se ejecuta
    // (no se carga el sandbox de scripts) y la CSP bloquea eval en toda la interfaz.
    enableXfa: false
  })
}

export { pdfjs }
export type { PDFDocumentProxy, PDFPageProxy, PageViewport } from 'pdfjs-dist'

/** Límite de píxeles por lienzo (como pdf.js) para no agotar la memoria con zoom alto. */
export const MAX_CANVAS_PIXELS = 2 ** 24
