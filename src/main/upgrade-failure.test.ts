import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb } from './db/client'
import { setAppLanguage } from './db/settings-repo'
import { upgradeFailure } from './upgrade-failure'

vi.mock('./logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

describe('upgradeFailure', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'winglog-upgrade-failure-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const cause = new Error('Failed to run the query', { cause: new Error('database or disk is full') })

  it('says the logbook is unchanged, where the copies are and the reason, and keeps the failure as its cause', () => {
    const dbPath = join(dir, 'winglog.db')
    const { db, sqlite } = createDb(dbPath)
    migrate(db, { migrationsFolder: 'drizzle' })
    setAppLanguage(db, 'en')
    sqlite.close()

    const where = { dbPath, backupsDir: '/somewhere/backups', systemLocale: 'en-GB', backedUp: true }
    const error = upgradeFailure(where, cause)

    expect(error.message).toContain('has not been changed')
    expect(error.message).toContain('/somewhere/backups')
    expect(error.message).toContain('database or disk is full')
    expect(error.message).not.toContain('Failed to run the query')
    expect(error.cause).toBe(cause)
  })

  it('points to no copies when this launch made none', () => {
    const error = upgradeFailure(
      {
        dbPath: join(dir, 'winglog.db'),
        backupsDir: '/somewhere/backups',
        systemLocale: 'en-GB',
        backedUp: false
      },
      cause
    )
    expect(error.message).toContain('has not been changed')
    expect(error.message).toContain('database or disk is full')
    expect(error.message).not.toContain('/somewhere/backups')
  })

  // Left open, the file cannot be deleted or replaced on Windows.
  it('closes a database it cannot read the language from', () => {
    const dbPath = join(dir, 'winglog.db')

    upgradeFailure({ dbPath, backupsDir: dir, systemLocale: 'en-GB', backedUp: true }, cause)

    // SQLite removes its shared-memory file when the last connection closes.
    expect(existsSync(`${dbPath}-shm`)).toBe(false)
  })

  it('closes a file that turns out not to be a database', () => {
    const dbPath = join(dir, 'winglog.db')
    writeFileSync(dbPath, 'not a database, and long enough for SQLite to read a header from it and say so')
    const close = vi.spyOn(Database.prototype, 'close')

    upgradeFailure({ dbPath, backupsDir: dir, systemLocale: 'en-GB', backedUp: true }, cause)

    expect(close).toHaveBeenCalledTimes(1)
    close.mockRestore()
  })

  it('still says it when the database cannot be read', () => {
    const error = upgradeFailure(
      { dbPath: join(dir, 'missing', 'winglog.db'), backupsDir: dir, systemLocale: 'en-GB', backedUp: true },
      cause
    )
    expect(error.message).toContain('database or disk is full')
  })
})
