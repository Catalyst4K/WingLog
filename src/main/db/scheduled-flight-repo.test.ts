/**
 * The scheduled-flight repo (winglog-backend's docs/plans/virtual-airline.md, step 1): making and editing a flight planned ahead, where it
 * is worked out from its flight (decision 6), the link Dispatch's Fly makes, and what an aircraft's life does to its scheduled flights.
 */
import { eq, getTableColumns } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createAircraft,
  deleteAircraft,
  replaceAircraft,
  retireAircraft,
  updateAircraft
} from './aircraft-repo'
import { mergeEmptyAircraft } from './aircraft-merge-repo'
import { createAirline } from './airline-repo'
import { createDb, type WingLogDb } from './client'
import {
  abandonAllPlanned,
  completeFlight,
  createFlight,
  deleteFlight,
  getFlightUuidById,
  startFlight
} from './flight-repo'
import {
  createScheduledFlight,
  deleteScheduledFlight,
  getScheduledFlightById,
  getScheduledFlightByUuid,
  linkScheduledFlightToFlight,
  listScheduledFlights,
  updateScheduledFlight
} from './scheduled-flight-repo'
import { aircraft, flight, scheduledFlight } from './schema'
import { setSetting } from './settings-repo'

describe('scheduled flight repo', () => {
  let db: WingLogDb
  let sqlite: Database.Database

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    sqlite = created.sqlite
  })

  const plane = (registration = 'B-HSL'): number => createAircraft(db, { registration, icaoType: 'A320' }).id
  const schedule = (
    aircraftId: number,
    scheduledOutUtc = '2026-12-21T08:00:00.000Z'
  ): ReturnType<typeof createScheduledFlight> =>
    createScheduledFlight(db, {
      aircraftId,
      depIcao: 'VHHH',
      arrIcao: 'RPLL',
      flightNumber: '02',
      scheduledOutUtc
    })
  /** A planned flight for the aircraft, and its uuid. */
  const planFlight = (aircraftId: number): { id: number; uuid: string } => {
    const made = createFlight(db, { aircraftId, depIcao: 'VHHH', arrIcao: 'RPLL' })
    return { id: made.id, uuid: getFlightUuidById(db, made.id) as string }
  }
  const raw = (id: number): typeof scheduledFlight.$inferSelect =>
    db
      .select()
      .from(scheduledFlight)
      .where(eq(scheduledFlight.id, id))
      .get() as typeof scheduledFlight.$inferSelect

  describe('making, reading, editing and deleting', () => {
    it('writes a row with a uuid and no flight yet, and reads it back as Fly now', () => {
      const made = schedule(plane())

      expect(made).toMatchObject({
        depIcao: 'VHHH',
        arrIcao: 'RPLL',
        flightNumber: '02',
        scheduledOutUtc: '2026-12-21T08:00:00.000Z',
        flightUuid: null,
        state: 'fly-now'
      })
      expect(made.uuid).toMatch(/^[0-9a-f-]{36}$/)
      expect(getScheduledFlightById(db, made.id)).toEqual(made)
      expect(getScheduledFlightByUuid(db, made.uuid)).toEqual(made)
    })

    it('lists soonest first, and by id for the same time', () => {
      const id = plane()
      const late = schedule(id, '2026-12-22T08:00:00.000Z')
      const early = schedule(id, '2026-12-21T08:00:00.000Z')
      const same = schedule(id, '2026-12-21T08:00:00.000Z')

      expect(listScheduledFlights(db).map((s) => s.id)).toEqual([early.id, same.id, late.id])
    })

    it('keeps a flight whose time has passed on the list (it is marked Overdue by the page, never removed)', () => {
      const old = schedule(plane(), '2020-01-01T00:00:00.000Z')

      expect(listScheduledFlights(db).map((s) => s.id)).toEqual([old.id])
    })

    it('refuses an aircraft that is missing or deleted', () => {
      const id = plane()
      deleteAircraft(db, id)

      expect(() => schedule(999)).toThrow('Aircraft 999 not found')
      expect(() => schedule(id)).toThrow(`Aircraft ${id} not found`)
    })

    it('changes only the fields given, and leaves what it is linked to', () => {
      const made = schedule(plane())

      const edited = updateScheduledFlight(db, {
        id: made.id,
        arrIcao: 'VMMC',
        scheduledOutUtc: '2026-12-21T09:30:00.000Z'
      })

      expect(edited).toMatchObject({
        depIcao: 'VHHH',
        arrIcao: 'VMMC',
        flightNumber: '02',
        scheduledOutUtc: '2026-12-21T09:30:00.000Z'
      })
    })

    it('does nothing to a scheduled flight that is missing or deleted', () => {
      const made = schedule(plane())
      deleteScheduledFlight(db, made.id)

      expect(updateScheduledFlight(db, { id: 999, arrIcao: 'VMMC' })).toBeUndefined()
      expect(updateScheduledFlight(db, { id: made.id, arrIcao: 'VMMC' })).toBeUndefined()
      expect(raw(made.id).arrIcao).toBe('RPLL')
    })

    it('deletes by a tombstone, which leaves the list and the lookups and stays in the table', () => {
      const made = schedule(plane())

      deleteScheduledFlight(db, made.id)

      expect(listScheduledFlights(db)).toEqual([])
      expect(getScheduledFlightById(db, made.id)).toBeUndefined()
      expect(getScheduledFlightByUuid(db, made.uuid)).toBeUndefined()
      expect(raw(made.id).deletedAt).not.toBeNull()
    })

    it('counts each change for sync, and times the fields it changed', () => {
      const made = schedule(plane())
      updateScheduledFlight(db, { id: made.id, arrIcao: 'VMMC' })

      const entries = sqlite
        .prepare("SELECT uuid FROM sync_change WHERE table_name = 'scheduledFlight'")
        .all() as { uuid: string }[]
      expect(entries).toEqual([{ uuid: made.uuid }])
      const times = JSON.parse(raw(made.id).fieldTimes ?? 'null') as Record<string, string>
      expect(Object.keys(times)).toEqual(
        expect.arrayContaining(['aircraftId', 'depIcao', 'arrIcao', 'flightNumber', 'scheduledOutUtc'])
      )
      expect(times).not.toHaveProperty('flightUuid')
    })
  })

  describe('where a row is, from its flight (decision 6)', () => {
    it('is Fly now with no flight, and In Dispatch once Dispatch saved a planned flight', () => {
      const id = plane()
      const made = schedule(id)
      const planned = planFlight(id)

      expect(linkScheduledFlightToFlight(db, made.uuid, planned.uuid)).toBe(true)

      expect(getScheduledFlightById(db, made.id)).toMatchObject({
        state: 'in-dispatch',
        flightUuid: planned.uuid
      })
    })

    it('is Flying once the flight is tracked', () => {
      const id = plane()
      const made = schedule(id)
      const planned = planFlight(id)
      linkScheduledFlightToFlight(db, made.uuid, planned.uuid)

      startFlight(db, planned.id, 5000, 'test')

      expect(getScheduledFlightById(db, made.id)?.state).toBe('flying')
    })

    it('is gone from the list when the flight is saved, because completing it deletes the row', () => {
      const id = plane()
      const made = schedule(id)
      const planned = planFlight(id)
      linkScheduledFlightToFlight(db, made.uuid, planned.uuid)
      startFlight(db, planned.id, 5000, 'test')

      completeFlight(db, planned.id, 3000)

      expect(listScheduledFlights(db)).toEqual([])
      expect(raw(made.id).deletedAt).not.toBeNull()
    })

    it('is hidden as flown on a computer where the flight is completed but the row is not yet deleted', () => {
      const id = plane()
      const made = schedule(id)
      const planned = planFlight(id)
      linkScheduledFlightToFlight(db, made.uuid, planned.uuid)
      sqlite.prepare("UPDATE flight SET status = 'completed' WHERE id = ?").run(planned.id)

      expect(listScheduledFlights(db)).toEqual([])
      expect(getScheduledFlightById(db, made.id)?.state).toBe('flown')
    })

    it('gets Fly now back when the plan is replaced by another (the old flight is abandoned)', () => {
      const id = plane()
      const made = schedule(id)
      linkScheduledFlightToFlight(db, made.uuid, planFlight(id).uuid)

      abandonAllPlanned(db)

      expect(getScheduledFlightById(db, made.id)?.state).toBe('fly-now')
    })

    it('gets Fly now back when the flight is cancelled or deleted, and can be linked again', () => {
      const id = plane()
      const made = schedule(id)
      const first = planFlight(id)
      linkScheduledFlightToFlight(db, made.uuid, first.uuid)

      deleteFlight(db, first.id)

      expect(getScheduledFlightById(db, made.id)).toMatchObject({ state: 'fly-now', flightUuid: first.uuid })
      const second = planFlight(id)
      expect(linkScheduledFlightToFlight(db, made.uuid, second.uuid)).toBe(true)
      expect(getScheduledFlightById(db, made.id)).toMatchObject({
        state: 'in-dispatch',
        flightUuid: second.uuid
      })
    })

    it('does not offer Fly now for a flight this computer has not received yet', () => {
      const made = schedule(plane())
      sqlite.prepare('UPDATE scheduled_flight SET flight_uuid = ? WHERE id = ?').run('not-here-yet', made.id)

      expect(getScheduledFlightById(db, made.id)?.state).toBe('flight-not-synced')
      expect(listScheduledFlights(db).map((s) => s.state)).toEqual(['flight-not-synced'])
    })

    it('follows a flight another computer knows by a different uuid (its alias here)', () => {
      const id = plane()
      const made = schedule(id)
      const planned = planFlight(id)
      sqlite
        .prepare('UPDATE scheduled_flight SET flight_uuid = ? WHERE id = ?')
        .run('their-name-for-it', made.id)
      setSetting(db, 'flightAlias:their-name-for-it', planned.uuid)

      expect(getScheduledFlightById(db, made.id)?.state).toBe('in-dispatch')
    })
  })

  describe('linkScheduledFlightToFlight', () => {
    it('refuses a row that is missing or deleted, and a flight that is missing or deleted, changing nothing', () => {
      const id = plane()
      const made = schedule(id)
      const planned = planFlight(id)
      const deleted = schedule(id)
      deleteScheduledFlight(db, deleted.id)
      const gone = planFlight(id)
      deleteFlight(db, gone.id)

      expect(linkScheduledFlightToFlight(db, 'no-such-row', planned.uuid)).toBe(false)
      expect(linkScheduledFlightToFlight(db, deleted.uuid, planned.uuid)).toBe(false)
      expect(linkScheduledFlightToFlight(db, made.uuid, 'no-such-flight')).toBe(false)
      expect(linkScheduledFlightToFlight(db, made.uuid, gone.uuid)).toBe(false)
      expect(raw(made.id).flightUuid).toBeNull()
      expect(raw(deleted.id).flightUuid).toBeNull()
    })

    it('refuses a row already linked to a live flight, so a stale or forged call cannot take it over', () => {
      const id = plane()
      const made = schedule(id)
      const first = planFlight(id)
      linkScheduledFlightToFlight(db, made.uuid, first.uuid)
      const other = createFlight(db, { aircraftId: id, depIcao: 'EGLL', arrIcao: 'EGCC' })
      const otherUuid = getFlightUuidById(db, other.id) as string

      expect(linkScheduledFlightToFlight(db, made.uuid, otherUuid)).toBe(false)
      expect(raw(made.id).flightUuid).toBe(first.uuid)
    })

    it('refuses a row whose flight has not arrived yet (it might be live)', () => {
      const id = plane()
      const made = schedule(id)
      sqlite.prepare('UPDATE scheduled_flight SET flight_uuid = ? WHERE id = ?').run('not-here-yet', made.id)

      expect(linkScheduledFlightToFlight(db, made.uuid, planFlight(id).uuid)).toBe(false)
    })
  })

  describe('completeFlight', () => {
    it('deletes only the row linked to the completed flight', () => {
      const id = plane()
      const flown = schedule(id)
      const waiting = schedule(id, '2026-12-22T08:00:00.000Z')
      const planned = planFlight(id)
      linkScheduledFlightToFlight(db, flown.uuid, planned.uuid)
      startFlight(db, planned.id, 5000, 'test')

      completeFlight(db, planned.id, 3000)

      expect(raw(flown.id).deletedAt).not.toBeNull()
      expect(raw(waiting.id).deletedAt).toBeNull()
      expect(listScheduledFlights(db).map((s) => s.id)).toEqual([waiting.id])
    })

    it('completes a flight no row was made for, as before', () => {
      const id = plane()
      const planned = planFlight(id)
      startFlight(db, planned.id, 5000, 'test')

      expect(completeFlight(db, planned.id, 3000)?.status).toBe('completed')
    })

    it('does all of it or none: a failure after the flight is updated leaves it active, with its row still waiting', () => {
      const id = plane()
      const made = schedule(id)
      const planned = planFlight(id)
      linkScheduledFlightToFlight(db, made.uuid, planned.uuid)
      startFlight(db, planned.id, 5000, 'test')
      // Where the aircraft is parked is the step after the flight's own update.
      sqlite.exec(
        "CREATE TRIGGER fail_parked BEFORE UPDATE OF current_icao ON aircraft BEGIN SELECT RAISE(ABORT, 'no'); END"
      )

      expect(() => completeFlight(db, planned.id, 3000)).toThrow('no')

      expect(db.select().from(flight).where(eq(flight.id, planned.id)).get()?.status).toBe('active')
      expect(raw(made.id).deletedAt).toBeNull()
    })
  })

  describe("an aircraft's life", () => {
    it("retiring it deletes its scheduled flights and no other aircraft's", () => {
      const first = plane('B-HSL')
      const second = plane('B-HSM')
      const mine = schedule(first)
      const theirs = schedule(second)

      retireAircraft(db, first)

      expect(raw(mine.id).deletedAt).not.toBeNull()
      expect(listScheduledFlights(db).map((s) => s.id)).toEqual([theirs.id])
    })

    it('deleting it deletes its scheduled flights', () => {
      const id = plane()
      const mine = schedule(id)

      deleteAircraft(db, id)

      expect(raw(mine.id).deletedAt).not.toBeNull()
      expect(listScheduledFlights(db)).toEqual([])
    })

    it('a refused delete (it still has flights) leaves the schedule alone', () => {
      const id = plane()
      const mine = schedule(id)
      planFlight(id)

      expect(() => deleteAircraft(db, id)).toThrow()

      expect(raw(mine.id).deletedAt).toBeNull()
    })

    it('replacing it moves its scheduled flights to the replacement, with the flights', () => {
      const old = plane('B-HSL')
      const next = plane('B-HSN')
      const mine = schedule(old)
      const deleted = schedule(old)
      deleteScheduledFlight(db, deleted.id)

      replaceAircraft(db, { retiredId: old, replacementId: next })

      expect(raw(mine.id).aircraftId).toBe(next)
      expect(listScheduledFlights(db).map((s) => s.aircraftId)).toEqual([next])
      expect(raw(deleted.id).aircraftId).toBe(old)
    })

    it('folding an empty copy into the aircraft it is a copy of moves its scheduled flights, so the delete of the copy goes through', () => {
      const real = plane('B-KQH')
      const copy = plane('B-HNR')
      const live = schedule(copy)
      const tombstone = schedule(copy)
      deleteScheduledFlight(db, tombstone.id)

      expect(mergeEmptyAircraft(db, copy, real)).toBe(true)

      expect(db.select().from(aircraft).where(eq(aircraft.id, copy)).get()).toBeUndefined()
      expect(raw(live.id).aircraftId).toBe(real)
      expect(raw(tombstone.id).aircraftId).toBe(real)
    })

    it('moving it to another airline takes its scheduled flights along: they have no airline of their own', () => {
      const id = plane()
      const mine = schedule(id)
      const first = createAirline(db, { name: 'Lantau Air' })
      const second = createAirline(db, { name: 'Kestrel Atlantic' })

      updateAircraft(db, { id, airlineId: first.id })
      updateAircraft(db, { id, airlineId: second.id })

      expect(Object.keys(getTableColumns(scheduledFlight))).not.toContain('airlineId')
      expect(getScheduledFlightById(db, mine.id)?.aircraftId).toBe(id)
      expect(
        db.select({ airlineId: aircraft.airlineId }).from(aircraft).where(eq(aircraft.id, id)).get()
      ).toEqual({ airlineId: second.id })
    })
  })
})
