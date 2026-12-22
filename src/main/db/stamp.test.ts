import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { createDb, type WingLogDb } from './client'
import { aircraft, gsxRoutine } from './schema'
import { nextStamp } from './stamp'

const NOW = '2026-12-22T12:00:00.000Z'

describe('nextStamp', () => {
  let db: WingLogDb

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))
    db = createDb(':memory:').db
    migrate(db, { migrationsFolder: 'drizzle' })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** A row holding `updatedAt` as given, edited once with the stamp. An aircraft, as its time may be empty. */
  function stamped(updatedAt: string | null): string {
    db.insert(aircraft)
      .values({ uuid: 'a1', registration: 'G-ABCD', icaoType: 'A320', updatedAt })
      .onConflictDoNothing()
      .run()
    db.update(aircraft)
      .set({ updatedAt: nextStamp(aircraft.updatedAt) })
      .run()
    return db.select().from(aircraft).get()!.updatedAt!
  }

  it.each([
    ['is the clock when the row is older', '2026-12-21T09:00:00.000Z', NOW],
    [
      'is one millisecond after a row ahead of the clock',
      '2027-01-05T09:00:00.000Z',
      '2027-01-05T09:00:00.001Z'
    ],
    ['is one millisecond after a row stamped this millisecond', NOW, '2026-12-22T12:00:00.001Z'],
    ['is the clock for a row with no time', null, NOW],
    ["is the clock over an older time in SQLite's form", '2026-09-01 16:50:31', NOW],
    ["reads a later time in SQLite's form", '2027-09-01 16:50:31', '2027-09-01T16:50:31.001Z'],
    ['is the clock for a time that is not one', 'yesterday', NOW],
    ['carries into the next year', '2027-12-31T23:59:59.999Z', '2028-01-01T00:00:00.000Z']
  ])('%s', (_name, from, expected) => {
    expect(stamped(from)).toBe(expected)
  })

  it('gives ten edits ten times, each later than the one before, with the clock stopped', () => {
    const times = Array.from({ length: 10 }, () => stamped(null))

    expect(times).toEqual([...new Set(times)].sort())
    expect(times[9]).toBe('2026-12-22T12:00:00.009Z')
  })

  it('gives each row of one statement its own, from its own time', () => {
    db.insert(gsxRoutine)
      .values([
        { uuid: 'old', kind: 'routine', data: '{}', updatedAt: '2026-01-01T00:00:00.000Z' },
        { uuid: 'ahead', kind: 'routine', data: '{}', updatedAt: '2027-01-01T00:00:00.000Z' }
      ])
      .run()

    db.update(gsxRoutine)
      .set({ updatedAt: nextStamp(gsxRoutine.updatedAt) })
      .run()

    expect(
      db
        .select()
        .from(gsxRoutine)
        .all()
        .map((row) => row.updatedAt)
    ).toEqual([NOW, '2027-01-01T00:00:00.001Z'])
  })
})
