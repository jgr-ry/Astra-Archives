import type { PDFDocument } from '@cantoo/pdf-lib'
import { FULL_PERMISSIONS, type Permissions, type Security } from './types'

/**
 * Cifrado con contraseña (AES-256 por defecto en @cantoo/pdf-lib). Los permisos son los del
 * estándar PDF: los lectores respetuosos los aplican, pero no son una barrera fuerte por sí solos
 * si no hay contraseña para abrir.
 */

export function applySecurity(doc: PDFDocument, s: Security) {
  // Sin contraseña de propietario conocida (archivo con restricciones y sin contraseña para abrir)
  // se genera una aleatoria: las restricciones se mantienen.
  const owner = s.ownerPassword || s.userPassword || randomPassword()
  const p = s.permissions
  doc.encrypt({
    userPassword: s.userPassword,
    ownerPassword: owner,
    permissions: {
      printing: p.print ? 'highResolution' : false,
      copying: p.copy,
      modifying: p.modify,
      annotating: p.annotate,
      fillingForms: p.fillForms,
      contentAccessibility: true,
      documentAssembly: p.assemble
    }
  })
}

/** Permisos a partir del valor /P del diccionario de cifrado (bits 3, 4, 5, 6, 9 y 11). */
export function permissionsFromFlags(flags: number | null): Permissions {
  if (flags === null) return { ...FULL_PERMISSIONS }
  const bit = (b: number) => (flags & (1 << (b - 1))) !== 0
  return {
    print: bit(3),
    modify: bit(4),
    copy: bit(5),
    annotate: bit(6),
    fillForms: bit(9) || bit(6),
    assemble: bit(11) || bit(4)
  }
}

export function samePermissions(a: Permissions, b: Permissions): boolean {
  return (Object.keys(a) as (keyof Permissions)[]).every((k) => a[k] === b[k])
}

export function sameSecurity(a: Security | null, b: Security | null): boolean {
  if (!a || !b) return a === b
  return a.userPassword === b.userPassword && a.ownerPassword === b.ownerPassword && samePermissions(a.permissions, b.permissions)
}

function randomPassword(): string {
  const b = new Uint8Array(24)
  globalThis.crypto.getRandomValues(b)
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}
