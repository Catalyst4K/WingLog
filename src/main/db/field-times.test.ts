/**
 * The triggers of migrations 0051 and 0053 that time each field as it changes (drizzle/0051_field_times.sql, 0053_virtual_airline_sync.sql). The
 * guard here is what notices a later migration that recreates a table (which drops its triggers without a word) or adds a column the triggers
 * do not list.
 */
import type Database from 'better-sqlite3'
import { getTableColumns } from 'drizzle-orm'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAircraft, fillMissingOperatorIcao, updateAircraft } from './aircraft-repo'
import { createAirline } from './airline-repo'
import { createDb, type WingLogDb } from './client'
import { fieldUnits, type MergedTable } from './field-units'
import { completeFlight, createFlight, createHistoricalFlight, startFlight } from './flight-repo'
import { createScheduledFlight, updateScheduledFlight } from './scheduled-flight-repo'
import { aircraft, flight, landing, scheduledFlight } from './schema'

const CREATED = '2026-11-01T09:00:00.000Z'
const EDITED = '2026-11-02T09:00:00.000Z'
const TABLES = [
  ['aircraft', aircraft],
  ['flight', flight],
  ['landing', landing],
  ['scheduled_flight', scheduledFlight]
] as const

describe('field times', () => {
  let db: WingLogDb
  let sqlite: Database.Database

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    sqlite = created.sqlite
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(CREATED))
  })
  afterEach(() => vi.useRealTimers())

  const times = (table: MergedTable, id: number): Record<string, string> => {
    const target = table as typeof aircraft
    const row = db.select({ fieldTimes: target.fieldTimes }).from(target).where(eq(target.id, id)).get()
    return JSON.parse(row?.fieldTimes ?? 'null')
  }

  it.each(TABLES)('has a trigger on insert and on update for %s that names every unit', (name, table) => {
    const columns = getTableColumns(table)
    for (const kind of ['insert', 'update']) {
      const trigger = sqlite
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?")
        .get(`field_times_${name}_${kind}`) as { sql: string } | undefined
      for (const [unit, properties] of Object.entries(fieldUnits(table, name))) {
        expect(trigger?.sql, `${name} ${kind}: ${unit}`).toContain(`'${unit}'`)
        for (const property of properties) {
          const column = columns[property as keyof typeof columns].name
          expect(trigger?.sql, `${name} ${kind}: ${column}`).toContain(`NEW.\`${column}\``)
        }
      }
    }
  })

  it('times the filled units of a new row, and none of the empty ones', () => {
    const { id } = createAircraft(db, { registration: 'G-TEST', icaoType: 'A35K' })

    expect(times(aircraft, id)).toEqual({ registration: CREATED, icaoType: CREATED })
  })

  it('times only the units a write changes, one time for the columns of a unit', () => {
    const { id } = createAircraft(db, { registration: 'G-TEST', icaoType: 'A35K' })
    vi.setSystemTime(new Date(EDITED))

    updateAircraft(db, {
      id,
      registration: 'G-TEST',
      icaoType: 'A35K',
      planespottersPhotoUrl: 'https://example.com/a.jpg'
    })

    expect(times(aircraft, id)).toEqual({
      registration: CREATED,
      icaoType: CREATED,
      planespotters: EDITED
    })
  })

  it('times a field that is cleared', () => {
    const { id } = createAircraft(db, { registration: 'G-TEST', icaoType: 'A35K', operator: 'Test Air' })
    vi.setSystemTime(new Date(EDITED))

    updateAircraft(db, { id, registration: 'G-TEST', icaoType: 'A35K', operator: null })

    expect(times(aircraft, id).operator).toBe(EDITED)
  })

  it('times nothing for a write that does not stamp the row (the airline ICAO fill)', () => {
    const { id } = createAircraft(db, { registration: 'G-TEST', icaoType: 'A35K' })
    vi.setSystemTime(new Date(EDITED))

    expect(fillMissingOperatorIcao(db, id, 'BAW')).toBe(true)

    expect(times(aircraft, id).operatorIcao).toBeUndefined()
  })

  it('gives an imported aircraft and flight no times, so they only fill what another computer lacks', () => {
    const plane = createAircraft(db, { registration: 'G-TEST', icaoType: 'A35K' }, { fillsGapsOnly: true })
    const trip = createHistoricalFlight(db, {
      aircraftId: plane.id,
      depIcao: 'EGLL',
      arrIcao: 'VHHH',
      flightNumber: null,
      actualOutUtc: '2026-10-01T12:00:00Z',
      actualInUtc: '2026-10-01T21:00:00Z'
    })

    expect(times(aircraft, plane.id)).toEqual({})
    expect(times(flight, trip.id)).toEqual({})
  })

  it('stamps the aircraft, airport and time, when a flight is completed, so the airport syncs', () => {
    const { id } = createAircraft(db, { registration: 'G-TEST', icaoType: 'A35K' })
    const trip = createFlight(db, { aircraftId: id, depIcao: 'EGLL', arrIcao: 'VHHH' })
    startFlight(db, trip.id, 1, 'test')
    vi.setSystemTime(new Date(EDITED))

    completeFlight(db, trip.id, 1)

    const row = db.select().from(aircraft).where(eq(aircraft.id, id)).get()
    expect(row).toMatchObject({ currentIcao: 'VHHH', updatedAt: EDITED })
    expect(times(aircraft, id).currentIcao).toBe(EDITED)
  })

  it('times the airline an aircraft is put in, and its move back to personal (so that reaches the other computers)', () => {
    const airline = createAirline(db, { name: 'Lantau Air' })
    const { id } = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320', airlineId: airline.id })
    expect(times(aircraft, id)).toEqual({ registration: CREATED, icaoType: CREATED, airlineId: CREATED })
    vi.setSystemTime(new Date(EDITED))

    updateAircraft(db, { id, airlineId: null })

    expect(times(aircraft, id).airlineId).toBe(EDITED)
    expect(times(aircraft, id).registration).toBe(CREATED)
  })

  it('times the airline a flight is flown for, and none for a personal one', () => {
    const airline = createAirline(db, { name: 'Lantau Air' })
    const inAirline = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320', airlineId: airline.id })
    const personal = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })

    const flown = createFlight(db, { aircraftId: inAirline.id, depIcao: 'VHHH', arrIcao: 'RPLL' })
    const own = createFlight(db, { aircraftId: personal.id, depIcao: 'EGLL', arrIcao: 'EGCC' })

    expect(times(flight, flown.id).airlineId).toBe(CREATED)
    expect(times(flight, own.id)).not.toHaveProperty('airlineId')
  })

  it("times a scheduled flight by field, so a later edit of one field leaves the others' times", () => {
    const { id } = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320' })
    const made = createScheduledFlight(db, {
      aircraftId: id,
      depIcao: 'VHHH',
      arrIcao: 'RPLL',
      scheduledOutUtc: '2026-12-21T08:00:00.000Z'
    })
    expect(times(scheduledFlight, made.id)).toEqual({
      aircraftId: CREATED,
      depIcao: CREATED,
      arrIcao: CREATED,
      scheduledOutUtc: CREATED
    })
    vi.setSystemTime(new Date(EDITED))

    updateScheduledFlight(db, { id: made.id, arrIcao: 'VMMC' })

    expect(times(scheduledFlight, made.id)).toEqual({
      aircraftId: CREATED,
      depIcao: CREATED,
      arrIcao: EDITED,
      scheduledOutUtc: CREATED
    })
  })
})
