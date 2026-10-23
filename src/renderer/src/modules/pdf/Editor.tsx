import { useEffect } from 'react'
import type { EditorProps } from '../types'
import { PdfViewer } from './PdfViewer'

/** Punto de entrada del módulo PDF. */
export default function Editor({ tab, bytes, register }: EditorProps) {
  useEffect(() => {
    register({ serialize: async () => bytes, exportPdf: async () => bytes })
    return () => register(null)
  }, [bytes, register])
  return <PdfViewer tab={tab} />
}
