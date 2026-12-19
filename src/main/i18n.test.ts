import { afterEach, describe, expect, it } from 'vitest'
import { setMainLanguage, t } from './i18n'

describe('main-process i18n', () => {
  afterEach(() => {
    setMainLanguage('en', 'en-US')
  })

  it.each([
    ['pt-BR', 'Exportar frota'],
    ['nl-NL', 'Vloot exporteren'],
    ['nl-BE', 'Vloot exporteren'],
    ['ja-JP', '機材をエクスポート'],
    ['ko-KR', '보유 항공기 내보내기'],
    ['uk-UA', 'Експортувати флот']
  ])('loads the native dialog catalogue for %s', (locale, title) => {
    setMainLanguage('system', locale)
    expect(t('dialogs.exportFleet')).toBe(title)
  })

  it('defaults to English', () => {
    expect(t('errors.notConnectedToSim')).toBe('Not connected to the sim')
  })

  it('switches language on an explicit AppLanguage override, regardless of the system locale', () => {
    setMainLanguage('de', 'en-US')
    expect(t('errors.notConnectedToSim')).toBe('Nicht mit dem Simulator verbunden')
  })

  it("resolves 'system' against the OS locale, same as the renderer's own resolveAppLanguage", () => {
    setMainLanguage('system', 'fr-CH')
    expect(t('errors.notConnectedToSim')).toBe('Non connecté au simulateur')
  })

  it("falls back to English for 'system' when the OS locale isn't a supported language", () => {
    setMainLanguage('system', 'sv-SE')
    expect(t('errors.notConnectedToSim')).toBe('Not connected to the sim')
  })

  it('interpolates values into a translated message', () => {
    setMainLanguage('de', 'en-US')
    expect(t('errors.aircraftAlreadyRetired', { registration: 'G-ONE' })).toBe(
      'G-ONE ist bereits ausgemustert'
    )
  })

  it("resolves regional Chinese locales separately, mainland/bare 'zh' to zh-CN", () => {
    setMainLanguage('system', 'zh-Hant-HK')
    expect(t('errors.notConnectedToSim')).toBe('尚未連接模擬器')
    setMainLanguage('system', 'zh-TW')
    expect(t('errors.notConnectedToSim')).toBe('尚未連線到模擬器')
    setMainLanguage('system', 'zh-CN')
    expect(t('errors.notConnectedToSim')).toBe('尚未连接到模拟器')
  })
})
