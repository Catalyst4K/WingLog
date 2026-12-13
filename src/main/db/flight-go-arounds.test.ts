/**
 * Go-arounds saved on a flight (winglog-backend's docs/plans/approach-phase.md, step 3): the repo functions, the rule that a whole-row write from
 * another computer never takes one away, and the trip through sync to a second database.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { eq } from 'drizzle-orm'
import { parseGoArounds, serializeGoArounds, type SavedGoAround } from '@shared/go-arounds'
import { applyPulledRow, serializeChange } from '../sync/sync-engine'
import { createAircraft } from './aircraft-repo'
import { createDb, type WingLogDb } from './client'
import { addGoAround, listGoArounds } from './flight-go-arounds-repo'
import { createFlight, getFlight, upsertFlightByUuid } from './flight-repo'
import { flight } from './schema'

const A: SavedGoAround = { atUtc: '2026-11-21T12:56:32.000Z', kind: 'approach', icao: 'ZJSY' }
const B: SavedGoAround = { atUtc: '2026-11-21T13:20:00.000Z', kind: 'afterTouchdown', icao: null }

/** @returns A fresh migrated database. */
function freshDb(): WingLogDb {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  return db
}

describe('go-arounds on a flight', () => {
  let db: WingLogDb
  let flightId: number

  beforeEach(() => {
    db = freshDb()
    const aircraftId = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' }).id
    const created = createFlight(db, { aircraftId, depIcao: 'VHHH', arrIcao: 'ZJSY' })
    flightId = created.id
  })

  it('starts with none, saves one and reads it back', () => {
    expect(getFlight(db, flightId)?.goAroundsJson).toBeNull()
    expect(listGoArounds(db, flightId)).toEqual([])
    addGoAround(db, flightId, A)
    expect(listGoArounds(db, flightId)).toEqual([A])
    expect(parseGoArounds(getFlight(db, flightId)?.goAroundsJson)).toEqual([A])
  })

  it('keeps them oldest first, and the same one once', () => {
    addGoAround(db, flightId, B)
    addGoAround(db, flightId, A)
    addGoAround(db, flightId, A)
    expect(listGoArounds(db, flightId)).toEqual([A, B])
  })

  it('marks the row changed when one is added, so it syncs, and not when it was there already', () => {
    const before = db.select().from(flight).where(eq(flight.id, flightId)).get()!.updatedAt
    addGoAround(db, flightId, A)
    const after = db.select().from(flight).where(eq(flight.id, flightId)).get()!.updatedAt
    expect(after).not.toBe(before)
    addGoAround(db, flightId, A)
    expect(db.select().from(flight).where(eq(flight.id, flightId)).get()!.updatedAt).toBe(after)
  })

  it('does nothing for a flight that is not there', () => {
    expect(() => addGoAround(db, 9999, A)).not.toThrow()
    expect(listGoArounds(db, 9999)).toEqual([])
  })

  it('reads a malformed saved value as none, never as an error', () => {
    db.update(flight).set({ goAroundsJson: '{broken' }).where(eq(flight.id, flightId)).run()
    expect(listGoArounds(db, flightId)).toEqual([])
    addGoAround(db, flightId, A)
    expect(listGoArounds(db, flightId)).toEqual([A])
  })
})

describe('a whole-row write of the flight from another computer', () => {
  let db: WingLogDb
  let uuid: string

  beforeEach(() => {
    db = freshDb()
    const aircraftId = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' }).id
    const created = createFlight(db, { aircraftId, depIcao: 'VHHH', arrIcao: 'ZJSY' })
    uuid = db.select().from(flight).where(eq(flight.id, created.id)).get()!.uuid as string
    addGoAround(db, created.id, A)
  })

  /** The flight row as another computer holds it, with its own time and go-arounds. */
  const incoming = (
    updatedAt: string,
    goAroundsJson: string | null
  ): Parameters<typeof upsertFlightByUuid>[1] => {
    const local = db.select().from(flight).where(eq(flight.uuid, uuid)).get()!
    const row: Partial<typeof local> = { ...local }
    delete row.id
    return { ...row, uuid, updatedAt, goAroundsJson } as Parameters<typeof upsertFlightByUuid>[1]
  }

  it('does not wipe a go-around the sim PC saved, even when it is newer and has none', () => {
    expect(upsertFlightByUuid(db, incoming(new Date(Date.now() + 60_000).toISOString(), null))).toEqual({
      applied: false,
      restamped: true
    })
    expect(listGoArounds(db, getFlightId())).toEqual([A])
  })

  it('adds the go-arounds it has, and keeps both', () => {
    upsertFlightByUuid(db, incoming(new Date(Date.now() + 60_000).toISOString(), serializeGoArounds([B])))
    expect(listGoArounds(db, getFlightId())).toEqual([A, B])
  })

  it('moves the row on to a time later than the incoming one when it kept a go-around, even when this clock is behind theirs, so the other computer accepts it back', () => {
    const theirs = new Date(Date.now() + 60_000).toISOString()
    upsertFlightByUuid(db, incoming(theirs, null))
    const row = db.select().from(flight).where(eq(flight.uuid, uuid)).get()!
    expect(Date.parse(row.updatedAt as string)).toBe(Date.parse(theirs) + 1)
  })

  it('moves the row on to now when this clock is ahead of the incoming time', () => {
    const theirs = new Date(Date.now() - 3_600_000).toISOString()
    // The local row is older than theirs for it to apply: set it back first.
    db.update(flight)
      .set({ updatedAt: new Date(Date.now() - 7_200_000).toISOString() })
      .where(eq(flight.uuid, uuid))
      .run()
    upsertFlightByUuid(db, incoming(theirs, null))
    const stamped = Date.parse(
      db.select().from(flight).where(eq(flight.uuid, uuid)).get()!.updatedAt as string
    )
    expect(stamped).toBeGreaterThan(Date.parse(theirs))
    expect(stamped).toBeLessThanOrEqual(Date.now())
  })

  it('leaves the time alone when nothing was kept', () => {
    const theirs = new Date(Date.now() + 60_000).toISOString()
    upsertFlightByUuid(db, incoming(theirs, serializeGoArounds([A])))
    expect(db.select().from(flight).where(eq(flight.uuid, uuid)).get()!.updatedAt).toBe(theirs)
  })

  it('takes nothing from an older write that lacks it, and stamps the row so the writer gets it', () => {
    expect(upsertFlightByUuid(db, incoming('2020-01-01T00:00:00.000Z', null))).toEqual({
      applied: false,
      restamped: true
    })
    expect(listGoArounds(db, getFlightId())).toEqual([A])
  })

  /** @returns The flight's local id. */
  function getFlightId(): number {
    return db.select().from(flight).where(eq(flight.uuid, uuid)).get()!.id
  }
})

describe('go-arounds through sync', () => {
  it('travel with the flight row to a second computer, and a malformed value there reads as none', () => {
    const sim = freshDb()
    const aircraftId = createAircraft(sim, { registration: 'G-ABCD', icaoType: 'A320' }).id
    const created = createFlight(sim, { aircraftId, depIcao: 'VHHH', arrIcao: 'ZJSY' })
    addGoAround(sim, created.id, A)
    addGoAround(sim, created.id, B)
    const flightUuid = sim.select().from(flight).where(eq(flight.id, created.id)).get()!.uuid as string
    const aircraftUuid = JSON.parse(serializeChange(sim, 'flight', flightUuid)!.data).aircraftUuid as string

    const mac = freshDb()
    const aircraftRow = serializeChange(sim, 'aircraft', aircraftUuid)!
    expect(applyPulledRow(mac, 'aircraft', aircraftRow).ok).toBe(true)
    const row = serializeChange(sim, 'flight', flightUuid)!
    expect(JSON.parse(row.data).goAroundsJson).toBe(serializeGoArounds([A, B]))
    expect(applyPulledRow(mac, 'flight', row).ok).toBe(true)
    const macFlightId = mac.select().from(flight).where(eq(flight.uuid, flightUuid)).get()!.id
    expect(listGoArounds(mac, macFlightId)).toEqual([A, B])

    const broken = {
      ...row,
      updatedAt: new Date(Date.now() + 120_000).toISOString(),
      data: JSON.stringify({ ...JSON.parse(row.data), goAroundsJson: 'not a list' })
    }
    expect(applyPulledRow(mac, 'flight', broken).ok).toBe(true)
    // The two it already had are kept; the junk adds nothing.
    expect(listGoArounds(mac, macFlightId)).toEqual([A, B])
  })

  it('a row from an older build with no such field leaves the saved go-arounds alone', () => {
    const sim = freshDb()
    const aircraftId = createAircraft(sim, { registration: 'G-ABCD', icaoType: 'A320' }).id
    const created = createFlight(sim, { aircraftId, depIcao: 'VHHH', arrIcao: 'ZJSY' })
    addGoAround(sim, created.id, A)
    const flightUuid = sim.select().from(flight).where(eq(flight.id, created.id)).get()!.uuid as string
    const row = serializeChange(sim, 'flight', flightUuid)!
    const data = JSON.parse(row.data)
    delete data.goAroundsJson
    const older = {
      ...row,
      updatedAt: new Date(Date.now() + 120_000).toISOString(),
      data: JSON.stringify(data)
    }
    expect(applyPulledRow(sim, 'flight', older).ok).toBe(true)
    expect(listGoArounds(sim, created.id)).toEqual([A])
  })
})
