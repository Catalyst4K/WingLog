/**
 * Resolves AppLanguage's 'system' value to an actual language i18next can load — pure
 * logic, testable without a live Electron/OS locale (docs/plans/v1-2.md Part 3). Lives in
 * src/shared rather than src/renderer since both the renderer's own i18next instance
 * (i18n.ts) and the main process's (src/main/i18n.ts, main-process strings) need it — main
 * already reads the persisted AppLanguage setting directly (settings-repo.ts's
 * getAppLanguage) and calls app.getLocale() itself, with no IPC round-trip either way.
 */

import type { AppLanguage } from '@shared/ipc'

/** Every language this app actually has a catalogue for, English included — the set
 *  i18next is initialized with (i18n.ts) and the set SUPPORTED_APP_LANGUAGES's own values
 *  (minus 'system') are checked against below. Growing this means adding a real catalogue
 *  under locales/<code>/, not just adding a code here. */
export const SUPPORTED_LANGUAGES = [
  'en',
  'de',
  'es',
  'fr',
  'it',
  'ru',
  'nl-NL',
  'nl-BE',
  'pt-BR',
  'uk',
  'ja',
  'ko',
  'zh-HK',
  'zh-CN',
  'zh-TW'
] as const
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]

/**
 * `setting` is what's persisted (AppLanguage, including 'system'); `systemLocale` is
 * whatever Electron's `app.getLocale()` reports (e.g. "en-US", "de-DE", "fr"). An explicit
 * override always wins. Most locales match by language. Dutch, Portuguese and Chinese
 * also use the region. Macau retains the Taiwan catalogue and bare Chinese uses Simplified.
 *
 * @param setting The persisted language setting.
 * @param systemLocale The OS locale Electron reports.
 * @returns The language to load.
 */
export function resolveAppLanguage(setting: AppLanguage, systemLocale: string): SupportedLanguage {
  if (setting !== 'system') return setting
  const lowered = systemLocale.toLowerCase()
  // String.split always returns at least one element, even for '' — never undefined.
  const primarySubtag = lowered.split('-')[0]
  // Bare Dutch defaults to the Netherlands. Keep Portugal and other Portuguese regions on their previous fallback.
  if (primarySubtag === 'nl') return /^nl-(?:[a-z]{4}-)?be(?:-|$)/.test(lowered) ? 'nl-BE' : 'nl-NL'
  if (lowered === 'pt' || /^pt-(?:[a-z]{4}-)?br(?:-|$)/.test(lowered)) return 'pt-BR'
  if (primarySubtag === 'zh') {
    if (/^zh-(?:[a-z]{4}-)?hk(?:-|$)/.test(lowered)) return 'zh-HK'
    return /-(tw|mo|hant)\b/.test(lowered) ? 'zh-TW' : 'zh-CN'
  }
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(primarySubtag)
    ? (primarySubtag as SupportedLanguage)
    : 'en'
}

/** SettingsView's own language picker options — each language's own native name, not its
 *  English one (a Russian speaker shouldn't have to read "Russian" to find "Русский"). */
export const APP_LANGUAGE_OPTIONS: readonly { value: AppLanguage; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'en', label: 'English' },
  { value: 'de', label: 'Deutsch' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'it', label: 'Italiano' },
  { value: 'ru', label: 'Русский' },
  { value: 'nl-NL', label: 'Nederlands (Nederland)' },
  { value: 'nl-BE', label: 'Nederlands (België)' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'uk', label: 'Українська' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'zh-HK', label: '繁體中文（香港）' },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文（台灣）' }
]
