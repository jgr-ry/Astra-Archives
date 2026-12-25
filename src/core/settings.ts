import type { Settings, ThemePreference } from '@shared/types'

export const ACCENT_PRESETS = ['#5b5bd6', '#0a84ff', '#30a46c', '#e5484d', '#f76b15', '#d6409f', '#12a594', '#8e8e93']

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  accent: '#5b5bd6',
  autosaveSeconds: 30,
  versionsToKeep: 10,
  checkUpdates: true,
  autoUpdate: true
}

const THEMES: ThemePreference[] = ['system', 'light', 'dark']

/** Acepta solo valores válidos; cualquier campo dañado vuelve a su valor por defecto. */
export function sanitizeSettings(raw: unknown): Settings {
  const s = { ...DEFAULT_SETTINGS }
  if (!raw || typeof raw !== 'object') return s
  const r = raw as Partial<Settings>
  if (THEMES.includes(r.theme as ThemePreference)) s.theme = r.theme as ThemePreference
  if (typeof r.accent === 'string' && /^#[0-9a-f]{6}$/i.test(r.accent)) s.accent = r.accent.toLowerCase()
  if (typeof r.autosaveSeconds === 'number' && Number.isFinite(r.autosaveSeconds)) {
    s.autosaveSeconds = r.autosaveSeconds <= 0 ? 0 : Math.min(600, Math.max(5, Math.round(r.autosaveSeconds)))
  }
  if (typeof r.versionsToKeep === 'number' && Number.isFinite(r.versionsToKeep)) {
    s.versionsToKeep = Math.min(100, Math.max(1, Math.round(r.versionsToKeep)))
  }
  // Hasta la 0.1.2 `checkUpdates` venía desactivado y no había `autoUpdate`: aquel «no» era el valor de
  // fábrica, no una elección, así que esos ajustes toman los valores de ahora.
  if (typeof r.autoUpdate === 'boolean') {
    s.autoUpdate = r.autoUpdate
    if (typeof r.checkUpdates === 'boolean') s.checkUpdates = r.checkUpdates
  }
  return s
}

export function mergeSettings(current: Settings, patch: Partial<Settings>): Settings {
  return sanitizeSettings({ ...current, ...patch })
}
