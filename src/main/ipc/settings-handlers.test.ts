import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { IpcChannels } from '@shared/ipc'
import { createDb, type WingLogDb } from '../db/client'
import { createAircraft } from '../db/aircraft-repo'
import { registerSettingsHandlers } from './settings-handlers'
import { fakeIpc } from './fake-ipc'

vi.mock('electron', () => ({ app: { getLocale: () => 'de-DE' } }))
const setMainLanguage = vi.fn()
vi.mock('../i18n', () => ({
  setMainLanguage: (setting: string, locale: string) => setMainLanguage(setting, locale)
}))
const getSetupContext = vi.fn()
vi.mock('../setup/first-run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../setup/first-run')>()),
  getSetupContext: () => getSetupContext()
}))

describe('settings IPC handlers', () => {
  let db: WingLogDb
  let invoke: ReturnType<typeof fakeIpc>['invoke']
  const setAutoFinish = vi.fn()
  const syncTray = vi.fn()

  beforeEach(() => {
    db = createDb(':memory:').db
    migrate(db, { migrationsFolder: 'drizzle' })
    setAutoFinish.mockClear()
    setMainLanguage.mockClear()
    const ipc = fakeIpc()
    invoke = ipc.invoke
    syncTray.mockClear()
    registerSettingsHandlers(ipc.ipcMain, {
      db,
      trackingController: { setAutoFinish },
      trayController: { sync: syncTray, isAvailable: true }
    })
  })

  it('reads back each unit and preference it stores', () => {
    expect(invoke(IpcChannels.settingsGetSimbriefUsername)).toBeNull()
    invoke(IpcChannels.settingsSetSimbriefUsername, 'pilot123')
    expect(invoke(IpcChannels.settingsGetSimbriefUsername)).toBe('pilot123')
    const pairs: [string, string, unknown][] = [
      [IpcChannels.settingsGetWeightUnit, IpcChannels.settingsSetWeightUnit, 'lb'],
      [IpcChannels.settingsGetAltitudeUnit, IpcChannels.settingsSetAltitudeUnit, 'm'],
      [IpcChannels.settingsGetMapLanguage, IpcChannels.settingsSetMapLanguage, 'fr'],
      [IpcChannels.settingsGetWindSpeedUnit, IpcChannels.settingsSetWindSpeedUnit, 'mps'],
      [IpcChannels.settingsGetLandingDistanceUnit, IpcChannels.settingsSetLandingDistanceUnit, 'm'],
      [IpcChannels.settingsGetTheme, IpcChannels.settingsSetTheme, 'dark'],
      [IpcChannels.settingsGetBackground, IpcChannels.settingsSetBackground, 'plain']
    ]
    for (const [get, set, value] of pairs) {
      invoke(set, value)
      expect(invoke(get), get).toBe(value)
    }
    invoke(IpcChannels.settingsSetGsx, { enabled: true, folderPath: 'C:\\GSX', displayCurrency: 'GBP' })
    expect(invoke(IpcChannels.settingsGetGsx)).toEqual({
      enabled: true,
      folderPath: 'C:\\GSX',
      displayCurrency: 'GBP'
    })
  })

  it('keeps flight times in UTC until local is chosen, and refuses anything else', () => {
    expect(invoke(IpcChannels.settingsGetFlightTimes)).toBe('utc')
    invoke(IpcChannels.settingsSetFlightTimes, 'local')
    for (const bad of ['gmt', '', null, 7]) {
      expect(() => invoke(IpcChannels.settingsSetFlightTimes, bad)).toThrow('Flight times are UTC or local')
    }
    expect(invoke(IpcChannels.settingsGetFlightTimes)).toBe('local')
  })

  it('keeps the time of day until the background is set, and refuses a value that is not one of the two', () => {
    expect(invoke(IpcChannels.settingsGetBackground)).toBe('timeOfDay')
    invoke(IpcChannels.settingsSetBackground, 'plain')
    for (const bad of ['midnight', '', null, 7, { value: 'plain' }]) {
      invoke(IpcChannels.settingsSetBackground, bad)
      expect(invoke(IpcChannels.settingsGetBackground), String(bad)).toBe('plain')
    }
  })

  it('reads and saves the minimise-to-tray choice, tells the tray, and refuses anything else', () => {
    const off = {
      trayAvailable: true,
      hostOnly: false,
      backgroundAvailable: false,
      startWithWindows: false,
      startWithWindowsAvailable: false
    }
    expect(invoke(IpcChannels.settingsGetWindow)).toEqual({ ...off, minimizeToTray: false })
    invoke(IpcChannels.settingsSetWindow, { minimizeToTray: true })
    expect(invoke(IpcChannels.settingsGetWindow)).toEqual({ ...off, minimizeToTray: true })
    expect(syncTray).toHaveBeenCalledTimes(1)
    expect(() => invoke(IpcChannels.settingsSetWindow, { minimizeToTray: 'yes' })).toThrow(
      'Invalid window settings'
    )
    expect(() => invoke(IpcChannels.settingsSetWindow, null)).toThrow('Invalid window settings')
    expect(() => invoke(IpcChannels.settingsSetWindow, {})).toThrow('Invalid window settings')
    expect(() => invoke(IpcChannels.settingsSetWindow, { hostOnly: 1 })).toThrow('Invalid window settings')
    expect(syncTray).toHaveBeenCalledTimes(1)
  })

  it('saves run-in-the-background and start-with-Windows, adds or removes the sign-in entry, and leaves other choices alone', () => {
    const setLoginItem = vi.fn()
    const ipc = fakeIpc()
    registerSettingsHandlers(ipc.ipcMain, {
      db,
      trackingController: { setAutoFinish: vi.fn() },
      trayController: { sync: syncTray, isAvailable: true },
      background: { available: true, loginItemAvailable: true, setLoginItem }
    })
    const call = (channel: string, ...args: unknown[]) => ipc.invoke(channel, ...args)
    call(IpcChannels.settingsSetWindow, { minimizeToTray: true })
    call(IpcChannels.settingsSetWindow, { hostOnly: true })
    call(IpcChannels.settingsSetWindow, { startWithWindows: true })
    expect(call(IpcChannels.settingsGetWindow)).toEqual({
      minimizeToTray: true,
      trayAvailable: true,
      hostOnly: true,
      backgroundAvailable: true,
      startWithWindows: true,
      startWithWindowsAvailable: true
    })
    expect(setLoginItem).toHaveBeenCalledTimes(1)
    expect(setLoginItem).toHaveBeenCalledWith(true)
    call(IpcChannels.settingsSetWindow, { startWithWindows: false })
    expect(setLoginItem).toHaveBeenLastCalledWith(false)
    // Each change tells the tray, so its icon follows.
    expect(syncTray).toHaveBeenCalledTimes(4)
  })

  it('switches the main-process language with the OS locale, and reports that locale', () => {
    invoke(IpcChannels.settingsSetAppLanguage, 'system')
    expect(invoke(IpcChannels.settingsGetAppLanguage)).toBe('system')
    expect(setMainLanguage).toHaveBeenCalledWith('system', 'de-DE')
    expect(invoke(IpcChannels.settingsGetSystemLocale)).toBe('de-DE')
  })

  it('stores the tracking settings and hands auto-finish to the live controller', () => {
    expect(invoke(IpcChannels.settingsGetTracking)).toEqual({ autoStart: true, autoFinish: true })
    invoke(IpcChannels.settingsSetTracking, { autoStart: true, autoFinish: false })
    expect(invoke(IpcChannels.settingsGetTracking)).toEqual({ autoStart: true, autoFinish: false })
    expect(setAutoFinish).toHaveBeenCalledWith(false)
  })

  it('rejects malformed tracking and update settings from the renderer', () => {
    expect(() => invoke(IpcChannels.settingsSetTracking, { autoStart: 'yes', autoFinish: true })).toThrow(
      'Invalid tracking settings'
    )
    expect(() => invoke(IpcChannels.settingsSetTracking, null)).toThrow('Invalid tracking settings')
    expect(() => invoke(IpcChannels.settingsSetUpdates, { checkEnabled: 1 })).toThrow(
      'Invalid update settings'
    )
    expect(() => invoke(IpcChannels.settingsSetUpdates, null)).toThrow('Invalid update settings')
    expect(setAutoFinish).not.toHaveBeenCalled()
    expect(invoke(IpcChannels.settingsGetUpdates)).toEqual({ checkEnabled: true })
    invoke(IpcChannels.settingsSetUpdates, { checkEnabled: false })
    expect(invoke(IpcChannels.settingsGetUpdates)).toEqual({ checkEnabled: false })
  })

  it('looks for GSX only on the first launch', () => {
    expect(invoke(IpcChannels.settingsCheckGsxFirstLaunch)).toEqual({ found: expect.any(Boolean) })
    expect(invoke(IpcChannels.settingsCheckGsxFirstLaunch)).toBeNull()
  })

  it('shows setup on a fresh install until it completes, and skips it with existing data', async () => {
    expect(invoke(IpcChannels.setupGetState)).toEqual({ show: true, whatsNew: false })
    invoke(IpcChannels.setupComplete)
    expect(invoke(IpcChannels.setupGetState)).toEqual({ show: false, whatsNew: false })

    const upgraded = createDb(':memory:').db
    migrate(upgraded, { migrationsFolder: 'drizzle' })
    createAircraft(upgraded, { registration: 'G-EUPT', icaoType: 'A319' })
    const ipc = fakeIpc()
    registerSettingsHandlers(ipc.ipcMain, {
      db: upgraded,
      trackingController: { setAutoFinish },
      trayController: { sync: syncTray, isAvailable: true }
    })
    expect(ipc.invoke(IpcChannels.setupGetState)).toEqual({ show: false, whatsNew: true })

    getSetupContext.mockResolvedValueOnce({ simConnected: false })
    expect(await invoke(IpcChannels.setupGetContext)).toEqual({ simConnected: false })
  })
})
