import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const showMessageBoxSync = vi.hoisted(() => vi.fn(() => 0))
vi.mock('electron', () => ({ dialog: { showMessageBoxSync } }))
vi.mock('./logging/logger', () => ({ logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { createDb } from './db/client'
import { migrateDb } from './db/migrate'
import { backUpAtLaunch, UpdateDeclinedError, type LaunchBackup } from './launch-backup'

let folder: string
let where: LaunchBackup

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'winglog-launch-backup-'))
  where = {
    dbPath: join(folder, 'winglog.db'),
    backupsDir: join(folder, 'backups'),
    migrationsFolder: 'drizzle',
    systemLocale: 'en-GB'
  }
  showMessageBoxSync.mockReset()
  showMessageBoxSync.mockReturnValue(0)
})

afterEach(() => rmSync(folder, { recursive: true, force: true }))

/** A database from before the newest update: one with no record of any migration. */
function oldDatabase(): void {
  const { sqlite } = createDb(where.dbPath)
  sqlite.exec('CREATE TABLE app_setting (key text primary key, value text)')
  sqlite.close()
}

/** A file where the backups folder would go, so that no copy can be made. */
function blockBackups(): void {
  writeFileSync(where.backupsDir, '')
}

describe('the copy taken at launch', () => {
  it('has nothing to copy, and asks nothing, on a new install', () => {
    blockBackups()
    expect(backUpAtLaunch(where)).toBe(true)
    expect(showMessageBoxSync).not.toHaveBeenCalled()
  })

  it('keeps the copy from before an update apart', () => {
    oldDatabase()
    expect(backUpAtLaunch(where)).toBe(true)
    expect(readdirSync(where.backupsDir)).toEqual([expect.stringMatching(/^before-upgrade-.*\.db$/)])
  })

  it('carries on without asking when an everyday copy fails', () => {
    migrateDb(where.dbPath)
    blockBackups()
    expect(backUpAtLaunch(where)).toBe(false)
    expect(showMessageBoxSync).not.toHaveBeenCalled()
  })

  it('stops the launch when the person quits rather than update without a copy', () => {
    oldDatabase()
    blockBackups()
    expect(() => backUpAtLaunch(where)).toThrow(UpdateDeclinedError)
    expect(showMessageBoxSync).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'No backup could be made. Update anyway, or quit?',
        buttons: ['Quit', 'Update anyway'],
        // Return, Escape and closing the box all quit.
        defaultId: 0,
        cancelId: 0
      })
    )
  })

  it('carries on when the person chooses to update anyway', () => {
    oldDatabase()
    blockBackups()
    showMessageBoxSync.mockReturnValue(1)
    expect(backUpAtLaunch(where)).toBe(false)
  })
})
