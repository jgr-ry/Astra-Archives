import type { EditorProps } from '../types'
import { ReadOnlyEditor } from '../common/ReadOnlyEditor'

/** Punto de entrada del editor del módulo «sheets». */
export default function Editor(props: EditorProps) {
  return <ReadOnlyEditor {...props} message="El editor de hojas de cálculo se está terminando." />
}
