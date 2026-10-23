import type { AstraErrorCode, AstraErrorPayload, Result } from '@shared/types'

/** Error con código estable. Es lo único que la capa de archivos lanza a propósito. */
export class AstraError extends Error {
  readonly code: AstraErrorCode
  readonly detail?: string

  constructor(code: AstraErrorCode, message: string, detail?: string) {
    super(message)
    this.name = 'AstraError'
    this.code = code
    this.detail = detail
  }

  toPayload(): AstraErrorPayload {
    return { code: this.code, message: this.message, detail: this.detail }
  }
}

const FS_CODES: Record<string, { code: AstraErrorCode; message: string }> = {
  ENOENT: { code: 'not-found', message: 'El archivo o la carpeta ya no existe.' },
  EACCES: { code: 'access-denied', message: 'Windows no permite acceder a este archivo.' },
  EPERM: {
    code: 'locked',
    message: 'El archivo está bloqueado. Puede que esté abierto en otra aplicación o que sea de solo lectura.'
  },
  EBUSY: { code: 'locked', message: 'El archivo está en uso por otra aplicación.' },
  EEXIST: { code: 'exists', message: 'Ya existe un archivo con ese nombre.' },
  EISDIR: { code: 'unsupported', message: 'La ruta indicada es una carpeta, no un archivo.' },
  ENOSPC: { code: 'unknown', message: 'No queda espacio en el disco.' },
  EROFS: { code: 'access-denied', message: 'La unidad es de solo lectura.' }
}

/** Convierte cualquier error en un AstraError con un mensaje comprensible. */
export function toAstraError(err: unknown): AstraError {
  if (err instanceof AstraError) return err
  const e = err as NodeJS.ErrnoException | undefined
  const known = e?.code ? FS_CODES[e.code] : undefined
  if (known) return new AstraError(known.code, known.message, e?.message)
  const message = e instanceof Error ? e.message : String(err)
  return new AstraError('unknown', 'Ha ocurrido un error inesperado.', message)
}

/** Ejecuta una operación y devuelve un Result en lugar de lanzar. */
export async function attempt<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (err) {
    return { ok: false, error: toAstraError(err).toPayload() }
  }
}
