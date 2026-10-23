import type { EditorProps } from '../types'
import { ReadOnlyEditor } from '../common/ReadOnlyEditor'

/** Punto de entrada del editor del módulo «slides». */
export default function Editor(props: EditorProps) {
  return <ReadOnlyEditor {...props} message="El editor de presentaciones se está terminando." />
}
