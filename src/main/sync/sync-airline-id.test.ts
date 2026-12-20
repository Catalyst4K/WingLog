/** Airline assignments on aircraft and flights cross sync by UUID. */
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import { createAircraft } from '../db/aircraft-repo'
import { createAirline, getAirlineIdByUuid } from '../db/airline-repo'
import { createDb, type WingLogDb } from '../db/client'
import { createFlight } from '../db/flight-repo'
import { aircraft, flight } from '../db/schema'
import { applyPulledRow, serializeChange } from './sync-engine'

/** Inside the day a peer's row time may be ahead of the clock, and later than any row made while the test runs. */
const SOON = new Date(Date.now() + 3_600_000).toISOString()

describe('airline_id and sync, across different databases', () => {
  let db: WingLogDb

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
  })

  const inAirline = (): {
    aircraftUuid: string
    flightUuid: string
    airlineId: number
    airlineUuid: string
  } => {
    const airline = createAirline(db, { name: 'Lantau Air' })
    const plane = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320', airlineId: airline.id })
    const trip = createFlight(db, { aircraftId: plane.id, depIcao: 'VHHH', arrIcao: 'RPLL' })
    return {
      airlineId: airline.id,
      airlineUuid: airline.uuid,
      aircraftUuid: db.select().from(aircraft).where(eq(aircraft.id, plane.id)).get()?.uuid as string,
      flightUuid: db.select().from(flight).where(eq(flight.id, trip.id)).get()?.uuid as string
    }
  }

  it('does not send the local airline id of an aircraft or a flight', () => {
    const { aircraftUuid, flightUuid, airlineUuid } = inAirline()

    for (const [table, uuid] of [
      ['aircraft', aircraftUuid],
      ['flight', flightUuid]
    ] as const) {
      const sent = JSON.parse(serializeChange(db, table, uuid)?.data ?? 'null') as Record<string, unknown>
      expect(sent, table).not.toHaveProperty('airlineId')
      expect(sent, table).toHaveProperty('airlineUuid', airlineUuid)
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

  it('applies the rest of a row and remembers an airline rejected for an oversized logo', () => {
    const { aircraftUuid, airlineId } = inAirline()
    const logo = 'data:image/png;base64,' + 'A'.repeat(110_000)
    const pending = {
      uuid: 'missing-airline',
      updatedAt: SOON,
      data: JSON.stringify({ name: 'New fleet', createdAt: SOON, logo })
    }
    expect(applyPulledRow(db, 'airline', pending)).toMatchObject({ ok: false })
    const peer = {
      uuid: aircraftUuid,
      updatedAt: SOON,
      data: JSON.stringify({
        registration: 'B-HSL',
        icaoType: 'A320',
        operator: 'Taken independently',
        airlineUuid: pending.uuid
      })
    }
    expect(applyPulledRow(db, 'aircraft', peer)).toMatchObject({ ok: true })
    expect(db.select().from(aircraft).where(eq(aircraft.uuid, aircraftUuid)).get()).toMatchObject({
      airlineId,
      operator: 'Taken independently'
    })
    expect(JSON.parse(serializeChange(db, 'aircraft', aircraftUuid)!.data)).toMatchObject({
      airlineUuid: pending.uuid
    })
    expect(
      applyPulledRow(db, 'airline', {
        ...pending,
        data: JSON.stringify({ name: 'New fleet', createdAt: SOON })
      })
    ).toMatchObject({ ok: true })
    const arrived = getAirlineIdByUuid(db, pending.uuid)
    expect(arrived).toBeGreaterThan(0)
    expect(db.select().from(aircraft).where(eq(aircraft.uuid, aircraftUuid)).get()?.airlineId).toBe(arrived)
  })

  it('does not let a delayed airline overwrite a newer reassignment', () => {
    const { aircraftUuid } = inAirline()
    const later = new Date(Date.parse(SOON) + 1000).toISOString()
    const replacement = createAirline(db, { name: 'Chosen airline' })
    const fields = { registration: 'B-HSL', icaoType: 'A320' }
    applyPulledRow(db, 'aircraft', {
      uuid: aircraftUuid,
      updatedAt: SOON,
      data: JSON.stringify({ ...fields, airlineUuid: 'late' })
    })
    applyPulledRow(db, 'aircraft', {
      uuid: aircraftUuid,
      updatedAt: later,
      data: JSON.stringify({
        ...fields,
        airlineUuid: replacement.uuid,
        fieldTimes: { airlineId: later }
      })
    })
    applyPulledRow(db, 'airline', {
      uuid: 'late',
      updatedAt: SOON,
      data: JSON.stringify({ name: 'Late airline', createdAt: SOON })
    })
    expect(db.select().from(aircraft).where(eq(aircraft.uuid, aircraftUuid)).get()?.airlineId).toBe(
      replacement.id
    )
  })

  it('keeps an assignment when an older build omits it and applies an explicit newer clear', () => {
    const { aircraftUuid, airlineId } = inAirline()
    const fields = { registration: 'B-HSL', icaoType: 'A320', operator: 'Legacy edit' }
    applyPulledRow(db, 'aircraft', { uuid: aircraftUuid, updatedAt: SOON, data: JSON.stringify(fields) })
    expect(db.select().from(aircraft).where(eq(aircraft.uuid, aircraftUuid)).get()?.airlineId).toBe(airlineId)
    applyPulledRow(db, 'aircraft', {
      uuid: aircraftUuid,
      updatedAt: SOON,
      data: JSON.stringify({
        ...fields,
        airlineUuid: null,
        fieldTimes: { airlineId: SOON }
      })
    })
    expect(db.select().from(aircraft).where(eq(aircraft.uuid, aircraftUuid)).get()?.airlineId).toBeNull()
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
