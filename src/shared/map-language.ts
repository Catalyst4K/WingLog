/** The place-name languages shared by desktop Settings and the LAN display. */

export const MAP_LABEL_OPTIONS = [
  { value: 'en', label: 'English' },
  { value: 'local', label: 'Local' },
  { value: 'de', label: 'Deutsch' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'it', label: 'Italiano' },
  { value: 'ru', label: 'Русский' },
  { value: 'nl', label: 'Nederlands' },
  { value: 'pt', label: 'Português' },
  { value: 'uk', label: 'Українська' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'zh-Hans', label: '简体中文' },
  { value: 'zh-Hant', label: '繁體中文' }
] as const

export type MapLabelLanguage = (typeof MAP_LABEL_OPTIONS)[number]['value']
export type MapLanguage = MapLabelLanguage | 'app'

/**
 * Reads a map language stored or received at runtime.
 *
 * @param value The untrusted setting value.
 * @returns The supported choice, or undefined if this app does not recognise it.
 */
export function asMapLanguage(value: unknown): MapLanguage | undefined {
  if (value === 'app') return value
  return MAP_LABEL_OPTIONS.find((option) => option.value === value)?.value
}

/**
 * Resolves the map's App language choice to a place-name field.
 *
 * @param preference The saved map choice.
 * @param appLanguage The resolved app catalogue.
 * @returns The language to apply to tile labels.
 */
export function resolveMapLabelLanguage(preference: MapLanguage, appLanguage?: string): MapLabelLanguage {
  if (preference !== 'app') return preference
  if (appLanguage === 'zh-CN') return 'zh-Hans'
  if (appLanguage === 'zh-HK' || appLanguage === 'zh-TW') return 'zh-Hant'
  const primary = appLanguage?.split('-')[0]
  return MAP_LABEL_OPTIONS.find((option) => option.value === primary)?.value ?? 'local'
}
