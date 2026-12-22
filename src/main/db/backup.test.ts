import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { backupBeforeFirstSync, backupBeforeUpgrade, backupDatabaseOnLaunch } from './backup'

describe('backupDatabaseOnLaunch', () => {
  let parent: string

  function seedDb(dbPath: string, rows: string[]): void {
    const sqlite = new Database(dbPath)
    sqlite.pragma('journal_mode = WAL')
    // Never checkpoint automatically, so committed rows stay in the -wal file — the case
    // VACUUM INTO has to handle correctly.
    sqlite.pragma('wal_autocheckpoint = 0')
    sqlite.exec('create table flight (id integer primary key, origin text not null)')
    for (const origin of rows) {
      sqlite.prepare('insert into flight (origin) values (?)').run(origin)
    }
    sqlite.close()
  }

  function readOrigins(dbPath: string): string[] {
    const sqlite = new Database(dbPath, { readonly: true })
    try {
      return sqlite
        .prepare('select origin from flight order by id')
        .all()
        .map((row) => (row as { origin: string }).origin)
    } finally {
      sqlite.close()
    }
  }

  afterEach(() => {
    if (parent) rmSync(parent, { recursive: true, force: true })
  })

  it('is a no-op on a fresh install with no database yet', () => {
    parent = mkdtempSync(join(tmpdir(), 'winglog-backup-test-'))
    const backupsDir = join(parent, 'backups')

    backupDatabaseOnLaunch(join(parent, 'winglog.db'), backupsDir)

    expect(existsSync(backupsDir)).toBe(false)
  })

  it('snapshots the database, including rows still sitting in the WAL', () => {
    parent = mkdtempSync(join(tmpdir(), 'winglog-backup-test-'))
    const dbPath = join(parent, 'winglog.db')
    seedDb(dbPath, ['EGLL', 'KJFK'])
    const backupsDir = join(parent, 'backups')

    backupDatabaseOnLaunch(dbPath, backupsDir)

    const backups = readdirSync(backupsDir)
    expect(backups).toHaveLength(1)
    expect(readOrigins(join(backupsDir, backups[0]))).toEqual(['EGLL', 'KJFK'])
  })

  it('clears away what a copy cut off by a crash left behind (security audit v2.0, B3)', () => {
    parent = mkdtempSync(join(tmpdir(), 'winglog-backup-test-'))
    const dbPath = join(parent, 'winglog.db')
    seedDb(dbPath, ['EGLL'])
    const backupsDir = join(parent, 'backups')
    mkdirSync(backupsDir, { recursive: true })
    for (const name of [
      'winglog-20260101T000000000Z.db.part',
      'winglog-20260101T000000000Z.db.part-journal'
    ]) {
      writeFileSync(join(backupsDir, name), 'half a copy')
    }

    backupDatabaseOnLaunch(dbPath, backupsDir)

    expect(readdirSync(backupsDir).filter((name) => name.includes('.part'))).toEqual([])
    expect(readdirSync(backupsDir)).toHaveLength(1)
  })

  it('keeps only the newest N backups', () => {
    parent = mkdtempSync(join(tmpdir(), 'winglog-backup-test-'))
    const dbPath = join(parent, 'winglog.db')
    seedDb(dbPath, ['EGLL'])
    const backupsDir = join(parent, 'backups')

    // Pre-existing backups, deliberately dated well before "now" so a fresh snapshot
    // (taken below) always sorts after all three — filename order is what pruning relies
    // on, and real calls in a fast test run can collide on the same millisecond.
    mkdirSync(backupsDir, { recursive: true })
    for (const suffix of ['20260101T000000000Z', '20260102T000000000Z', '20260103T000000000Z']) {
      writeFileSync(join(backupsDir, `winglog-${suffix}.db`), '')
    }

    backupDatabaseOnLaunch(dbPath, backupsDir, 2)

    // Of the four total (three pre-existing plus the fresh one just taken), only the
    // newest two survive: the 01-03 pre-existing one and the fresh snapshot.
    const backups = readdirSync(backupsDir).sort()
    expect(backups).toHaveLength(2)
    expect(backups[0]).toBe('winglog-20260103T000000000Z.db')
    expect(backups).not.toContain('winglog-20260101T000000000Z.db')
    expect(backups).not.toContain('winglog-20260102T000000000Z.db')
  })
})

describe('backupBeforeUpgrade', () => {
  let parent: string
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(parent, { recursive: true, force: true })
  })

  function freshDb(): { dbPath: string; backupsDir: string } {
    parent = mkdtempSync(join(tmpdir(), 'winglog-upgrade-backup-'))
    const dbPath = join(parent, 'winglog.db')
    const sqlite = new Database(dbPath)
    sqlite.exec('create table flight (id integer primary key)')
    sqlite.close()
    return { dbPath, backupsDir: join(parent, 'backups') }
  }

  const later = (): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, 5))

  it('keeps the copy from before an update through any number of later launches', async () => {
    const { dbPath, backupsDir } = freshDb()
    backupBeforeUpgrade(dbPath, backupsDir)
    for (let launch = 0; launch < 8; launch++) {
      await later()
      backupDatabaseOnLaunch(dbPath, backupsDir)
    }

    const names = readdirSync(backupsDir)
    expect(names.filter((name) => name.startsWith('before-upgrade-'))).toHaveLength(1)
    expect(names.filter((name) => name.startsWith('winglog-'))).toHaveLength(5)
  })

  it('keeps only the newest three, so an update that keeps failing cannot fill the disk', async () => {
    const { dbPath, backupsDir } = freshDb()
    for (let launch = 0; launch < 5; launch++) {
      backupBeforeUpgrade(dbPath, backupsDir)
      await later()
    }

    expect(readdirSync(backupsDir)).toHaveLength(3)
  })

  it('leaves nothing behind when the copy cannot be finished, and prunes no good one', () => {
    const { dbPath, backupsDir } = freshDb()
    mkdirSync(backupsDir)
    writeFileSync(join(backupsDir, 'winglog-20260101T000000000Z.db'), 'good')
    vi.spyOn(Database.prototype, 'prepare').mockReturnValueOnce({
      run: (target: string) => {
        writeFileSync(target, 'half')
        writeFileSync(`${target}-journal`, '')
        throw new Error('database or disk is full')
      }
    } as never)

    expect(() => backupDatabaseOnLaunch(dbPath, backupsDir, 1)).toThrow('disk is full')

    expect(readdirSync(backupsDir)).toEqual(['winglog-20260101T000000000Z.db'])
  })
})

describe('backupBeforeFirstSync', () => {
  let parent: string
  afterEach(() => rmSync(parent, { recursive: true, force: true }))

  it('returns null when there is no database', () => {
    parent = mkdtempSync(join(tmpdir(), 'winglog-first-sync-'))
    expect(backupBeforeFirstSync(join(parent, 'none.db'), join(parent, 'backups'))).toBeNull()
  })

  it('keeps the newest three: one is made at every pairing', () => {
    parent = mkdtempSync(join(tmpdir(), 'winglog-first-sync-'))
    const dbPath = join(parent, 'winglog.db')
    new Database(dbPath).close()
    const backupsDir = join(parent, 'backups')
    mkdirSync(backupsDir)
    for (const day of [1, 2, 3])
      writeFileSync(join(backupsDir, `before-first-sync-2020010${day}T000000000Z.db`), '')
    writeFileSync(join(backupsDir, 'before-upgrade-20200101T000000000Z.db'), '')

    const copy = backupBeforeFirstSync(dbPath, backupsDir)!

    expect(readdirSync(backupsDir).sort()).toEqual([
      'before-first-sync-20200102T000000000Z.db',
      'before-first-sync-20200103T000000000Z.db',
      basename(copy),
      'before-upgrade-20200101T000000000Z.db'
    ])
  })

  it('copies the database, and launch backups never prune the copy', () => {
    parent = mkdtempSync(join(tmpdir(), 'winglog-first-sync-'))
    const dbPath = join(parent, 'winglog.db')
    const sqlite = new Database(dbPath)
    sqlite.exec("create table t (v text); insert into t values ('windows row')")
    sqlite.close()
    const backupsDir = join(parent, 'backups')

    const copy = backupBeforeFirstSync(dbPath, backupsDir)!
    for (let i = 0; i < 8; i++) writeFileSync(join(backupsDir, `winglog-2020010${i}.db`), '')
    backupDatabaseOnLaunch(dbPath, backupsDir, 2)
    expect(readdirSync(backupsDir).filter((n) => n.startsWith('winglog-'))).toHaveLength(2)

    expect(existsSync(copy)).toBe(true)
    const reopened = new Database(copy, { readonly: true })
    expect(reopened.prepare('select v from t').get()).toEqual({ v: 'windows row' })
    reopened.close()
  })
})
