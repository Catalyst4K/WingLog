/** How the update check is joined to the app: which computers can install an update themselves, and what the window is told. */
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { BrowserWindow } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { createDb, type WingLogDb } from '../db/client'
import { currentPlatform, type Platform } from '../platform/platform'
import { startUpdates } from './start-updates'

vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '2.0.0' } }))
vi.mock('../platform/platform', () => ({ currentPlatform: vi.fn() }))
vi.mock('./updater-engine', () => ({
  createUpdaterEngine: () => ({
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
    on: vi.fn()
  })
}))

function database(): WingLogDb {
  const created = createDb(':memory:')
  migrate(created.db, { migrationsFolder: 'drizzle' })
  return created.db
}

/** The install state a computer of this kind starts with. */
function installStateOn(platform: Platform): unknown {
  vi.mocked(currentPlatform).mockReturnValue(platform)
  const window = { isDestroyed: () => false, webContents: { send: vi.fn() } } as unknown as BrowserWindow
  const service = startUpdates(database(), window, () => false)
  service.stop()
  return service.getStatus().install
}

describe('startUpdates', () => {
  it('installs on a Mac, where it says WingLog must be in the Applications folder', () => {
    expect(installStateOn('darwin')).toEqual({
      supported: true,
      phase: 'idle',
      percent: 0,
      needsApplicationsFolder: true
    })
  })

  it('installs on Windows with nothing about folders, and not on Linux', () => {
    expect(installStateOn('win32')).toEqual({ supported: true, phase: 'idle', percent: 0 })
    expect(installStateOn('linux')).toEqual({ supported: false, phase: 'idle', percent: 0 })
  })
})
