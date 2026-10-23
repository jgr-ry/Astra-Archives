import { DATETIME } from './datetime'
import type { FnTable } from './helpers'
import { INFO } from './info'
import { LOGIC } from './logic'
import { LOOKUP } from './lookup'
import { MATH } from './math'
import { STATS } from './stats'
import { TEXT } from './text'

export type { FnImpl, FnTable } from './helpers'

/** Todas las funciones implementadas, por nombre canónico en inglés. */
export const FUNCTIONS: FnTable = { ...MATH, ...STATS, ...LOGIC, ...LOOKUP, ...TEXT, ...DATETIME, ...INFO }

/** Funciones volátiles: se recalculan siempre. */
export const VOLATILE = new Set(Object.entries(FUNCTIONS).filter(([, f]) => f.volatile).map(([k]) => k))
