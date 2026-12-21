import { describe, expect, it } from 'vitest'
import { resolveAppLanguage } from './app-language'

describe('resolveAppLanguage', () => {
  it('returns an explicit override verbatim, regardless of the system locale', () => {
    expect(resolveAppLanguage('de', 'en-US')).toBe('de')
    expect(resolveAppLanguage('fr', 'de-DE')).toBe('fr')
  })

  it("resolves 'system' to the OS locale's primary subtag when it's a supported language", () => {
    expect(resolveAppLanguage('system', 'de-DE')).toBe('de')
    expect(resolveAppLanguage('system', 'es-ES')).toBe('es')
    expect(resolveAppLanguage('system', 'fr-CH')).toBe('fr') // Switzerland — one of this app's own listed markets
    expect(resolveAppLanguage('system', 'it-IT')).toBe('it')
    expect(resolveAppLanguage('system', 'ru-RU')).toBe('ru')
    expect(resolveAppLanguage('system', 'en-GB')).toBe('en')
  })

  it("resolves 'system' to a bare language code with no region subtag", () => {
    expect(resolveAppLanguage('system', 'de')).toBe('de')
  })

  it("falls back to English for 'system' when the OS locale isn't a supported language", () => {
    expect(resolveAppLanguage('system', 'sv-SE')).toBe('en')
    expect(resolveAppLanguage('system', 'pl-PL')).toBe('en')
  })

  it("falls back to English for 'system' rather than throwing on a malformed locale string", () => {
    expect(resolveAppLanguage('system', '')).toBe('en')
  })

  it.each([
    ['de-CH', 'de'],
    ['it-CH', 'it'],
    ['pt', 'pt-BR'],
    ['nl', 'nl-NL'],
    ['NL-Latn-be', 'nl-BE'],
    ['pt-PT', 'en'],
    ['ja-JP', 'ja'],
    ['ko-KR', 'ko'],
    ['zh-Hant-HK', 'zh-HK'],
    ['ZH-hk', 'zh-HK'],
    ['pt-BR', 'pt-BR'],
    ['nl-BE', 'nl-BE'],
    ['nl-NL', 'nl-NL'],
    ['uk-UA', 'uk']
  ])('resolves %s using only available interface catalogues', (locale, expected) => {
    expect(resolveAppLanguage('system', locale)).toBe(expected)
  })

  it('is case-insensitive when matching the primary subtag', () => {
    expect(resolveAppLanguage('system', 'DE-de')).toBe('de')
  })

  describe('Chinese locale resolution by region and script', () => {
    it('resolves mainland/Singapore-shaped locales to Simplified (zh-CN)', () => {
      expect(resolveAppLanguage('system', 'zh-CN')).toBe('zh-CN')
      expect(resolveAppLanguage('system', 'zh-SG')).toBe('zh-CN')
    })

    it('chooses Hong Kong for HK and retains the Taiwan catalogue for Macau and bare Hant', () => {
      expect(resolveAppLanguage('system', 'zh-TW')).toBe('zh-TW')
      expect(resolveAppLanguage('system', 'zh-HK')).toBe('zh-HK')
      expect(resolveAppLanguage('system', 'zh-MO')).toBe('zh-TW')
      expect(resolveAppLanguage('system', 'zh-Hant')).toBe('zh-TW')
      expect(resolveAppLanguage('system', 'zh-Hant-TW')).toBe('zh-TW')
    })

    it('defaults a bare or unrecognised zh-* locale to Simplified rather than falling back to English', () => {
      expect(resolveAppLanguage('system', 'zh')).toBe('zh-CN')
      expect(resolveAppLanguage('system', 'zh-Hans-CN')).toBe('zh-CN')
    })

    it('is case-insensitive for the region/script check too', () => {
      expect(resolveAppLanguage('system', 'ZH-tw')).toBe('zh-TW')
    })

    it('an explicit override for any Chinese catalogue wins outright, regardless of the system locale', () => {
      expect(resolveAppLanguage('zh-HK', 'zh-TW')).toBe('zh-HK')
      expect(resolveAppLanguage('zh-CN', 'zh-TW')).toBe('zh-CN')
      expect(resolveAppLanguage('zh-TW', 'zh-CN')).toBe('zh-TW')
    })
  })
})
