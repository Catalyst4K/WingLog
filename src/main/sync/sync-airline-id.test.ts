/**
 * What step 1 of winglog-backend's docs/plans/virtual-airline.md keeps true until step 2 sends the airline by uuid: `airline_id` is a local
 * number, so it never leaves this computer in a sync row, and a row pulled from elsewhere never writes one.
 */
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import { createAircraft } from '../db/aircraft-repo'
import { createAirline } from '../db/airline-repo'
import { createDb, type WingLogDb } from '../db/client'
import { createFlight } from '../db/flight-repo'
import { aircraft, flight } from '../db/schema'
import { applyPulledRow, serializeChange } from './sync-engine'

/** Inside the day a peer's row time may be ahead of the clock, and later than any row made while the test runs. */
const SOON = new Date(Date.now() + 3_600_000).toISOString()

describe('airline_id and sync, before the airline travels by uuid', () => {
  let db: WingLogDb

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
  })

  const inAirline = (): { aircraftUuid: string; flightUuid: string; airlineId: number } => {
    const airline = createAirline(db, { name: 'Lantau Air' })
    const plane = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320', airlineId: airline.id })
    const trip = createFlight(db, { aircraftId: plane.id, depIcao: 'VHHH', arrIcao: 'RPLL' })
    return {
      airlineId: airline.id,
      aircraftUuid: db.select().from(aircraft).where(eq(aircraft.id, plane.id)).get()?.uuid as string,
      flightUuid: db.select().from(flight).where(eq(flight.id, trip.id)).get()?.uuid as string
    }
  }

  it('does not send the local airline id of an aircraft or a flight', () => {
    const { aircraftUuid, flightUuid } = inAirline()

    for (const [table, uuid] of [
      ['aircraft', aircraftUuid],
      ['flight', flightUuid]
    ] as const) {
      const sent = JSON.parse(serializeChange(db, table, uuid)?.data ?? 'null') as Record<string, unknown>
      expect(sent, table).not.toHaveProperty('airlineId')
      expect(sent.fieldTimes as Record<string, string>, table).toHaveProperty('airlineId')
    }
  })

  it('keeps the airline an aircraft is in when a pulled row for it names another by id', () => {
    const { aircraftUuid, airlineId } = inAirline()

    const outcome = applyPulledRow(db, 'aircraft', {
      uuid: aircraftUuid,
      updatedAt: SOON,
      data: JSON.stringify({ registration: 'B-HSL', icaoType: 'A320', operator: 'Changed', airlineId: 99 })
    })

    expect(outcome).toMatchObject({ ok: true })
    expect(db.select().from(aircraft).where(eq(aircraft.uuid, aircraftUuid)).get()).toMatchObject({
      operator: 'Changed',
      airlineId
    })
  })

  it('never writes an airline id from a pulled row that adds an aircraft or a flight', () => {
    const outcomeAircraft = applyPulledRow(db, 'aircraft', {
      uuid: 'new-aircraft',
      updatedAt: SOON,
      data: JSON.stringify({ registration: 'G-NEW', icaoType: 'A320', airlineId: 1 })
    })
    const outcomeFlight = applyPulledRow(db, 'flight', {
      uuid: 'new-flight',
      updatedAt: SOON,
      data: JSON.stringify({
        aircraftUuid: 'new-aircraft',
        depIcao: 'EGLL',
        arrIcao: 'EGCC',
        status: 'completed',
        airlineId: 1
      })
    })

    expect(outcomeAircraft).toMatchObject({ ok: true })
    expect(outcomeFlight).toMatchObject({ ok: true })
    expect(db.select().from(aircraft).where(eq(aircraft.uuid, 'new-aircraft')).get()?.airlineId).toBeNull()
    expect(db.select().from(flight).where(eq(flight.uuid, 'new-flight')).get()?.airlineId).toBeNull()
  })
})
