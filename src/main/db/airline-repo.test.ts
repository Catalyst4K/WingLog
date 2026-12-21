/**
 * The airline repo (winglog-backend's docs/plans/virtual-airline.md, step 1): making and editing airlines, the sync lookups, deleting one
 * with decision 3's choice for its aircraft, and matching the airline a file names.
 */
import { and, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createAircraft,
  getAircraftById,
  replaceAircraft,
  retireAircraft,
  updateAircraft
} from './aircraft-repo'
import {
  airlinesById,
  createAirline,
  deleteAirline,
  findAirlineByReference,
  getAirlineById,
  getAirlineIdByUuid,
  getAirlineUuidById,
  getLiveAirlineById,
  listAirlines,
  updateAirline
} from './airline-repo'
import { createDb, type WingLogDb } from './client'
import { createFlight } from './flight-repo'
import { createScheduledFlight, listScheduledFlights } from './scheduled-flight-repo'
import { aircraft, scheduledFlight } from './schema'

describe('airline repo', () => {
  let db: WingLogDb
  let sqlite: Database.Database

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    sqlite = created.sqlite
  })

  const lantau = (): ReturnType<typeof createAirline> =>
    createAirline(db, { name: 'Lantau Air', icao: 'LTX', iata: 'Q7', callsign: 'LANTAU', colour: '#1f6feb' })
  const plane = (registration: string, airlineId: number | null = null): ReturnType<typeof createAircraft> =>
    createAircraft(db, { registration, icaoType: 'A320', airlineId })

  describe('making and reading', () => {
    it('writes a row with its own uuid and one time for made and changed, and reads it back', () => {
      const made = lantau()

      expect(made).toMatchObject({
        name: 'Lantau Air',
        icao: 'LTX',
        iata: 'Q7',
        callsign: 'LANTAU',
        colour: '#1f6feb',
        hubIcao: null,
        logo: null,
        deletedAt: null
      })
      expect(made.uuid).toMatch(/^[0-9a-f-]{36}$/)
      expect(Number.isNaN(Date.parse(made.createdAt))).toBe(false)
      expect(getAirlineById(db, made.id)).toEqual(made)
    })

    it('gives two airlines different uuids and lists them in the order they were made', () => {
      const first = lantau()
      const second = createAirline(db, { name: 'Kestrel Atlantic' })

      expect(first.uuid).not.toBe(second.uuid)
      expect(listAirlines(db).map((a) => a.name)).toEqual(['Lantau Air', 'Kestrel Atlantic'])
    })

    it('finds an airline by its uuid, and its uuid by its id', () => {
      const made = lantau()

      expect(getAirlineIdByUuid(db, made.uuid)).toBe(made.id)
      expect(getAirlineUuidById(db, made.id)).toBe(made.uuid)
      expect(getAirlineIdByUuid(db, 'nobody')).toBeUndefined()
      expect(getAirlineUuidById(db, 999)).toBeUndefined()
    })

    it('counts the change for sync: one entry per airline, replaced by each edit', () => {
      const made = lantau()
      updateAirline(db, { id: made.id, name: 'Lantau Air Ltd' })

      const entries = sqlite.prepare("SELECT uuid FROM sync_change WHERE table_name = 'airline'").all() as {
        uuid: string
      }[]
      expect(entries).toEqual([{ uuid: made.uuid }])
    })
  })

  describe('updateAirline', () => {
    it('changes only the fields given and moves the changed time, never the made time', async () => {
      const made = lantau()
      const before = sqlite.prepare('SELECT updated_at FROM airline WHERE id = ?').get(made.id) as {
        updated_at: string
      }
      await new Promise((resolve) => setTimeout(resolve, 5))

      const edited = updateAirline(db, { id: made.id, callsign: 'LANTAU AIR', hubIcao: 'VHHH' })

      expect(edited).toMatchObject({ name: 'Lantau Air', callsign: 'LANTAU AIR', hubIcao: 'VHHH' })
      expect(edited?.createdAt).toBe(made.createdAt)
      const after = sqlite.prepare('SELECT updated_at FROM airline WHERE id = ?').get(made.id) as {
        updated_at: string
      }
      expect(after.updated_at > before.updated_at).toBe(true)
    })

    it('clears a field that is given as null', () => {
      const made = lantau()

      expect(updateAirline(db, { id: made.id, logo: null, colour: null })).toMatchObject({
        logo: null,
        colour: null
      })
    })

    it('does nothing to an airline that is missing or deleted', () => {
      const made = lantau()
      deleteAirline(db, made.id, { keepAircraftActive: true })

      expect(updateAirline(db, { id: 999, name: 'X' })).toBeUndefined()
      expect(updateAirline(db, { id: made.id, name: 'Renamed' })).toBeUndefined()
      expect(getAirlineById(db, made.id)?.name).toBe('Lantau Air')
    })
  })

  describe('an aircraft in an airline', () => {
    it('is put there on creation, moved by an edit, and back to personal by an edit to null', () => {
      const made = lantau()
      const other = createAirline(db, { name: 'Kestrel Atlantic' })
      const first = plane('B-HSL', made.id)
      expect(first.airlineId).toBe(made.id)

      expect(updateAircraft(db, { id: first.id, airlineId: other.id })?.airlineId).toBe(other.id)
      expect(updateAircraft(db, { id: first.id, airlineId: null })?.airlineId).toBeNull()
    })

    it('keeps its airline through an edit that does not mention one', () => {
      const made = lantau()
      const first = plane('B-HSL', made.id)

      expect(updateAircraft(db, { id: first.id, operator: 'Lantau Air' })?.airlineId).toBe(made.id)
    })

    it('refuses an airline that does not exist or is deleted, on creation and on an edit', () => {
      const made = lantau()
      const planeInAirline = plane('B-HSL', made.id)
      deleteAirline(db, made.id, { keepAircraftActive: true })

      expect(() => plane('B-HSM', 999)).toThrow('Airline 999 not found')
      expect(() => plane('B-HSN', made.id)).toThrow(`Airline ${made.id} not found`)
      expect(() => updateAircraft(db, { id: planeInAirline.id, airlineId: made.id })).toThrow(
        `Airline ${made.id} not found`
      )
    })
  })

  describe('deleteAirline (decision 3)', () => {
    const setUp = (): { made: ReturnType<typeof lantau>; active: number; retiredAlready: number } => {
      const made = lantau()
      const active = plane('B-HSL', made.id)
      const retiredAlready = plane('B-HSM', made.id)
      retireAircraft(db, retiredAlready.id)
      return { made, active: active.id, retiredAlready: retiredAlready.id }
    }

    it('tombstones the airline and moves its aircraft to personal, retired by default', () => {
      const { made, active } = setUp()

      deleteAirline(db, made.id, { keepAircraftActive: false })

      expect(getAirlineById(db, made.id)?.deletedAt).not.toBeNull()
      expect(listAirlines(db)).toEqual([])
      expect(getLiveAirlineById(db, made.id)).toBeUndefined()
      const moved = getAircraftById(db, active)
      expect(moved?.airlineId).toBeNull()
      expect(moved?.retiredAt).not.toBeNull()
    })

    it('keeps its aircraft active on personal when the pilot says so', () => {
      const { made, active } = setUp()

      deleteAirline(db, made.id, { keepAircraftActive: true })

      const moved = getAircraftById(db, active)
      expect(moved?.airlineId).toBeNull()
      expect(moved?.retiredAt).toBeNull()
    })

    it('leaves the time an already retired aircraft was retired, and an aircraft that was replaced stays replaced', () => {
      const { made, retiredAlready } = setUp()
      const before = getAircraftById(db, retiredAlready)?.retiredAt
      const replaced = plane('B-HSN', made.id)
      const successor = plane('B-HSO', made.id)
      replaceAircraft(db, { retiredId: replaced.id, replacementId: successor.id })

      deleteAirline(db, made.id, { keepAircraftActive: false })

      expect(getAircraftById(db, retiredAlready)?.retiredAt).toBe(before)
      expect(getAircraftById(db, replaced.id)).toMatchObject({
        airlineId: null,
        retiredAt: null,
        replacedByAircraftId: successor.id
      })
    })

    it("deletes its aircraft's scheduled flights, and not another airline's", () => {
      const { made, active } = setUp()
      const other = createAirline(db, { name: 'Kestrel Atlantic' })
      const otherPlane = plane('B-KAA', other.id)
      const mine = createScheduledFlight(db, {
        aircraftId: active,
        depIcao: 'VHHH',
        arrIcao: 'RPLL',
        scheduledOutUtc: '2026-12-21T08:00:00.000Z'
      })
      createScheduledFlight(db, {
        aircraftId: otherPlane.id,
        depIcao: 'EGLL',
        arrIcao: 'EGCC',
        scheduledOutUtc: '2026-12-21T09:00:00.000Z'
      })

      deleteAirline(db, made.id, { keepAircraftActive: true })

      expect(listScheduledFlights(db).map((s) => s.aircraftId)).toEqual([otherPlane.id])
      expect(
        db.select().from(scheduledFlight).where(eq(scheduledFlight.id, mine.id)).get()?.deletedAt
      ).not.toBeNull()
    })

    it('keeps the airline on its flights, which still name it from the deleted row', () => {
      const { made, active } = setUp()
      const flown = createFlight(db, { aircraftId: active, depIcao: 'VHHH', arrIcao: 'RPLL' })
      expect(flown.airlineId).toBe(made.id)

      deleteAirline(db, made.id, { keepAircraftActive: false })

      const row = sqlite.prepare('SELECT airline_id FROM flight WHERE id = ?').get(flown.id) as {
        airline_id: number
      }
      expect(row.airline_id).toBe(made.id)
      expect(airlinesById(db).get(made.id)?.name).toBe('Lantau Air')
    })

    it('times the aircraft changes, so moving back to personal reaches the other computers', () => {
      const { made, active } = setUp()

      deleteAirline(db, made.id, { keepAircraftActive: false })

      const row = sqlite.prepare('SELECT field_times FROM aircraft WHERE id = ?').get(active) as {
        field_times: string
      }
      const times = JSON.parse(row.field_times) as Record<string, string>
      expect(Object.keys(times)).toEqual(expect.arrayContaining(['airlineId', 'retiredAt']))
    })

    it('leaves a deleted aircraft as it was', () => {
      const made = lantau()
      const gone = plane('B-HSL', made.id)
      sqlite
        .prepare('UPDATE aircraft SET deleted_at = ?, updated_at = ? WHERE id = ?')
        .run('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', gone.id)

      deleteAirline(db, made.id, { keepAircraftActive: false })

      const row = db.select().from(aircraft).where(eq(aircraft.id, gone.id)).get()
      expect(row).toMatchObject({ airlineId: made.id, updatedAt: '2026-01-01T00:00:00.000Z' })
    })

    it('does all of it or none: a failure part-way leaves the airline, its aircraft and its schedule as they were', () => {
      const { made, active } = setUp()
      createScheduledFlight(db, {
        aircraftId: active,
        depIcao: 'VHHH',
        arrIcao: 'RPLL',
        scheduledOutUtc: '2026-12-21T08:00:00.000Z'
      })
      // The last step, putting the aircraft back on personal, fails.
      sqlite.exec(
        "CREATE TRIGGER fail_airline_clear BEFORE UPDATE OF airline_id ON aircraft BEGIN SELECT RAISE(ABORT, 'no'); END"
      )

      expect(() => deleteAirline(db, made.id, { keepAircraftActive: false })).toThrow('no')

      expect(getLiveAirlineById(db, made.id)).toBeDefined()
      expect(getAircraftById(db, active)).toMatchObject({ airlineId: made.id, retiredAt: null })
      expect(listScheduledFlights(db)).toHaveLength(1)
    })

    it('refuses an airline that is missing or already deleted', () => {
      const made = lantau()
      deleteAirline(db, made.id, { keepAircraftActive: true })

      expect(() => deleteAirline(db, made.id, { keepAircraftActive: true })).toThrow(
        `Airline ${made.id} not found`
      )
      expect(() => deleteAirline(db, 999, { keepAircraftActive: true })).toThrow('Airline 999 not found')
    })

    it('does not touch the aircraft of another airline', () => {
      const { made } = setUp()
      const other = createAirline(db, { name: 'Kestrel Atlantic' })
      const stays = plane('B-KAA', other.id)

      deleteAirline(db, made.id, { keepAircraftActive: false })

      expect(getAircraftById(db, stays.id)).toMatchObject({ airlineId: other.id, retiredAt: null })
      expect(
        db
          .select()
          .from(aircraft)
          .where(and(eq(aircraft.airlineId, other.id)))
          .all()
      ).toHaveLength(1)
    })
  })

  describe('findAirlineByReference', () => {
    it('matches by name, ignoring case and spaces at the ends', () => {
      const made = lantau()

      expect(findAirlineByReference(db, { name: '  lantau AIR ', icao: null })).toBe(made.id)
    })

    it('matches by ICAO when the name matches nothing and exactly one airline has the code', () => {
      const made = lantau()

      expect(findAirlineByReference(db, { name: 'Other name', icao: 'ltx' })).toBe(made.id)
    })

    it('is the personal fleet when two airlines share the code and the name matches neither', () => {
      createAirline(db, { name: 'One', icao: 'ABC' })
      createAirline(db, { name: 'Two', icao: 'ABC' })

      expect(findAirlineByReference(db, { name: 'Three', icao: 'ABC' })).toBeNull()
    })

    it('is the personal fleet for no reference, an unknown airline, or a deleted one, and makes none', () => {
      const made = lantau()
      deleteAirline(db, made.id, { keepAircraftActive: true })

      expect(findAirlineByReference(db, { name: null, icao: null })).toBeNull()
      expect(findAirlineByReference(db, { name: 'Lantau Air', icao: 'LTX' })).toBeNull()
      expect(findAirlineByReference(db, { name: 'Nowhere Air', icao: 'NWA' })).toBeNull()
      expect(listAirlines(db)).toEqual([])
    })
  })
})
