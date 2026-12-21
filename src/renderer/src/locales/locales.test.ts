// Catalogue completeness check (docs/plans/v1-2.md Part 3: "each catalogue gets a
// completeness check") — every non-English locale must have exactly the same set of keys
// as the English source of truth. Catches a key added to one file and forgotten in the
// others before it ships as a silent missing-translation gap, rather than after.
import { describe, expect, it } from 'vitest'
import en from './en/common.json'
import de from './de/common.json'
import es from './es/common.json'
import fr from './fr/common.json'
import itLocale from './it/common.json'
import ru from './ru/common.json'
import ja from './ja/common.json'
import ko from './ko/common.json'
import zhHK from './zh-HK/common.json'
import zhCN from './zh-CN/common.json'
import zhTW from './zh-TW/common.json'
import nlBE from './nl-BE/common.json'
import nlNL from './nl-NL/common.json'
import ptBR from './pt-BR/common.json'
import uk from './uk/common.json'

const EXPANSION_CATALOGUES = { 'nl-BE': nlBE, 'nl-NL': nlNL, 'pt-BR': ptBR, uk, ja, ko, 'zh-HK': zhHK }
const CATALOGUES: Record<string, unknown> = { de, es, fr, it: itLocale, ru, 'zh-CN': zhCN, 'zh-TW': zhTW, ...EXPANSION_CATALOGUES }

// i18next plural suffixes (CLDR categories) — a key like "excludedCount_one" and
// "excludedCount_few" are the same logical string in different languages' plural forms, not
// separate translatable concepts, so different locales are allowed to define a different
// *set* of these (Russian's one/few/many/other vs. English's one/other) for the same base
// key without failing the completeness check below.
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/

/** Every leaf key path in a nested translation object, e.g. "landingScoreBreakdown.title" —
 *  with any trailing plural suffix stripped back to its base key first. */
function keyPaths(obj: Record<string, unknown>, prefix = ''): string[] {
  const paths = Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? keyPaths(value as Record<string, unknown>, path)
      : [path.replace(PLURAL_SUFFIX, '')]
  })
  return [...new Set(paths)]
}

describe('locale catalogue completeness', () => {
  const englishKeys = keyPaths(en).sort()

  it('has at least one real key in the English source of truth', () => {
    expect(englishKeys.length).toBeGreaterThan(0)
  })

  it.each(Object.entries(CATALOGUES))('%s has exactly the same keys as English, no more, no fewer', (_locale, catalogue) => {
    expect(keyPaths(catalogue as Record<string, unknown>).sort()).toEqual(englishKeys)
  })

  // The header names the link to the sim PC by its state (app.connection.simPcStates.<state>): a state with no word shows its raw key.
  it.each(Object.entries({ en, ...CATALOGUES }))('%s has a header word for every state of the link to the sim PC', (_locale, catalogue) => {
    const { app, settingsView } = catalogue as typeof en
    expect(Object.keys(app.connection.simPcStates).sort()).toEqual(Object.keys(settingsView.hostLink.states).sort())
  })
})

// Compare each translated form with its English source, including repeated placeholders.
// English has only one/other, so expand "other" to the target locale's remaining categories.
function interpolationKeys(
  catalogue: Record<string, unknown>,
  categories?: string[],
  prefix = ''
): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  for (const [key, value] of Object.entries(catalogue)) {
    const path = prefix + key
    if (typeof value === 'object' && value !== null) {
      Object.assign(result, interpolationKeys(value as Record<string, unknown>, categories, path + '.'))
      continue
    }
    if (typeof value !== 'string' || !value.trim()) throw new Error(`Missing text at ${path}`)
    const tokens = (value.match(/{{[^{}]+}}/g) ?? []).sort()
    if (categories && path.endsWith('_one') && !categories.includes('one')) continue
    if (categories && path.endsWith('_other')) {
      for (const category of categories) {
        if (category !== 'one') result[path.replace(/_other$/, '_' + category)] = tokens
      }
    } else {
      result[path] = tokens
    }
  }
  return result
}

it.each(Object.entries(EXPANSION_CATALOGUES))('%s preserves placeholders in every plural form and label', (locale, catalogue) => {
  const { pluralCategories } = new Intl.PluralRules(locale).resolvedOptions()
  expect(interpolationKeys(catalogue)).toEqual(interpolationKeys(en, pluralCategories))
})

describe('tab names', () => {
  it.each(Object.entries({ en, ...CATALOGUES }))('gives every tab its own name in %s', (_, catalogue) => {
    const names = Object.values((catalogue as { app: { tabs: Record<string, string> } }).app.tabs).map((name) =>
      name.toLocaleLowerCase()
    )
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([])
  })
})
