/**
 * Fechas como números de serie del sistema 1900 de Excel, incluido su error histórico:
 * el 29/02/1900 (serie 60) existe aunque 1900 no fue bisiesto. La serie 1 es el 01/01/1900.
 */

/** Días desde 1970-01-01 en el calendario gregoriano proléptico (algoritmo de H. Hinnant). */
export function daysFromCivil(y: number, m: number, d: number): number {
  y -= m <= 2 ? 1 : 0
  const era = Math.floor(y / 400)
  const yoe = y - era * 400
  const mp = (m + 9) % 12
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

export function civilFromDays(z: number): { y: number; m: number; d: number } {
  z += 719468
  const era = Math.floor(z / 146097)
  const doe = z - era * 146097
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365)
  const y = yoe + era * 400
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
  const mp = Math.floor((5 * doy + 2) / 153)
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1
  const m = mp < 10 ? mp + 3 : mp - 9
  return { y: m <= 2 ? y + 1 : y, m, d }
}

const EPOCH = daysFromCivil(1899, 12, 30)
const EPOCH_EARLY = daysFromCivil(1899, 12, 31)

/**
 * Como FECHA(año; mes; día) de Excel: los meses y días fuera de rango se desbordan
 * (mes 13 = enero del año siguiente, día 0 = último del mes anterior).
 * Devuelve null si el resultado no es representable (antes de 1900 o después de 9999).
 */
export function dateToSerial(year: number, month: number, day: number): number | null {
  year = Math.trunc(year)
  month = Math.trunc(month)
  day = Math.trunc(day)
  if (year < 0 || year >= 10000) return null
  if (year < 1900) year += 1900
  // Normaliza el mes.
  const m0 = month - 1
  year += Math.floor(m0 / 12)
  month = (((m0 % 12) + 12) % 12) + 1
  if (year < 1900 || year >= 10000) return null
  let serial: number
  if (year === 1900 && month <= 2) serial = month === 1 ? day : 31 + day
  // Desde marzo de 1900 el conteo es lineal a partir de la fecha base, también al desbordar
  // hacia atrás (FECHA(1900;3;0) = 29/02/1900 = 60, igual que Excel).
  else serial = daysFromCivil(year, month, day) - EPOCH
  if (serial < 0) return null
  const end = daysFromCivil(9999, 12, 31) - EPOCH
  if (serial > end) return null
  return serial
}

/** Parte de fecha de un número de serie. La serie 0 es el «00/01/1900» de Excel. */
export function serialToDate(serial: number): { y: number; m: number; d: number } {
  const n = Math.floor(serial)
  if (n === 60) return { y: 1900, m: 2, d: 29 }
  if (n === 0) return { y: 1900, m: 1, d: 0 }
  if (n < 60) return civilFromDays(EPOCH_EARLY + n)
  return civilFromDays(EPOCH + n)
}

export interface DateParts {
  y: number
  m: number
  d: number
  h: number
  mi: number
  s: number
  /** Milisegundos (para formatos con fracciones de segundo). */
  ms: number
  /** Día de la semana, 0 = domingo. */
  dow: number
}

export function serialToParts(serial: number): DateParts {
  // Redondea al milisegundo para que 0,99999999 no muestre 23:59:59 por error de coma flotante.
  const totalMs = Math.round(serial * 86400000)
  let days = Math.floor(totalMs / 86400000)
  let msOfDay = totalMs - days * 86400000
  if (msOfDay < 0) {
    msOfDay += 86400000
    days -= 1
  }
  const { y, m, d } = serialToDate(days)
  const h = Math.floor(msOfDay / 3600000)
  const mi = Math.floor((msOfDay % 3600000) / 60000)
  const s = Math.floor((msOfDay % 60000) / 1000)
  const ms = msOfDay % 1000
  return { y, m, d, h, mi, s, ms, dow: weekday(days) - 1 }
}

/** DIASEM tipo 1 (1 = domingo … 7 = sábado), con el error de 1900 de Excel. */
export function weekday(serial: number): number {
  const n = Math.floor(serial)
  return ((((n - 1) % 7) + 7) % 7) + 1
}

export function timeToSerial(h: number, m: number, s: number): number {
  return (h * 3600 + m * 60 + s) / 86400
}

export function isLeapYear(y: number) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
}

export function daysInMonth(y: number, m: number) {
  if (y === 1900 && m === 2) return 29
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!
}

/** Número de serie de una fecha local de JavaScript (hora incluida). */
export function jsDateToSerial(date: Date): number {
  const s = dateToSerial(date.getFullYear(), date.getMonth() + 1, date.getDate()) ?? 0
  return s + timeToSerial(date.getHours(), date.getMinutes(), date.getSeconds() + date.getMilliseconds() / 1000)
}

/**
 * Fecha UTC de JavaScript (como las da ExcelJS) a número de serie. ExcelJS convierte el número
 * del archivo con una fórmula lineal (25569 = 01/01/1970) y aquí se deshace exactamente: así una
 * hora sola (0,5 = 12:00, que ExcelJS da como 30/12/1899) o una duración de «[h]:mm» vuelven a
 * su número, y no a una fecha del año 3799. Con el sistema 1904 da la serie del sistema 1900.
 */
export function utcDateToSerial(date: Date): number {
  return 25569 + date.getTime() / 86400000
}

/** Número de serie a fecha UTC de JavaScript (para ExcelJS): inversa de `utcDateToSerial`. */
export function serialToUtcDate(serial: number): Date {
  return new Date(Math.round((serial - 25569) * 86400000))
}

export const MONTHS_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre'
]
export const MONTHS_ES_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic']
export const DAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
export const DAYS_ES_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
