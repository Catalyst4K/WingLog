import { beforeEach, describe, expect, it } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { createDb, type WingLogDb } from './client'
import { appSetting } from './schema'
import { MAP_LABEL_OPTIONS } from '@shared/map-language'
import { APP_LANGUAGE_OPTIONS } from '@shared/app-language'
import {
  deleteSetting,
  getAircraftIdForTitle,
  getAltitudeUnit,
  getAppLanguage,
  getBackground,
  setBackground,
  getBeyondAtcSettings,
  getSkippedUpdateVersion,
  getUpdateSettings,
  getMinimizeToTray,
  setMinimizeToTray,
  getHostOnly,
  setHostOnly,
  getStartWithWindows,
  setStartWithWindows,
  getGsxRemoteSettings,
  getGsxSettings,
  getTrackingSettings,
  getLandingDistanceUnit,
  getLastSyncCompletedAt,
  getRunMode,
  getSetting,
  getSimbriefUsername,
  getTheme,
  getWeightUnit,
  getMapLanguage,
  getWindSpeedUnit,
  hasCheckedGsxFirstLaunch,
  rememberAircraftForTitle,
  setRunMode,
  setAltitudeUnit,
  setAppLanguage,
  setBeyondAtcSettings,
  setSkippedUpdateVersion,
  setUpdateSettings,
  setCheckedGsxFirstLaunch,
  setGsxRemoteSettings,
  setGsxSettings,
  setTrackingSettings,
  setLandingDistanceUnit,
  getFlightTimes,
  setFlightTimes,
  setLastSyncCompletedAt,
  setSetting,
  setSimbriefUsername,
  setTheme,
  setWeightUnit,
  setMapLanguage,
  setWindSpeedUnit
} from './settings-repo'

describe('settings repo', () => {
  let db: WingLogDb

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
  })

  it('returns undefined for an unset key', () => {
    expect(getSetting(db, 'nope')).toBeUndefined()
    expect(getSimbriefUsername(db)).toBeUndefined()
  })

  it('round-trips a generic setting', () => {
    setSetting(db, 'someKey', 'someValue')
    expect(getSetting(db, 'someKey')).toBe('someValue')
  })

  it('removes one setting and leaves the others, and does nothing for one that was never set', () => {
    setSetting(db, 'someKey', 'someValue')
    setSetting(db, 'otherKey', 'otherValue')
    deleteSetting(db, 'someKey')
    expect(getSetting(db, 'someKey')).toBeUndefined()
    expect(getSetting(db, 'otherKey')).toBe('otherValue')
    expect(() => deleteSetting(db, 'never-set')).not.toThrow()
  })

  it('overwrites an existing setting rather than duplicating it', () => {
    setSetting(db, 'someKey', 'first')
    setSetting(db, 'someKey', 'second')
    expect(getSetting(db, 'someKey')).toBe('second')
  })

  it('round-trips the SimBrief username', () => {
    setSimbriefUsername(db, 'LandingHangar711')
    expect(getSimbriefUsername(db)).toBe('LandingHangar711')
  })

  it('defaults the altitude unit to ft when never set', () => {
    expect(getAltitudeUnit(db)).toBe('ft')
  })

  it('round-trips the altitude unit', () => {
    setAltitudeUnit(db, 'm')
    expect(getAltitudeUnit(db)).toBe('m')
    setAltitudeUnit(db, 'hybrid')
    expect(getAltitudeUnit(db)).toBe('hybrid')
  })

  it('defaults the map language to English, and round-trips every supported language', () => {
    expect(getMapLanguage(db)).toBe('en')
    for (const language of ['app', ...MAP_LABEL_OPTIONS.map((option) => option.value)] as const) {
      setMapLanguage(db, language)
      expect(getMapLanguage(db)).toBe(language)
    }
  })

  it('ignores an unknown map language on write, and reads a corrupt stored value as English', () => {
    setMapLanguage(db, 'de')
    setMapLanguage(db, 'xx' as never)
    expect(getMapLanguage(db)).toBe('de')
    db.insert(appSetting)
      .values({ key: 'mapLanguage', value: 'klingon' })
      .onConflictDoUpdate({ target: appSetting.key, set: { value: 'klingon' } })
      .run()
    expect(getMapLanguage(db)).toBe('en')
  })

  it('defaults the app language to "system", and round-trips every supported language', () => {
    expect(getAppLanguage(db)).toBe('system')
    // Every option the picker offers, Chinese included: both were once refused here, so choosing one was never saved.
    expect(APP_LANGUAGE_OPTIONS.map((o) => o.value)).toEqual([
      'system',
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
    ])
    for (const { value: language } of APP_LANGUAGE_OPTIONS) {
      setAppLanguage(db, language)
      expect(getAppLanguage(db)).toBe(language)
    }
  })

  it('ignores an unknown app language on write, and reads a corrupt stored value as "system"', () => {
    setAppLanguage(db, 'de')
    setAppLanguage(db, 'xx' as never)
    expect(getAppLanguage(db)).toBe('de')
    db.insert(appSetting)
      .values({ key: 'appLanguage', value: 'klingon' })
      .onConflictDoUpdate({ target: appSetting.key, set: { value: 'klingon' } })
      .run()
    expect(getAppLanguage(db)).toBe('system')
  })

  it('defaults the wind speed unit to kt when never set', () => {
    expect(getWindSpeedUnit(db)).toBe('kt')
  })

  it('round-trips the wind speed unit', () => {
    setWindSpeedUnit(db, 'mps')
    expect(getWindSpeedUnit(db)).toBe('mps')
    setWindSpeedUnit(db, 'kt')
    expect(getWindSpeedUnit(db)).toBe('kt')
  })

  it('defaults the landing distance unit to ft when never set', () => {
    expect(getLandingDistanceUnit(db)).toBe('ft')
  })

  it('round-trips the landing distance unit', () => {
    setLandingDistanceUnit(db, 'm')
    expect(getLandingDistanceUnit(db)).toBe('m')
    setLandingDistanceUnit(db, 'ft')
    expect(getLandingDistanceUnit(db)).toBe('ft')
  })

  it('defaults the theme to system when never set', () => {
    expect(getTheme(db)).toBe('system')
  })

  it('round-trips the theme', () => {
    setTheme(db, 'dark')
    expect(getTheme(db)).toBe('dark')
    setTheme(db, 'light')
    expect(getTheme(db)).toBe('light')
    setTheme(db, 'system')
    expect(getTheme(db)).toBe('system')
  })

  it('defaults the background to the time of day when never set', () => {
    expect(getBackground(db)).toBe('timeOfDay')
  })

  it('round-trips the background', () => {
    setBackground(db, 'plain')
    expect(getBackground(db)).toBe('plain')
    setBackground(db, 'timeOfDay')
    expect(getBackground(db)).toBe('timeOfDay')
  })

  it('reads anything else stored under the background key as the time of day', () => {
    setSetting(db, 'background', 'midnight')
    expect(getBackground(db)).toBe('timeOfDay')
  })

  it('defaults automatic tracking start and finish to on (tracking-auto-toggles.md)', () => {
    expect(getTrackingSettings(db)).toEqual({ autoStart: true, autoFinish: true })
  })

  it('round-trips each tracking switch on its own', () => {
    setTrackingSettings(db, { autoStart: true, autoFinish: false })
    expect(getTrackingSettings(db)).toEqual({ autoStart: true, autoFinish: false })
    setTrackingSettings(db, { autoStart: false, autoFinish: true })
    expect(getTrackingSettings(db)).toEqual({ autoStart: false, autoFinish: true })
  })

  it('defaults GSX settings to disabled, no folder, USD display', () => {
    expect(getGsxSettings(db)).toEqual({ enabled: false, folderPath: null, displayCurrency: 'USD' })
  })

  it('round-trips GSX settings including display currency', () => {
    setGsxSettings(db, { enabled: true, folderPath: 'C:\\GSX\\Receipts', displayCurrency: 'GBP' })
    expect(getGsxSettings(db)).toEqual({
      enabled: true,
      folderPath: 'C:\\GSX\\Receipts',
      displayCurrency: 'GBP'
    })
  })

  it("defaults GSX Remote settings to disabled, localhost, GSX's real default port 8744", () => {
    expect(getGsxRemoteSettings(db)).toEqual({ enabled: false, host: 'localhost', port: 8744 })
  })

  it('round-trips GSX Remote settings, including a genuinely different port', () => {
    setGsxRemoteSettings(db, { enabled: true, host: '192.168.1.50', port: 8091 })
    expect(getGsxRemoteSettings(db)).toEqual({ enabled: true, host: '192.168.1.50', port: 8091 })
  })

  it('falls back to the default port 8744 once a custom one is cleared', () => {
    setGsxRemoteSettings(db, { enabled: true, host: 'localhost', port: 8091 })
    setGsxRemoteSettings(db, { enabled: false, host: 'localhost', port: null })
    expect(getGsxRemoteSettings(db)).toEqual({ enabled: false, host: 'localhost', port: 8744 })
  })

  it('defaults BeyondATC settings to disabled, localhost — no port field, it is fixed', () => {
    expect(getBeyondAtcSettings(db)).toEqual({ enabled: false, host: 'localhost' })
  })

  it('round-trips BeyondATC settings', () => {
    setBeyondAtcSettings(db, { enabled: true, host: '192.168.1.50' })
    expect(getBeyondAtcSettings(db)).toEqual({ enabled: true, host: '192.168.1.50' })
  })

  it('has the update check on by default (Callum, 2026-10-02), and round-trips it and the skipped version', () => {
    expect(getUpdateSettings(db)).toEqual({ checkEnabled: true })
    setUpdateSettings(db, { checkEnabled: false })
    expect(getUpdateSettings(db)).toEqual({ checkEnabled: false })
    setUpdateSettings(db, { checkEnabled: true })
    expect(getUpdateSettings(db)).toEqual({ checkEnabled: true })

    expect(getSkippedUpdateVersion(db)).toBeNull()
    setSkippedUpdateVersion(db, '1.4.0')
    expect(getSkippedUpdateVersion(db)).toBe('1.4.0')
  })

  it('minimises to the taskbar unless the pilot chose the tray', () => {
    expect(getMinimizeToTray(db)).toBe(false)
    setMinimizeToTray(db, true)
    expect(getMinimizeToTray(db)).toBe(true)
    setMinimizeToTray(db, false)
    expect(getMinimizeToTray(db)).toBe(false)
  })

  it('runs with a window and does not start with Windows unless the pilot chose it', () => {
    expect(getHostOnly(db)).toBe(false)
    expect(getStartWithWindows(db)).toBe(false)
    setHostOnly(db, true)
    setStartWithWindows(db, true)
    expect(getHostOnly(db)).toBe(true)
    expect(getStartWithWindows(db)).toBe(true)
    setHostOnly(db, false)
    setStartWithWindows(db, false)
    expect(getHostOnly(db)).toBe(false)
    expect(getStartWithWindows(db)).toBe(false)
  })

  it('defaults the last-synced-completed timestamp to null when never set', () => {
    expect(getLastSyncCompletedAt(db)).toBeNull()
  })

  it('round-trips the last-synced-completed timestamp', () => {
    setLastSyncCompletedAt(db, '2026-09-06T12:00:00.000Z')
    expect(getLastSyncCompletedAt(db)).toBe('2026-09-06T12:00:00.000Z')
  })

  it('treats clearing it back to an empty string as null again, same as GSX folder path', () => {
    setLastSyncCompletedAt(db, '2026-09-06T12:00:00.000Z')
    setLastSyncCompletedAt(db, '')
    expect(getLastSyncCompletedAt(db)).toBeNull()
  })

  it('defaults the weight unit to lb when never set', () => {
    expect(getWeightUnit(db)).toBe('lb')
  })

  it('round-trips the weight unit', () => {
    setWeightUnit(db, 'kg')
    expect(getWeightUnit(db)).toBe('kg')
    setWeightUnit(db, 'lb')
    expect(getWeightUnit(db)).toBe('lb')
  })

  it('defaults the GSX first-launch check to not-yet-run', () => {
    expect(hasCheckedGsxFirstLaunch(db)).toBe(false)
  })

  it('marks the GSX first-launch check as run', () => {
    setCheckedGsxFirstLaunch(db)
    expect(hasCheckedGsxFirstLaunch(db)).toBe(true)
  })

  describe('title -> fleet aircraft memory (free-flight-tracking.md)', () => {
    it('returns undefined for a title never seen before', () => {
      expect(getAircraftIdForTitle(db, 'FenixA320 IAE SL')).toBeUndefined()
    })

    it('round-trips a remembered title -> aircraft mapping', () => {
      rememberAircraftForTitle(db, 'FenixA320 IAE SL', 7)
      expect(getAircraftIdForTitle(db, 'FenixA320 IAE SL')).toBe(7)
    })

    it('keeps two different titles independent', () => {
      rememberAircraftForTitle(db, 'FenixA320 IAE SL', 7)
      rememberAircraftForTitle(db, 'A350-900 (Default Cabin)', 9)
      expect(getAircraftIdForTitle(db, 'FenixA320 IAE SL')).toBe(7)
      expect(getAircraftIdForTitle(db, 'A350-900 (Default Cabin)')).toBe(9)
    })

    it('overwrites a stale mapping when the same title is remembered again', () => {
      rememberAircraftForTitle(db, 'FenixA320 IAE SL', 7)
      rememberAircraftForTitle(db, 'FenixA320 IAE SL', 12)
      expect(getAircraftIdForTitle(db, 'FenixA320 IAE SL')).toBe(12)
    })
  })
})

describe('run mode setting', () => {
  it('is null until chosen, then host or client, and an unknown stored value is ignored', () => {
    const { db } = createDb(':memory:')
    migrate(db, { migrationsFolder: 'drizzle' })
    expect(getRunMode(db)).toBeNull()
    setRunMode(db, 'client')
    expect(getRunMode(db)).toBe('client')
    setRunMode(db, 'host')
    expect(getRunMode(db)).toBe('host')
    setSetting(db, 'runMode', 'bridge')
    expect(getRunMode(db)).toBeNull()
  })
})

describe('flight times', () => {
  it('are UTC until this computer chooses its own time', () => {
    const { db } = createDb(':memory:')
    migrate(db, { migrationsFolder: 'drizzle' })
    expect(getFlightTimes(db)).toBe('utc')
    setFlightTimes(db, 'local')
    expect(getFlightTimes(db)).toBe('local')
    setFlightTimes(db, 'utc')
    expect(getFlightTimes(db)).toBe('utc')
  })
})
