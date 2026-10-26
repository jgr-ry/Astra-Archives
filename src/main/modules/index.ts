import type { MainContext } from '../ipc'
import * as documents from './documents'
import * as pdf from './pdf'
import * as sheets from './sheets'
import * as slides from './slides'

export function registerModules(ctx: MainContext) {
  documents.register(ctx)
  sheets.register(ctx)
  slides.register(ctx)
  pdf.register(ctx)
}
