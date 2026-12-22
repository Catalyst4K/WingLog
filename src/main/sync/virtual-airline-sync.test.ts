/** Virtual airline rows moving through the LAN cursor and the host sync handlers. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { eq } from 'drizzle-orm'
import { expect, it } from 'vitest'
import { CLOUD_SYNC_TABLES, type SyncTable } from '../backend/sync-client'
import { createAircraft } from '../db/aircraft-repo'
import { createAirline, deleteAirline, getAirlineById, listAirlines, updateAirline } from '../db/airline-repo'
import { createDb } from '../db/client'
import { createFlight } from '../db/flight-repo'
import { getSetting, setSetting } from '../db/settings-repo'
import { aircraft, airline, flight, scheduledFlight } from '../db/schema'
import {
  createScheduledFlight,
  deleteScheduledFlight,
  listScheduledFlights,
  updateScheduledFlight
} from '../db/scheduled-flight-repo'
import { twinSyncDeviceQueries } from '../lan/twin-sync'
import { runCursorSync, type PagedSyncClient, type PulledPage } from './cursor-sync'
import { applyPulledRow, serializeChange } from './sync-engine'
import { applyAirline } from './virtual-airline-sync'

function memoryDb() {
  const opened = createDb(':memory:')
  migrate(opened.db, { migrationsFolder: 'drizzle' })
  return opened
}

it('syncs both ways under local IDs, resolves the linked flight, and merges a deletion over an offline edit', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'winglog-airline-sync-'))
  const { db: host, sqlite: hostSql } = memoryDb()
  const { db: twin, sqlite: twinSql } = memoryDb()
  try {
    createAirline(twin, { name: 'Already on the twin' })
    createAircraft(twin, { registration: 'G-OTHER', icaoType: 'A320' })
    const fleet = createAirline(host, { name: 'Crosswind', icao: 'CSW', iata: 'C9' })
    const plane = createAircraft(host, { registration: 'G-XWIN', icaoType: 'A320', airlineId: fleet.id })
    const row = createScheduledFlight(host, {
      aircraftId: plane.id,
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      scheduledOutUtc: '2031-04-05T07:30:00.000Z'
    })
    const trip = createFlight(host, {
      aircraftId: plane.id,
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      scheduledFlightUuid: row.uuid
    })

    const pulled: SyncTable[] = []
    const handlers = twinSyncDeviceQueries(host, join(folder, 'host.db'))
    const client: PagedSyncClient = {
      syncPullPage: async (_, __, table, cursor, known) => {
        pulled.push(table)
        return handlers['sync.pull'](7, table, cursor, { ...known, selfEpoch: 'twin-epoch' }) as PulledPage
      },
      syncPush: async (_, __, table, rows) =>
        handlers['sync.push'](7, table, rows, 'twin-epoch') as ReturnType<PagedSyncClient['syncPush']>
    }
    const sync = () => runCursorSync(twin, client, { email: '', token: '' }, join(folder, 'twin.db'), 'sim')
    const first = await sync()
    expect(pulled.slice(0, 4)).toEqual(['airline', 'aircraft', 'flight', 'scheduledFlight'])
    expect(first.tables.scheduledFlight).toMatchObject({ pulled: 1, skipped: [] })
    const copy = listAirlines(twin).find((a) => a.uuid === fleet.uuid)!
    expect(copy.id).not.toBe(fleet.id)
    expect(copy.createdAt).toBe(fleet.createdAt)
    const twinPlane = twin.select().from(aircraft).where(eq(aircraft.registration, plane.registration)).get()!
    expect(twinPlane.airlineId).toBe(copy.id)
    expect(twin.select().from(flight).where(eq(flight.aircraftId, twinPlane.id)).get()?.airlineId).toBe(
      copy.id
    )
    const twinRow = listScheduledFlights(twin)[0]
    expect(twinRow).toMatchObject({ uuid: row.uuid, aircraftId: twinPlane.id, state: 'in-dispatch' })

    // Create a second schedule row on the twin and change the airline there.
    const edited = updateAirline(twin, { id: copy.id, name: 'Crosswind edited on twin' })!
    expect(edited.createdAt).toBe(fleet.createdAt)
    const extra = createScheduledFlight(twin, {
      aircraftId: twinPlane.id,
      depIcao: 'EGCC',
      arrIcao: 'EGLL',
      scheduledOutUtc: '2031-04-06T08:30:00.000Z'
    })
    await sync()
    expect(getAirlineById(host, fleet.id)?.name).toBe(edited.name)
    const hostExtra = listScheduledFlights(host).find((s) => s.uuid === extra.uuid)!
    expect(hostExtra.aircraftId).toBe(plane.id)

    deleteScheduledFlight(host, hostExtra.id)
    updateScheduledFlight(twin, { id: extra.id, flightNumber: '42' })
    await sync()
    await sync()
    for (const db of [host, twin]) {
      expect(listScheduledFlights(db).find((s) => s.uuid === extra.uuid)).toBeUndefined()
      expect(
        db.select().from(scheduledFlight).where(eq(scheduledFlight.uuid, extra.uuid)).get()
      ).toMatchObject({
        deletedAt: expect.any(String),
        flightNumber: '42'
      })
    }
    deleteAirline(host, fleet.id, { keepAircraftActive: true })
    await sync()
    expect(listAirlines(twin).some((a) => a.uuid === fleet.uuid)).toBe(false)
    expect(listScheduledFlights(twin)).toEqual([])
    expect(twin.select().from(flight).where(eq(flight.aircraftId, twinPlane.id)).get()?.airlineId).toBe(
      copy.id
    )
    expect(host.select().from(flight).where(eq(flight.id, trip.id)).get()?.airlineId).toBe(fleet.id)
  } finally {
    hostSql.close()
    twinSql.close()
    rmSync(folder, { recursive: true, force: true })
  }
})

it('reads flight aliases and withholds Fly now while the linked flight is missing', () => {
  const { db, sqlite } = memoryDb()
  try {
    const plane = createAircraft(db, { registration: 'G-ALIA', icaoType: 'A320' })
    const planeUuid = db.select().from(aircraft).where(eq(aircraft.id, plane.id)).get()!.uuid!
    const trip = createFlight(db, { aircraftId: plane.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
    const uuid = db.select().from(flight).where(eq(flight.id, trip.id)).get()!.uuid!
    const now = new Date().toISOString()
    expect(
      applyPulledRow(db, 'scheduledFlight', {
        uuid: 'schedule-1',
        updatedAt: now,
        data: JSON.stringify({
          aircraftUuid: planeUuid,
          aircraftId: 999,
          depIcao: 'EGLL',
          arrIcao: 'EGCC',
          flightUuid: 'remote-flight',
          scheduledOutUtc: '2031-04-05T07:30:00.000Z',
          createdAt: now
        })
      })
    ).toMatchObject({ ok: true })
    expect(listScheduledFlights(db)[0]).toMatchObject({ state: 'flight-not-synced', aircraftId: plane.id })
    setSetting(db, 'flightAlias:remote-flight', uuid)
    expect(getSetting(db, 'flightAlias:remote-flight')).toBe(uuid)
    expect(listScheduledFlights(db)[0].state).toBe('in-dispatch')
    expect(JSON.parse(serializeChange(db, 'scheduledFlight', 'schedule-1')!.data)).not.toHaveProperty(
      'aircraftId'
    )
  } finally {
    sqlite.close()
  }
})

it('sends airlines and scheduled flights to the cloud, airlines first, as the Worker accepts them', () => {
  expect(CLOUD_SYNC_TABLES.indexOf('airline')).toBe(0)
  expect(CLOUD_SYNC_TABLES).toContain('scheduledFlight')
})

it('keeps an airline deleted when the other computer renamed it offline, whichever change is newer', () => {
  const { db: pc, sqlite: pcSql } = memoryDb()
  const { db: mac, sqlite: macSql } = memoryDb()
  try {
    const original = createAirline(pc, { name: 'Crosswind', icao: 'CSW' })
    const createdAt = original.createdAt
    const live = (name: string, updatedAt: string) => ({
      uuid: original.uuid,
      updatedAt,
      data: JSON.stringify({ name, icao: 'CSW', createdAt, deletedAt: null })
    })
    applyAirline(mac, live('Crosswind', '2031-04-05T07:00:00.000Z'), JSON.parse(live('Crosswind', '').data))

    // The PC deletes at 08:00; the Mac, offline, renames at 09:00.
    deleteAirline(pc, original.id, { keepAircraftActive: false })
    const deletedAt = '2031-04-05T08:00:00.000Z'
    const tombstone = {
      uuid: original.uuid,
      updatedAt: deletedAt,
      data: JSON.stringify({ name: 'Crosswind', icao: 'CSW', createdAt, deletedAt })
    }
    const rename = live('Crosswind Express', '2031-04-05T09:00:00.000Z')
    applyAirline(mac, live('Crosswind Express', '2031-04-05T09:00:00.000Z'), JSON.parse(rename.data))

    // The PC pulls the newer rename: its delete stands.
    expect(applyAirline(pc, rename, JSON.parse(rename.data))).toMatchObject({ ok: true })
    expect(listAirlines(pc).map((a) => a.uuid)).not.toContain(original.uuid)

    // The Mac pulls the older delete: it still applies.
    expect(applyAirline(mac, tombstone, JSON.parse(tombstone.data))).toMatchObject({
      ok: true,
      applied: true
    })
    expect(listAirlines(mac).map((a) => a.uuid)).not.toContain(original.uuid)

    // Each kept something the other copy did not have, so each row is now later than both and is sent on.
    for (const db of [pc, mac]) {
      const kept = db.select().from(airline).where(eq(airline.uuid, original.uuid)).get()
      expect(kept?.deletedAt).not.toBeNull()
      expect(kept!.updatedAt! > '2031-04-05T09:00:00.000Z').toBe(true)
    }
  } finally {
    pcSql.close()
    macSql.close()
  }
})
