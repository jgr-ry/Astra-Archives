import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import type { DocKind } from '@shared/types'
import type { EditorProps } from './types'

/**
 * Un editor por familia de documento. Se cargan bajo demanda: arrancar la aplicación
 * no descarga el código de los cuatro editores.
 */
export const EDITORS: Record<DocKind, LazyExoticComponent<ComponentType<EditorProps>>> = {
  document: lazy(() => import('./documents/Editor')),
  spreadsheet: lazy(() => import('./sheets/Editor')),
  presentation: lazy(() => import('./slides/Editor')),
  pdf: lazy(() => import('./pdf/Editor'))
}
