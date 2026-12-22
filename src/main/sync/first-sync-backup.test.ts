import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDb, type WingLogDb } from '../db/client'
import { forgetPeerSnapshot, snapshotBeforeFirstPeerSync } from './first-sync-backup'

describe('snapshotBeforeFirstPeerSync', () => {
  let dir: string
  let dbPath: string
  let db: WingLogDb
  let close: () => void

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'winglog-first-sync-'))
    dbPath = join(dir, 'winglog.db')
    const opened = createDb(dbPath)
    migrate(opened.db, { migrationsFolder: 'drizzle' })
    db = opened.db
    close = () => opened.sqlite.close()
  })

  afterEach(() => {
    close()
    rmSync(dir, { recursive: true, force: true })
  })

  const snapshots = (): string[] => readdirSync(join(dir, 'backups'))

  it('takes one snapshot for each other computer, and a new one once that computer is forgotten', async () => {
    snapshotBeforeFirstPeerSync(db, dbPath, 'host')
    snapshotBeforeFirstPeerSync(db, dbPath, 'host')
    expect(snapshots()).toHaveLength(1)
    expect(snapshots()[0]).toMatch(/^before-first-sync-.*\.db$/)

    forgetPeerSnapshot(db, 'host')
    // The name holds the time to the millisecond.
    await new Promise((resolve) => setTimeout(resolve, 5))
    snapshotBeforeFirstPeerSync(db, dbPath, 'host')
    expect(snapshots()).toHaveLength(2)
  })

  it('throws when the snapshot cannot be written, and tries again the next time', () => {
    const blocked = join(dir, 'backups')
    writeFileSync(blocked, 'a file where the folder goes')
    expect(() => snapshotBeforeFirstPeerSync(db, dbPath, 'host')).toThrow()
    rmSync(blocked)
    snapshotBeforeFirstPeerSync(db, dbPath, 'host')
    expect(snapshots()).toHaveLength(1)
  })
})
