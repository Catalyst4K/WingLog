/**
 * A scheduled flight merges field by field (winglog-backend's docs/plans/virtual-airline.md, "The plan check", finding 4): what step 1 puts
 * in place for step 2's sync is that its units are known to the merge, so a delete made on one computer is not undone by a later edit of
 * another field on another.
 */
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import { createAircraft } from './aircraft-repo'
import { createDb, type WingLogDb } from './client'
import { mergeUpsert } from './merge-upsert'
import { scheduledFlight } from './schema'

const T1 = '2026-12-20T10:00:00.000Z'
const T2 = '2026-12-20T11:00:00.000Z'
const T3 = '2026-12-20T12:00:00.000Z'

describe('mergeUpsert on a scheduled flight', () => {
  let db: WingLogDb
  let aircraftId: number

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    aircraftId = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320' }).id
    db.insert(scheduledFlight)
      .values({
        uuid: 's-1',
        aircraftId,
        depIcao: 'VHHH',
        arrIcao: 'RPLL',
        scheduledOutUtc: '2026-12-21T08:00:00.000Z',
        createdAt: T1,
        updatedAt: T1,
        fieldTimes: JSON.stringify({ aircraftId: T1, depIcao: T1, arrIcao: T1, scheduledOutUtc: T1 })
      })
      .run()
  })

  const row = (): typeof scheduledFlight.$inferSelect =>
    db
      .select()
      .from(scheduledFlight)
      .where(eq(scheduledFlight.uuid, 's-1'))
      .get() as typeof scheduledFlight.$inferSelect

  it('keeps a delete that came from the sim PC when a later edit of another field arrives', () => {
    // The sim PC deleted the row at T2.
    mergeUpsert(db, scheduledFlight, {
      uuid: 's-1',
      aircraftId,
      depIcao: 'VHHH',
      arrIcao: 'RPLL',
      scheduledOutUtc: '2026-12-21T08:00:00.000Z',
      deletedAt: T2,
      updatedAt: T2,
      fieldTimes: { aircraftId: T1, depIcao: T1, arrIcao: T1, scheduledOutUtc: T1, deletedAt: T2 }
    })

    // The Mac, which never saw the delete, changed the arrival at T3.
    mergeUpsert(db, scheduledFlight, {
      uuid: 's-1',
      aircraftId,
      depIcao: 'VHHH',
      arrIcao: 'VMMC',
      scheduledOutUtc: '2026-12-21T08:00:00.000Z',
      updatedAt: T3,
      fieldTimes: { aircraftId: T1, depIcao: T1, arrIcao: T3, scheduledOutUtc: T1 }
    })

    expect(row()).toMatchObject({ arrIcao: 'VMMC', deletedAt: T2 })
  })

  it('takes each field from the copy that changed it later', () => {
    mergeUpsert(db, scheduledFlight, {
      uuid: 's-1',
      aircraftId,
      depIcao: 'VMMC',
      arrIcao: 'RPLL',
      scheduledOutUtc: '2026-12-21T08:00:00.000Z',
      updatedAt: T2,
      fieldTimes: { aircraftId: T1, depIcao: T2, arrIcao: T1, scheduledOutUtc: T1 }
    })
    mergeUpsert(db, scheduledFlight, {
      uuid: 's-1',
      aircraftId,
      depIcao: 'VHHH',
      arrIcao: 'RPLL',
      scheduledOutUtc: '2026-12-21T09:00:00.000Z',
      updatedAt: T3,
      fieldTimes: { aircraftId: T1, depIcao: T1, arrIcao: T1, scheduledOutUtc: T3 }
    })

    expect(row()).toMatchObject({ depIcao: 'VMMC', scheduledOutUtc: '2026-12-21T09:00:00.000Z' })
  })
})
