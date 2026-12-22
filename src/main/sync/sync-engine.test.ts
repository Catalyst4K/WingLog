import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { logSyncEvent, MAX_CONFLICT_LOG_BYTES } from './conflict-log'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAircraft, deleteAircraft, listAircraft, replaceAircraft } from '../db/aircraft-repo'
import { createDb, type WingLogDb } from '../db/client'
import { addInvoicesForFlight, listInvoicesForFlight } from '../db/flight-invoice-repo'
import { createFlight } from '../db/flight-repo'
import { addGoAround } from '../db/flight-go-arounds-repo'
import { parseGoArounds } from '@shared/go-arounds'
import { createLanding, getLandingByFlight } from '../db/landing-repo'
import { applyPushedRows } from './sync-engine'
import { aircraft, flight, flightInvoice, landing } from '../db/schema'
import type { SyncRow, SyncTable } from '../backend/sync-client'
import { setPullCursor } from '../db/sync-change-repo'
import { runCursorSync, type PagedSyncClient } from './cursor-sync'
import { setSetting } from '../db/settings-repo'
import {
  applyPulledRow,
  MAX_PUSH_ROWS,
  MAX_ROW_DATA_BYTES,
  serializeChange,
  splitPushBatches,
  isSyncUuid
} from './sync-engine'

/** Later than any row made while the tests run. */
const SOON = new Date(Date.now() + 3_600_000).toISOString()
const SOON_AFTER = new Date(Date.now() + 7_200_000).toISOString()

/** A high-fidelity fake of winglog-backend's real UserStore.push/pullPage semantics (last-write-wins on updatedAt, every write takes the
 *  next number, a pull is a page after a cursor) — see winglog-backend's src/user-store.ts, which this deliberately mirrors rather than
 *  reinventing. */
class FakeSyncServer implements PagedSyncClient {
  private rows = new Map<SyncTable, Map<string, { row: SyncRow; seq: number }>>()
  private counter = 0

  async syncPullPage(_email: string, _token: string, table: SyncTable, cursor: number | null) {
    const after = [...(this.rows.get(table)?.values() ?? [])]
      .filter((entry) => entry.seq > (cursor ?? 0))
      .sort((a, b) => a.seq - b.seq)
    const page = after.slice(0, 200)
    return {
      rows: page.map((entry) => entry.row),
      cursor: page.at(-1)?.seq ?? cursor ?? 0,
      more: after.length > page.length
    }
  }

  /** Test helper: everything the server holds for a table, oldest write first. */
  async held(table: SyncTable): Promise<SyncRow[]> {
    return [...(this.rows.get(table)?.values() ?? [])].sort((a, b) => a.seq - b.seq).map((entry) => entry.row)
  }

  async syncPush(_email: string, _token: string, table: SyncTable, rows: SyncRow[]) {
    const store = this.rows.get(table) ?? new Map<string, { row: SyncRow; seq: number }>()
    const upserted: string[] = []
    const rejected: string[] = []
    for (const row of rows) {
      const existing = store.get(row.uuid)
      if (existing && existing.row.updatedAt >= row.updatedAt) {
        rejected.push(row.uuid)
        continue
      }
      store.set(row.uuid, { row, seq: ++this.counter })
      upserted.push(row.uuid)
    }
    this.rows.set(table, store)
    return { upserted, rejected }
  }

  /** Test helper: seed a row directly, as if another device already pushed it. */
  seed(table: SyncTable, row: SyncRow): void {
    const store = this.rows.get(table) ?? new Map<string, { row: SyncRow; seq: number }>()
    store.set(row.uuid, { row, seq: ++this.counter })
    this.rows.set(table, store)
  }
}

/** One cycle with the fake peer, as the cloud controller runs it. */
const runSync = (
  db: WingLogDb,
  peer: PagedSyncClient,
  session: { email: string; token: string },
  dbPath: string
) => runCursorSync(db, peer, session, dbPath, 'cloud')

const SESSION = { email: 'callum@example.com', token: 'test-token' }

describe('sync-engine', () => {
  let db: WingLogDb
  let tempDir: string
  let dbPath: string
  let server: FakeSyncServer

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    tempDir = mkdtempSync(join(tmpdir(), 'winglog-sync-test-'))
    dbPath = join(tempDir, 'winglog.db')
    server = new FakeSyncServer()
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('hands a go-around only this computer has back to the peer that sent a newer copy of the flight without it', async () => {
    const aircraftId = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' }).id
    const created = createFlight(db, { aircraftId, depIcao: 'VHHH', arrIcao: 'ZJSY' })
    addGoAround(db, created.id, { atUtc: '2026-11-21T12:56:32.000Z', kind: 'approach', icao: 'ZJSY' })
    await runSync(db, server, SESSION, dbPath)
    const flightUuid = db.select().from(flight).where(eq(flight.id, created.id)).get()!.uuid as string
    const held = (await server.held('flight')).find((r) => r.uuid === flightUuid)!
    expect(JSON.parse(held.data).goAroundsJson).toContain('ZJSY')

    // Another computer writes the flight again (a newer time) from a copy that never had the go-around.
    const without = { ...JSON.parse(held.data), goAroundsJson: null, flightNumber: 'EDITED' }
    server.seed('flight', { uuid: flightUuid, updatedAt: SOON, data: JSON.stringify(without) })
    await runSync(db, server, SESSION, dbPath)

    // This computer kept the go-around, took the other's edit, and sent the row back at a time the other will accept.
    const row = db.select().from(flight).where(eq(flight.uuid, flightUuid)).get()!
    expect(row.flightNumber).toBe('EDITED')
    expect(parseGoArounds(row.goAroundsJson)).toHaveLength(1)
    const back = (await server.held('flight')).find((r) => r.uuid === flightUuid)!
    expect(Date.parse(back.updatedAt)).toBeGreaterThan(Date.parse(SOON))
    expect(parseGoArounds(JSON.parse(back.data).goAroundsJson)).toHaveLength(1)
  })

  it('pushes a newly created local aircraft to the server', async () => {
    createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.aircraft.pushed).toBe(1)
    const pulled = await server.held('aircraft')
    expect(pulled).toHaveLength(1)
    expect(JSON.parse(pulled[0].data)).toMatchObject({ registration: 'G-ABCD', icaoType: 'A320' })
  })

  it('pulls a server-side aircraft into the local database', async () => {
    server.seed('aircraft', {
      uuid: 'remote-uuid-1',
      updatedAt: '2026-09-04T10:00:00.000Z',
      data: JSON.stringify({
        registration: 'G-REMOTE',
        icaoType: 'B738',
        operator: null,
        operatorIata: null,
        operatorIcao: null,
        simbriefAirframeId: null,
        simbriefType: null,
        currentIcao: null,
        createdAt: '2026-09-04T10:00:00.000Z'
      })
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.aircraft.pulled).toBe(1)
    const row = db.select().from(aircraft).where(eq(aircraft.uuid, 'remote-uuid-1')).get()
    expect(row).toBeDefined()
  })

  it('logs a rejected (last-write-wins loser) push to sync-conflicts.log instead of dropping it silently', async () => {
    // Seed the server with a *newer* version of the same uuid the local push will use —
    // simulates another device having already won this row's last edit, between this device's pull and its push (so the pull did not see it).
    setPullCursor(db, 'cloud', 'aircraft', 1000)
    const created = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
    const localRow = db.select().from(aircraft).where(eq(aircraft.id, created.id)).get()!
    server.seed('aircraft', {
      uuid: localRow.uuid as string,
      updatedAt: SOON, // far in the future — always wins
      data: JSON.stringify({ registration: 'G-ABCD', icaoType: 'A320' })
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.aircraft.rejected).toEqual([localRow.uuid])
    const log = readFileSync(join(tempDir, 'sync-conflicts.log'), 'utf-8')
    expect(log).toContain(localRow.uuid as string)
    expect(log).toContain('last-write-wins')
  })

  it('leaves a stored row with a bad uuid out of a push, and sends the rest (security audit v2.0, C2)', async () => {
    const bad = { registration: 'G-BADD', icaoType: 'A320', uuid: 'x'.repeat(65) }
    db.insert(aircraft)
      .values({ ...bad, updatedAt: new Date().toISOString() })
      .run()
    createAircraft(db, { registration: 'G-GOOD', icaoType: 'A320' })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.aircraft.skipped).toEqual(['x'.repeat(65)])
    expect((await server.held('aircraft')).map((row) => JSON.parse(row.data).registration)).toEqual([
      'G-GOOD'
    ])
    expect(readFileSync(join(tempDir, 'sync-conflicts.log'), 'utf-8')).toContain('invalid uuid')
  })

  it("translates a flight-invoice's flightId to the parent flight's uuid on push, and back to a local id on pull", async () => {
    const createdAircraft = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
    const createdFlight = createFlight(db, {
      aircraftId: createdAircraft.id,
      depIcao: 'EGLL',
      arrIcao: 'EGKK'
    })
    addInvoicesForFlight(db, createdFlight.id, [
      {
        serviceGroup: 'fuel',
        receiptId: 'r1',
        issuedUtc: '2026-09-04T09:00:00Z',
        icao: 'EGLL',
        tail: 'G-ABCD',
        operator: null,
        totalUsd: 100,
        totalText: '£80',
        sourceHtmlPath: '/tmp/r1.html',
        receiptJson: '{}'
      }
    ])

    await runSync(db, server, SESSION, dbPath)

    const pushedInvoices = await server.held('flightInvoice')
    expect(pushedInvoices).toHaveLength(1)
    const data = JSON.parse(pushedInvoices[0].data) as Record<string, unknown>
    expect(data.flightUuid).toBeTypeOf('string')
    expect(data.flightId).toBeUndefined() // the local, meaningless-remotely id must not leak onto the wire

    // A second "device": fresh local DB, pull the same server state.
    const created2 = createDb(':memory:')
    migrate(created2.db, { migrationsFolder: 'drizzle' })
    const secondDbPath = join(tempDir, 'second.db')
    // Pull aircraft and flight first (dependency order), same as runSync does internally.
    await runSync(created2.db, server, SESSION, secondDbPath)

    const invoiceRow = created2.db.select().from(flightInvoice).get()
    expect(invoiceRow).toBeDefined()
    const flightRow = created2.db.select().from(flight).get()
    expect(invoiceRow?.flightId).toBe(flightRow?.id)
  })

  it('propagates a change created on a second profile back to a first, already-synced profile (reverse direction)', async () => {
    // "profile A" pulls first so it has nothing yet; "profile B" is where the edit happens.
    const dbB = createDb(':memory:')
    migrate(dbB.db, { migrationsFolder: 'drizzle' })
    const dbPathB = join(tempDir, 'profile-b.db')

    createAircraft(dbB.db, { registration: 'G-REVB', icaoType: 'A321' })
    const resultB = await runSync(dbB.db, server, SESSION, dbPathB)
    expect(resultB.tables.aircraft.pushed).toBe(1)

    // profile A (the suite's own `db`) had never seen this uuid before.
    const resultA = await runSync(db, server, SESSION, dbPath)
    expect(resultA.tables.aircraft.pulled).toBe(1)
    const row = db.select().from(aircraft).where(eq(aircraft.registration, 'G-REVB')).get()
    expect(row).toBeDefined()
    expect(row?.icaoType).toBe('A321')
  })

  it('resolves a same-row conflict by last-write-wins on updatedAt, not by which profile happens to sync second', async () => {
    // Both profiles start from the same already-synced aircraft row.
    const created = createAircraft(db, { registration: 'G-ORIG', icaoType: 'A320' })
    const firstSync = await runSync(db, server, SESSION, dbPath)
    expect(firstSync.tables.aircraft.pushed).toBe(1)
    const syncedUuid = db
      .select({ uuid: aircraft.uuid })
      .from(aircraft)
      .where(eq(aircraft.id, created.id))
      .get()!.uuid as string

    const dbB = createDb(':memory:')
    migrate(dbB.db, { migrationsFolder: 'drizzle' })
    const dbPathB = join(tempDir, 'profile-b-conflict.db')
    await runSync(dbB.db, server, SESSION, dbPathB) // profile B pulls the same row

    // Both profiles now edit the same uuid offline, before either syncs again. Profile B's
    // edit is the chronologically later one (later updatedAt) — last-write-wins says B's
    // registration should be the one that survives, regardless of sync order.
    const baseline = firstSync.syncedAt
    const olderEdit = new Date(new Date(baseline).getTime() + 1000).toISOString() // profile A
    const newerEdit = new Date(new Date(baseline).getTime() + 5000).toISOString() // profile B

    db.update(aircraft)
      .set({ registration: 'G-FROM-A', updatedAt: olderEdit })
      .where(eq(aircraft.uuid, syncedUuid))
      .run()
    dbB.db
      .update(aircraft)
      .set({ registration: 'G-FROM-B', updatedAt: newerEdit })
      .where(eq(aircraft.uuid, syncedUuid))
      .run()

    // Sync profile A first (pushes its older edit), then profile B (pulls A's edit, but
    // must not let it clobber B's own, genuinely newer, unsynced edit).
    await runSync(db, server, SESSION, dbPath)
    const resultB = await runSync(dbB.db, server, SESSION, dbPathB)

    // Profile B's local row must still read its own edit — not overwritten by the older
    // pulled-in value from profile A.
    const rowB = dbB.db.select().from(aircraft).where(eq(aircraft.uuid, syncedUuid)).get()
    expect(rowB?.registration).toBe('G-FROM-B')
    // The rejected pull must be visible/logged, not silently swallowed.
    expect(resultB.tables.aircraft.rejected).toContain(syncedUuid)
    const logB = readFileSync(join(dirname(dbPathB), 'sync-conflicts.log'), 'utf-8')
    expect(logB).toContain(syncedUuid)
    expect(logB).toContain('nothing in it was newer than what is here')

    // Profile B's genuinely-newer edit must actually reach the server, not just survive
    // locally — otherwise the next device to sync would never see it.
    const serverRows = await server.held('aircraft')
    const serverRow = serverRows.find((r) => r.uuid === syncedUuid)
    expect(serverRow).toBeDefined()
    expect(JSON.parse(serverRow!.data)).toMatchObject({ registration: 'G-FROM-B' })

    // And a later sync on profile A converges it onto B's winning edit.
    await runSync(db, server, SESSION, dbPath)
    const rowA = db.select().from(aircraft).where(eq(aircraft.uuid, syncedUuid)).get()
    expect(rowA?.registration).toBe('G-FROM-B')
  })

  // The real bug this closes (winglog-backend/docs/plans/cloud-sync-v2.md #3a): a hard
  // DELETE is indistinguishable from "never created" once it crosses the sync protocol, so
  // a pull resurrects it on every other device. Confirms the tombstone fix end to end
  // across two profiles, including the specific "further sync on the deleting profile
  // itself doesn't undo its own deletion" case.
  it('propagates a deletion to a second profile instead of the next pull resurrecting it', async () => {
    const created = createAircraft(db, { registration: 'G-DELME', icaoType: 'A320' })
    await runSync(db, server, SESSION, dbPath) // profile A pushes the aircraft

    const dbB = createDb(':memory:')
    migrate(dbB.db, { migrationsFolder: 'drizzle' })
    const dbPathB = join(tempDir, 'profile-b-delete.db')
    await runSync(dbB.db, server, SESSION, dbPathB) // profile B pulls it
    expect(listAircraft(dbB.db).map((a) => a.registration)).toContain('G-DELME')

    deleteAircraft(db, created.id) // profile A deletes it locally
    expect(listAircraft(db)).toEqual([]) // gone locally, immediately

    await runSync(db, server, SESSION, dbPath) // profile A pushes the tombstone
    const resultB = await runSync(dbB.db, server, SESSION, dbPathB) // profile B pulls it

    expect(resultB.tables.aircraft.pulled).toBe(1) // the tombstone update itself is a pull
    expect(listAircraft(dbB.db)).toEqual([]) // deleted on B too, not resurrected

    // The scenario the bug actually produced: syncing profile A again (nothing new to
    // push/pull) must not somehow bring the aircraft back on A either.
    await runSync(db, server, SESSION, dbPath)
    expect(listAircraft(db)).toEqual([])
  })

  it('skips a landing whose parent flight has not been synced, without aborting the rest of the table', async () => {
    server.seed('landing', {
      uuid: 'orphan-landing',
      updatedAt: '2026-09-04T10:00:00.000Z',
      data: JSON.stringify({ flightUuid: 'no-such-flight', touchdownTsUtc: '2026-09-04T10:00:00Z' })
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.landing.skipped).toEqual(['orphan-landing'])
    expect(getLandingByFlight(db, 1)).toBeUndefined()
  })

  it('skips an aircraft, flight, or flightInvoice pull with malformed/missing required fields', async () => {
    server.seed('aircraft', {
      uuid: 'bad-aircraft',
      updatedAt: '2026-09-04T10:00:00.000Z',
      data: JSON.stringify({ registration: 'G-BAD' }) // icaoType missing
    })
    server.seed('flight', {
      uuid: 'bad-flight',
      updatedAt: '2026-09-04T10:00:00.000Z',
      data: JSON.stringify({ aircraftUuid: 'whatever' }) // depIcao/arrIcao missing
    })
    server.seed('flightInvoice', {
      uuid: 'bad-invoice',
      updatedAt: '2026-09-04T10:00:00.000Z',
      data: JSON.stringify({ flightUuid: 'whatever' }) // receiptId missing
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.aircraft.skipped).toEqual(['bad-aircraft'])
    expect(result.tables.flight.skipped).toEqual(['bad-flight'])
    expect(result.tables.flightInvoice.skipped).toEqual(['bad-invoice'])
  })

  it('skips a pulled flight referencing an aircraft uuid that was never synced', async () => {
    server.seed('flight', {
      uuid: 'flight-for-unknown-aircraft',
      updatedAt: '2026-09-04T10:00:00.000Z',
      data: JSON.stringify({ aircraftUuid: 'no-such-aircraft', depIcao: 'EGLL', arrIcao: 'EGCC' })
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.flight.skipped).toEqual(['flight-for-unknown-aircraft'])
  })

  it('skips an invalid (unparseable JSON) pulled row rather than throwing', async () => {
    server.seed('aircraft', {
      uuid: 'bad-json',
      updatedAt: '2026-09-04T10:00:00.000Z',
      data: 'not json at all'
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.aircraft.skipped).toEqual(['bad-json'])
  })

  it('skips a pulled row whose data is valid JSON but not an object (e.g. a bare number)', async () => {
    server.seed('aircraft', { uuid: 'not-an-object', updatedAt: '2026-09-04T10:00:00.000Z', data: '42' })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.aircraft.skipped).toEqual(['not-an-object'])
  })

  it('skips a pulled landing missing its required flightUuid field', async () => {
    server.seed('landing', {
      uuid: 'landing-no-flight-uuid',
      updatedAt: '2026-09-04T10:00:00.000Z',
      data: JSON.stringify({ touchdownTsUtc: '2026-09-04T10:00:00Z' })
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.landing.skipped).toEqual(['landing-no-flight-uuid'])
  })

  it('does not push a flight whose own aircraft has no uuid yet, and retries it next sync', async () => {
    const createdAircraft = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
    db.update(aircraft).set({ uuid: null }).where(eq(aircraft.id, createdAircraft.id)).run()
    createFlight(db, { aircraftId: createdAircraft.id, depIcao: 'EGLL', arrIcao: 'EGCC' })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.flight.pushed).toBe(0)
    expect(await server.held('flight')).toEqual([])
  })

  it('keeps its own registration when the new one belongs to another aircraft here, and takes the rest of the row', async () => {
    createAircraft(db, { registration: 'G-DUPE', icaoType: 'A320' })
    const other = createAircraft(db, { registration: 'G-OTHR', icaoType: 'A320' })
    const otherUuid = db.select().from(aircraft).where(eq(aircraft.id, other.id)).get()!.uuid as string
    server.seed('aircraft', {
      uuid: otherUuid,
      updatedAt: SOON,
      data: JSON.stringify({ registration: 'G-DUPE', icaoType: 'B738' })
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.aircraft.skipped).toEqual([])
    expect(listAircraft(db).find((a) => a.id === other.id)).toMatchObject({
      registration: 'G-OTHR',
      icaoType: 'B738'
    })
  })

  it('reports a real DB failure applying a pulled landing (missing NOT NULL fields) as skipped', async () => {
    const createdAircraft = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
    const createdFlight = createFlight(db, {
      aircraftId: createdAircraft.id,
      depIcao: 'EGLL',
      arrIcao: 'EGCC'
    })
    await runSync(db, server, SESSION, dbPath) // so the flight has a synced uuid to reference
    const flightUuid = db
      .select({ uuid: flight.uuid })
      .from(flight)
      .where(eq(flight.id, createdFlight.id))
      .get()!.uuid as string

    server.seed('landing', {
      uuid: 'incomplete-landing',
      // After the uuid-establishing sync above, this table's cursor has already advanced —
      // a fixed past timestamp would be filtered out by the fake server's own since-filter,
      // same as a real one would.
      updatedAt: SOON,
      data: JSON.stringify({ flightUuid }) // every other NOT NULL landing field is missing
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.landing.skipped).toEqual(['incomplete-landing'])
  })

  it('pushes a locally created landing, translating its flightId to the parent flight uuid', async () => {
    const createdAircraft = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
    const createdFlight = createFlight(db, {
      aircraftId: createdAircraft.id,
      depIcao: 'EGLL',
      arrIcao: 'EGCC'
    })
    createLanding(db, {
      flightId: createdFlight.id,
      seq: 1,
      icao: null,
      touchdownTsUtc: '2026-09-06T12:00:00.000Z',
      verticalSpeedMs: -1.2,
      gForce: 1.3,
      pitchDeg: 2,
      bankDeg: 0.5,
      headingTrueDeg: 270,
      indicatedAirspeedMs: 70,
      groundSpeedMs: 68,
      windSpeedMs: 5,
      windDirectionDeg: 260,
      headwindMs: null,
      crosswindMs: null,
      crabDeg: null,
      runwayIdent: null,
      distanceFromThresholdM: null,
      centrelineOffsetM: null,
      flapSetting: null,
      touchdownSource: 'derived',
      runwaySource: 'sim'
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.landing.pushed).toBe(1)
    const pushed = await server.held('landing')
    expect(pushed).toHaveLength(1)
    const data = JSON.parse(pushed[0].data) as Record<string, unknown>
    expect(data.flightUuid).toBeTypeOf('string')
    expect(data.flightId).toBeUndefined()
    // Which runway source the touchdown was measured against travels with it.
    expect(data.runwaySource).toBe('sim')
    expect(data.scoreJson).toBeNull()
  })

  it('does not push a landing or flightInvoice whose parent flight has no uuid yet, and retries it next sync', async () => {
    const createdAircraft = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
    const createdFlight = createFlight(db, {
      aircraftId: createdAircraft.id,
      depIcao: 'EGLL',
      arrIcao: 'EGCC'
    })
    // Simulate a flight row with no uuid yet (schema.ts's uuid/updatedAt are nullable for
    // exactly this kind of pre-existing-row edge case) — serializeLanding/
    // serializeFlightInvoice must skip it rather than push a broken reference.
    db.update(flight).set({ uuid: null }).where(eq(flight.id, createdFlight.id)).run()
    createLanding(db, {
      seq: 1,
      flightId: createdFlight.id,
      icao: null,
      touchdownTsUtc: '2026-09-06T12:00:00.000Z',
      verticalSpeedMs: -1.2,
      gForce: 1.3,
      pitchDeg: 2,
      bankDeg: 0.5,
      headingTrueDeg: 270,
      indicatedAirspeedMs: 70,
      groundSpeedMs: 68,
      windSpeedMs: 5,
      windDirectionDeg: 260,
      headwindMs: null,
      crosswindMs: null,
      crabDeg: null,
      runwayIdent: null,
      distanceFromThresholdM: null,
      centrelineOffsetM: null,
      flapSetting: null,
      touchdownSource: 'derived',
      runwaySource: null
    })
    addInvoicesForFlight(db, createdFlight.id, [
      {
        serviceGroup: 'fuel',
        receiptId: 'r1',
        issuedUtc: '2026-09-04T09:00:00Z',
        icao: 'EGLL',
        tail: 'G-ABCD',
        operator: null,
        totalUsd: 100,
        totalText: '£80',
        sourceHtmlPath: '/tmp/r1.html',
        receiptJson: '{}'
      }
    ])

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.landing.pushed).toBe(0)
    expect(result.tables.flightInvoice.pushed).toBe(0)
    expect(await server.held('landing')).toEqual([])
    expect(listInvoicesForFlight(db, createdFlight.id)).toHaveLength(1) // still there locally
  })

  it('reports a real DB failure applying a pulled flightInvoice (missing NOT NULL fields) as skipped', async () => {
    const createdAircraft = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
    const createdFlight = createFlight(db, {
      aircraftId: createdAircraft.id,
      depIcao: 'EGLL',
      arrIcao: 'EGCC'
    })
    await runSync(db, server, SESSION, dbPath)
    const flightUuid = db
      .select({ uuid: flight.uuid })
      .from(flight)
      .where(eq(flight.id, createdFlight.id))
      .get()!.uuid as string

    server.seed('flightInvoice', {
      uuid: 'incomplete-invoice',
      updatedAt: SOON, // see the landing test above for why not a past date
      data: JSON.stringify({ flightUuid, receiptId: 'RCPT-INCOMPLETE' }) // sourceHtmlPath etc. missing
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.flightInvoice.skipped).toEqual(['incomplete-invoice'])
  })

  it('skips a flightInvoice pull referencing a flight uuid that was never synced', async () => {
    server.seed('flightInvoice', {
      uuid: 'invoice-for-unknown-flight',
      updatedAt: '2026-09-04T10:00:00.000Z',
      data: JSON.stringify({ flightUuid: 'no-such-flight', receiptId: 'RCPT-X' })
    })

    const result = await runSync(db, server, SESSION, dbPath)

    expect(result.tables.flightInvoice.skipped).toEqual(['invoice-for-unknown-flight'])
  })
  describe('a pulled row’s time is checked before the row is written (audit M2)', () => {
    const aircraftRow = (uuid: string, updatedAt: string): SyncRow => ({
      uuid,
      updatedAt,
      data: JSON.stringify({ registration: 'G-TIME', icaoType: 'A320' })
    })

    it.each([
      ['text that is not a time', 'zzzz'],
      ['a time in year 9000', '9000-01-01T00:00:00.000Z'],
      ['the last time there is', '9999-12-31T23:59:59.999Z'],
      ['a date that does not exist', '2026-02-31T10:00:00.000Z']
    ])('refuses a row timed with %s, and writes nothing', (_name, updatedAt) => {
      const outcome = applyPulledRow(db, 'aircraft', aircraftRow('timed-row', updatedAt))
      expect(outcome).toMatchObject({ ok: false })
      expect(db.select().from(aircraft).all()).toHaveLength(0)
    })

    it('takes a row timed two years ahead of this computer’s clock (sync-stamps.md, D2)', () => {
      const ahead = new Date(Date.now() + 2 * 365 * 86_400_000).toISOString()

      expect(applyPulledRow(db, 'aircraft', aircraftRow('ahead-row', ahead))).toMatchObject({
        ok: true,
        applied: true
      })
      expect(db.select().from(aircraft).get()?.updatedAt).toBe(ahead)
    })

    it('refuses a row whose uuid the backend would refuse (security audit v2.0, C2)', () => {
      for (const uuid of ['', 'x'.repeat(65)]) {
        expect(applyPulledRow(db, 'aircraft', aircraftRow(uuid, SOON))).toEqual({
          ok: false,
          error: 'invalid uuid'
        })
      }
      expect(db.select().from(aircraft).all()).toHaveLength(0)
    })

    it('stores a time without milliseconds the way toISOString writes it', () => {
      expect(applyPulledRow(db, 'aircraft', aircraftRow('short-time', '2026-11-11T10:00:00Z'))).toMatchObject(
        {
          ok: true,
          applied: true
        }
      )
      expect(db.select().from(aircraft).get()?.updatedAt).toBe('2026-11-11T10:00:00.000Z')
    })

    it('skips and logs a bad-time row in a pull, and carries on with the rest', async () => {
      server.seed('aircraft', aircraftRow('bad-time', 'zzzz'))
      server.seed('aircraft', {
        ...aircraftRow('good-time', '2026-11-11T10:00:00.000Z'),
        data: JSON.stringify({ registration: 'G-GOOD', icaoType: 'A320' })
      })

      const result = await runSync(db, server, SESSION, dbPath)

      expect(result.tables.aircraft.skipped).toEqual(['bad-time'])
      expect(
        db
          .select()
          .from(aircraft)
          .all()
          .map((a) => a.registration)
      ).toEqual(['G-GOOD'])
      expect(readFileSync(dbPath.replace('winglog.db', 'sync-conflicts.log'), 'utf8')).toContain('bad-time')
    })
  })

  describe('a pulled row is checked against its table before it is written', () => {
    it('never lets a pulled row choose its own local id', async () => {
      const mine = createAircraft(db, { registration: 'G-MINE', icaoType: 'A320' })
      server.seed('aircraft', {
        uuid: 'planted-id',
        updatedAt: SOON,
        data: JSON.stringify({ id: mine.id, registration: 'G-PLNT', icaoType: 'B738' })
      })

      await runSync(db, server, SESSION, dbPath)

      const registrations = db
        .select({ r: aircraft.registration })
        .from(aircraft)
        .all()
        .map((a) => a.r)
      expect(registrations.sort()).toEqual(['G-MINE', 'G-PLNT'])
    })

    it('skips a flight with a number column holding text, and logs why', async () => {
      const a = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      await runSync(db, server, SESSION, dbPath)
      const aircraftUuid = db
        .select({ uuid: aircraft.uuid })
        .from(aircraft)
        .where(eq(aircraft.id, a.id))
        .get()!.uuid as string
      server.seed('flight', {
        uuid: 'bad-fuel',
        updatedAt: SOON,
        data: JSON.stringify({ aircraftUuid, depIcao: 'EGLL', arrIcao: 'EGKK', fuelOutKg: 'lots' })
      })

      const result = await runSync(db, server, SESSION, dbPath)

      expect(result.tables.flight.skipped).toEqual(['bad-fuel'])
      expect(db.select().from(flight).all()).toHaveLength(0)
      expect(readFileSync(join(dirname(dbPath), 'sync-conflicts.log'), 'utf8')).toContain(
        'invalid flight data: fuelOutKg must be a finite number'
      )
    })

    it('skips a receipt whose stored path is not text', async () => {
      const a = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const f = createFlight(db, { aircraftId: a.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
      await runSync(db, server, SESSION, dbPath)
      const flightUuid = db.select({ uuid: flight.uuid }).from(flight).where(eq(flight.id, f.id)).get()!
        .uuid as string
      server.seed('flightInvoice', {
        uuid: 'bad-path',
        updatedAt: SOON,
        data: JSON.stringify({
          flightUuid,
          serviceGroup: 'fuel',
          receiptId: 'R1',
          issuedUtc: '2026-09-04T09:00:00Z',
          icao: 'EGLL',
          tail: 'G-ABCD',
          sourceHtmlPath: ['C:\\Windows\\system32\\calc.exe'],
          receiptJson: '{}'
        })
      })

      const result = await runSync(db, server, SESSION, dbPath)

      expect(result.tables.flightInvoice.skipped).toEqual(['bad-path'])
    })

    it('ignores a field the table does not have rather than failing the row', async () => {
      server.seed('aircraft', {
        uuid: 'newer-app',
        updatedAt: SOON,
        data: JSON.stringify({ registration: 'G-NEWR', icaoType: 'A21N', fieldFromTheFuture: true })
      })

      const result = await runSync(db, server, SESSION, dbPath)

      expect(result.tables.aircraft.skipped).toEqual([])
      expect(listAircraft(db).map((x) => x.registration)).toContain('G-NEWR')
    })
  })
  describe('a replaced aircraft', () => {
    it('keeps its replacement on a second device, whatever the local ids are there', async () => {
      const old = createAircraft(db, { registration: 'G-OLD1', icaoType: 'A320' })
      const next = createAircraft(db, { registration: 'G-NEW1', icaoType: 'A320' })
      replaceAircraft(db, { retiredId: old.id, replacementId: next.id })
      await runSync(db, server, SESSION, dbPath)
      const pushed = (await server.held('aircraft')).map((r) => JSON.parse(r.data) as Record<string, unknown>)
      expect(pushed.every((d) => d.replacedByAircraftId === undefined)).toBe(true)

      const second = createDb(':memory:')
      migrate(second.db, { migrationsFolder: 'drizzle' })
      // Occupy ids 1 and 2 so the replacement's id differs from the first device's.
      createAircraft(second.db, { registration: 'G-LOC1', icaoType: 'B738' })
      createAircraft(second.db, { registration: 'G-LOC2', icaoType: 'B738' })
      await runSync(second.db, server, SESSION, join(tempDir, 'second.db'))

      const rows = second.db.select().from(aircraft).all()
      const oldRow = rows.find((r) => r.registration === 'G-OLD1')
      const newRow = rows.find((r) => r.registration === 'G-NEW1')
      expect(oldRow?.replacedByAircraftId).toBe(newRow?.id)
      expect(newRow?.id).toBeGreaterThan(2)
    })

    it('is linked on a device whose own copy of the aircraft is newer, so the row loses (a Mac set up from its own import)', async () => {
      const old = createAircraft(db, { registration: 'G-OLD1', icaoType: 'A320' })
      const next = createAircraft(db, { registration: 'G-NEW1', icaoType: 'A320' })
      replaceAircraft(db, { retiredId: old.id, replacementId: next.id })
      await runSync(db, server, SESSION, dbPath)

      const second = createDb(':memory:')
      migrate(second.db, { migrationsFolder: 'drizzle' })
      createAircraft(second.db, { registration: 'G-OLD1', icaoType: 'A320' })
      createAircraft(second.db, { registration: 'G-NEW1', icaoType: 'A320' })
      second.db.update(aircraft).set({ updatedAt: SOON }).run()
      await runSync(second.db, server, SESSION, join(tempDir, 'second.db'))

      const rows = second.db.select().from(aircraft).all()
      const oldRow = rows.find((r) => r.registration === 'G-OLD1')
      const newRow = rows.find((r) => r.registration === 'G-NEW1')
      expect(oldRow?.replacedByAircraftId).toBe(newRow?.id)
      expect(newRow?.replacedByAircraftId).toBeNull()
    })

    it('does not change a replacement this device already has because an older row names another', async () => {
      const old = createAircraft(db, { registration: 'G-OLD1', icaoType: 'A320' })
      const next = createAircraft(db, { registration: 'G-NEW1', icaoType: 'A320' })
      replaceAircraft(db, { retiredId: old.id, replacementId: next.id })
      await runSync(db, server, SESSION, dbPath)

      const second = createDb(':memory:')
      migrate(second.db, { migrationsFolder: 'drizzle' })
      const localOld = createAircraft(second.db, { registration: 'G-OLD1', icaoType: 'A320' })
      createAircraft(second.db, { registration: 'G-NEW1', icaoType: 'A320' })
      const other = createAircraft(second.db, { registration: 'G-OTH1', icaoType: 'A320' })
      replaceAircraft(second.db, { retiredId: localOld.id, replacementId: other.id })
      second.db.update(aircraft).set({ updatedAt: SOON }).run()
      await runSync(second.db, server, SESSION, join(tempDir, 'second.db'))

      const row = second.db.select().from(aircraft).where(eq(aircraft.registration, 'G-OLD1')).get()
      expect(row?.replacedByAircraftId).toBe(other.id)
    })

    it('links even when the replacement comes later in the same pull', async () => {
      server.seed('aircraft', {
        uuid: 'retired',
        updatedAt: SOON,
        data: JSON.stringify({
          registration: 'G-RET1',
          icaoType: 'A320',
          replacedByAircraftUuid: 'successor'
        })
      })
      server.seed('aircraft', {
        uuid: 'successor',
        updatedAt: SOON_AFTER,
        data: JSON.stringify({ registration: 'G-SUC1', icaoType: 'A320' })
      })

      await runSync(db, server, SESSION, dbPath)

      const rows = db.select().from(aircraft).all()
      expect(rows.find((r) => r.uuid === 'retired')?.replacedByAircraftId).toBe(
        rows.find((r) => r.uuid === 'successor')?.id
      )
    })

    it('ignores a raw local id in a pulled row and a link to an aircraft that never arrives', async () => {
      const mine = createAircraft(db, { registration: 'G-MINE', icaoType: 'A320' })
      server.seed('aircraft', {
        uuid: 'forged',
        updatedAt: SOON,
        data: JSON.stringify({
          registration: 'G-FRG1',
          icaoType: 'A320',
          replacedByAircraftId: mine.id,
          replacedByAircraftUuid: 'nobody'
        })
      })

      await runSync(db, server, SESSION, dbPath)

      expect(
        db.select().from(aircraft).where(eq(aircraft.uuid, 'forged')).get()?.replacedByAircraftId
      ).toBeNull()
    })
  })

  describe('push batching', () => {
    const row = (n: number, size = 10): SyncRow => ({
      uuid: `u${n}`,
      updatedAt: '2026-09-04T10:00:00.000Z',
      data: 'x'.repeat(size)
    })

    it('splits rows into batches of at most 500', () => {
      const rows = Array.from({ length: MAX_PUSH_ROWS * 2 + 1 }, (_, i) => row(i))
      const { batches, oversize } = splitPushBatches(rows)
      expect(batches.map((b) => b.length)).toEqual([MAX_PUSH_ROWS, MAX_PUSH_ROWS, 1])
      expect(oversize).toEqual([])
    })

    it('starts a new batch before the request body would pass the byte cap', () => {
      const big = MAX_ROW_DATA_BYTES - 1
      const { batches } = splitPushBatches(Array.from({ length: 12 }, (_, i) => row(i, big)))
      expect(batches.length).toBeGreaterThan(1)
      for (const b of batches) {
        expect(b.reduce((sum, r) => sum + r.data.length, 0)).toBeLessThanOrEqual(20 * 1024 * 1024)
      }
      expect(batches.flat()).toHaveLength(12)
    })

    it('counts rows as they go on the wire, so quote-heavy data cannot take a batch past the Worker’s 25 MiB (audit A1)', () => {
      // Every quote doubles to \" in the JSON, so this data is a million bytes held and two million sent.
      const quoted = (n: number): SyncRow => ({ ...row(n), data: '"'.repeat(1_000_000) })
      const { batches } = splitPushBatches(Array.from({ length: 24 }, (_, i) => quoted(i)))
      expect(batches.length).toBeGreaterThan(1)
      for (const b of batches) {
        expect(Buffer.byteLength(JSON.stringify({ rows: b }))).toBeLessThanOrEqual(25 * 1024 * 1024)
      }
      expect(batches.flat()).toHaveLength(24)
    })

    it('sets aside a row whose data is over the per-row limit instead of sending it', () => {
      const { batches, oversize } = splitPushBatches([row(1), row(2, MAX_ROW_DATA_BYTES + 1), row(3)])
      expect(oversize).toEqual(['u2'])
      expect(batches.flat().map((r) => r.uuid)).toEqual(['u1', 'u3'])
    })

    it('returns no batches for no rows', () => {
      expect(splitPushBatches([])).toEqual({ batches: [], oversize: [] })
    })

    it('runSync pushes a large first sync in several requests and counts every row', async () => {
      for (let i = 0; i < MAX_PUSH_ROWS + 5; i++) {
        createAircraft(db, { registration: `G-T${String(i).padStart(3, '0')}`, icaoType: 'A320' })
      }
      const sizes: number[] = []
      const original = server.syncPush.bind(server)
      server.syncPush = async (email, token, table, rows) => {
        sizes.push(rows.length)
        return original(email, token, table, rows)
      }

      const result = await runSync(db, server, SESSION, dbPath)

      expect(sizes).toEqual([MAX_PUSH_ROWS, 5])
      expect(result.tables.aircraft.pushed).toBe(MAX_PUSH_ROWS + 5)
    })
  })

  describe('the same registration created on two devices', () => {
    const remoteAircraft = (updatedAt: string, icaoType: string): SyncRow => ({
      uuid: 'other-device-uuid',
      updatedAt,
      data: JSON.stringify({ registration: 'G-ABCD', icaoType })
    })

    it('merges into the local aircraft instead of skipping it, and attaches its flights', async () => {
      const mine = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      await runSync(db, server, SESSION, dbPath)
      server.seed('aircraft', remoteAircraft(SOON, 'A321'))
      server.seed('flight', {
        uuid: 'remote-flight',
        updatedAt: SOON,
        data: JSON.stringify({ aircraftUuid: 'other-device-uuid', depIcao: 'EGLL', arrIcao: 'EGCC' })
      })

      const result = await runSync(db, server, SESSION, dbPath)

      expect(result.tables.aircraft.skipped).toEqual([])
      expect(result.tables.flight.skipped).toEqual([])
      const rows = db.select().from(aircraft).all()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id: mine.id, icaoType: 'A321' })
      expect(db.select().from(flight).get()?.aircraftId).toBe(mine.id)
    })

    it('keeps merging on later syncs, and an older copy does not overwrite a newer local edit', async () => {
      const mine = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      server.seed('aircraft', remoteAircraft('2000-01-01T00:00:00.000Z', 'B738'))
      await runSync(db, server, SESSION, dbPath)
      await runSync(db, server, SESSION, dbPath)

      const rows = db.select().from(aircraft).all()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id: mine.id, icaoType: 'A320' })
    })
  })

  describe('the same flight held by two devices under different uuids', () => {
    const OUT = '2026-04-12T22:52:00.000Z'
    const LATER = SOON
    const LANDING = {
      seq: 1,
      icao: null,
      touchdownTsUtc: '2026-04-12T23:30:00.000Z',
      verticalSpeedMs: -1.2,
      gForce: 1.3,
      pitchDeg: 2,
      bankDeg: 0.5,
      headingTrueDeg: 270,
      indicatedAirspeedMs: 70,
      groundSpeedMs: 68,
      windSpeedMs: 5,
      windDirectionDeg: 260,
      touchdownSource: 'derived'
    } as const

    /** The flight another device has: the same route and out-time, its own uuid. */
    const theirFlight = (aircraftUuid: string | null, fields: Record<string, unknown> = {}): SyncRow => ({
      uuid: 'their-flight',
      updatedAt: LATER,
      data: JSON.stringify({
        aircraftUuid,
        depIcao: 'EGLL',
        arrIcao: 'ZBAA',
        status: 'completed',
        actualOutUtc: OUT,
        ...fields
      })
    })

    /** A completed flight on this device, out at OUT. */
    function myFlight(): { aircraftId: number; flightId: number } {
      const plane = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const created = createFlight(db, { aircraftId: plane.id, depIcao: 'EGLL', arrIcao: 'ZBAA' })
      db.update(flight).set({ status: 'completed', actualOutUtc: OUT }).where(eq(flight.id, created.id)).run()
      return { aircraftId: plane.id, flightId: created.id }
    }

    it('merges the other device’s copy into this one, keeps this device’s aircraft, and does not add a second flight', async () => {
      const mine = myFlight()
      // The other device calls the aircraft something else (it was renamed there), so it never matched G-ABCD.
      server.seed('aircraft', {
        uuid: 'their-aircraft',
        updatedAt: LATER,
        data: JSON.stringify({ registration: 'G-OLDX', icaoType: 'A320' })
      })
      server.seed('flight', theirFlight('their-aircraft', { fuelBurnKg: 1234 }))

      const result = await runSync(db, server, SESSION, dbPath)
      await runSync(db, server, SESSION, dbPath)

      expect(result.tables.flight.skipped).toEqual([])
      const flights = db.select().from(flight).all()
      expect(flights).toHaveLength(1)
      // The newer content is applied; the aircraft stays the one this device already had.
      expect(flights[0]).toMatchObject({ id: mine.flightId, aircraftId: mine.aircraftId, fuelBurnKg: 1234 })
    })

    it('does not let a deleted copy from the other device delete this device’s live flight', async () => {
      const mine = myFlight()
      // The other device removed a duplicate of this flight (same route and out-time, another uuid) and now sends the deletion.
      server.seed('aircraft', {
        uuid: 'their-aircraft',
        updatedAt: LATER,
        data: JSON.stringify({ registration: 'G-OLDX', icaoType: 'A320' })
      })
      server.seed('flight', theirFlight('their-aircraft', { deletedAt: LATER }))

      await runSync(db, server, SESSION, dbPath)
      await runSync(db, server, SESSION, dbPath)

      // This device's flight is still live; the deleted copy is kept as its own deleted row, and nothing is sent back to delete the original.
      const mineNow = db.select().from(flight).where(eq(flight.id, mine.flightId)).get()
      expect(mineNow?.deletedAt).toBeNull()
      expect(
        db
          .select()
          .from(flight)
          .all()
          .filter((f) => f.deletedAt === null)
      ).toHaveLength(1)
      const sent = (await server.held('flight')).filter((r) => r.uuid !== 'their-flight')
      expect(sent.every((r) => JSON.parse(r.data).deletedAt == null)).toBe(true)
    })

    it('leaves this device’s own newer edit alone', async () => {
      const mine = myFlight()
      db.update(flight)
        .set({ fuelBurnKg: 999, updatedAt: '2100-01-01T00:00:00.000Z' })
        .where(eq(flight.id, mine.flightId))
        .run()
      server.seed('flight', theirFlight('unused', { fuelBurnKg: 1234 }))
      server.seed('aircraft', {
        uuid: 'unused',
        updatedAt: LATER,
        data: JSON.stringify({ registration: 'G-OLDX', icaoType: 'A320' })
      })

      await runSync(db, server, SESSION, dbPath)

      const flights = db.select().from(flight).all()
      expect(flights).toHaveLength(1)
      expect(flights[0]?.fuelBurnKg).toBe(999)
    })

    it('folds an aircraft renamed on the other device into the one the flight is on, so no empty extra is left, and later flights follow', async () => {
      const mine = myFlight()
      server.seed('aircraft', {
        uuid: 'their-aircraft',
        updatedAt: LATER,
        data: JSON.stringify({ registration: 'G-OLDX', icaoType: 'A320' })
      })
      server.seed('flight', { ...theirFlight('their-aircraft'), updatedAt: SOON })
      // A second flight that only the other device has, on its name for the aircraft.
      server.seed('flight', {
        ...theirFlight('their-aircraft', { actualOutUtc: '2026-04-20T10:00:00.000Z' }),
        uuid: 'their-other-flight',
        updatedAt: SOON_AFTER
      })

      const result = await runSync(db, server, SESSION, dbPath)
      await runSync(db, server, SESSION, dbPath)

      expect(result.tables.flight.skipped).toEqual([])
      expect(
        db
          .select()
          .from(aircraft)
          .all()
          .map((a) => a.registration)
      ).toEqual(['G-ABCD'])
      const flights = db.select().from(flight).all()
      expect(flights).toHaveLength(2)
      expect(flights.every((f) => f.aircraftId === mine.aircraftId)).toBe(true)
    })

    it('does not fold an aircraft that has flights of its own', async () => {
      myFlight()
      const own = createAircraft(db, { registration: 'G-OWN', icaoType: 'A320' })
      createFlight(db, { aircraftId: own.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
      server.seed('aircraft', {
        uuid: 'their-aircraft',
        updatedAt: LATER,
        data: JSON.stringify({ registration: 'G-OWN', icaoType: 'A320' })
      })
      server.seed('flight', theirFlight('their-aircraft'))

      await runSync(db, server, SESSION, dbPath)

      expect(
        db
          .select()
          .from(aircraft)
          .all()
          .map((a) => a.registration)
          .sort()
      ).toEqual(['G-ABCD', 'G-OWN'])
    })

    it('does not merge flights that went out at different times, or that have not gone out yet', async () => {
      myFlight()
      server.seed('flight', theirFlight(null, { actualOutUtc: '2026-04-13T22:52:00.000Z' }))
      server.seed('flight', {
        ...theirFlight(null, { actualOutUtc: null, status: 'planned' }),
        uuid: 'their-planned'
      })

      await runSync(db, server, SESSION, dbPath)

      expect(db.select().from(flight).all()).toHaveLength(3)
    })

    it('does not merge into a flight this device deleted', async () => {
      const mine = myFlight()
      db.update(flight)
        .set({ deletedAt: '2026-11-01T00:00:00.000Z' })
        .where(eq(flight.id, mine.flightId))
        .run()
      server.seed('flight', theirFlight(null))

      await runSync(db, server, SESSION, dbPath)

      expect(
        db
          .select()
          .from(flight)
          .all()
          .filter((f) => f.deletedAt === null)
      ).toHaveLength(1)
    })

    it('attaches the other device’s landing and receipt to the merged flight', async () => {
      const mine = myFlight()
      server.seed('flight', theirFlight(null))
      server.seed('landing', {
        uuid: 'their-landing',
        updatedAt: LATER,
        data: JSON.stringify({ ...LANDING, flightUuid: 'their-flight' })
      })
      server.seed('flightInvoice', {
        uuid: 'their-invoice',
        updatedAt: LATER,
        data: JSON.stringify({
          flightUuid: 'their-flight',
          serviceGroup: 'fuel',
          receiptId: 'r1',
          issuedUtc: '2026-04-12T22:00:00Z',
          icao: 'EGLL',
          tail: 'G-ABCD',
          sourceHtmlPath: '/tmp/r1.html',
          receiptJson: '{}'
        })
      })

      const result = await runSync(db, server, SESSION, dbPath)

      expect(result.tables.landing.skipped).toEqual([])
      expect(result.tables.flightInvoice.skipped).toEqual([])
      expect(getLandingByFlight(db, mine.flightId)).toBeDefined()
      expect(listInvoicesForFlight(db, mine.flightId)).toHaveLength(1)
    })

    it('takes the score from the other device’s copy of a landing it already holds under its own uuid', async () => {
      const mine = myFlight()
      createLanding(db, {
        flightId: mine.flightId,
        ...LANDING,
        headwindMs: null,
        crosswindMs: null,
        crabDeg: null,
        runwayIdent: null,
        distanceFromThresholdM: null,
        centrelineOffsetM: null,
        flapSetting: null,
        runwaySource: null
      })
      const scoreJson = '{"v":1,"score":82}'
      server.seed('flight', theirFlight(null))
      server.seed('landing', {
        uuid: 'their-landing',
        updatedAt: LATER,
        data: JSON.stringify({ ...LANDING, flightUuid: 'their-flight', scoreJson })
      })

      await runSync(db, server, SESSION, dbPath)

      const held = db.select().from(landing).all()
      expect(held).toHaveLength(1)
      expect(held[0].scoreJson).toBe(scoreJson)
    })

    it('takes no score from a twin’s push: the sim PC keeps its own', async () => {
      const mine = myFlight()
      createLanding(
        db,
        {
          flightId: mine.flightId,
          ...LANDING,
          headwindMs: null,
          crosswindMs: null,
          crabDeg: null,
          runwayIdent: null,
          distanceFromThresholdM: null,
          centrelineOffsetM: null,
          flapSetting: null,
          runwaySource: null
        },
        '{"v":1,"score":83}'
      )
      await applyPushedRows(db, 'flight', [theirFlight(null)], dbPath, 'twin:1')

      await applyPushedRows(
        db,
        'landing',
        [
          {
            uuid: 'their-landing',
            updatedAt: SOON_AFTER,
            data: JSON.stringify({ ...LANDING, flightUuid: 'their-flight', scoreJson: '{"v":1,"score":3}' })
          }
        ],
        dbPath,
        'twin:1'
      )

      expect(db.select().from(landing).get()!.scoreJson).toBe('{"v":1,"score":83}')
    })

    it('takes no score from a deleted copy of a landing', async () => {
      const mine = myFlight()
      createLanding(db, {
        flightId: mine.flightId,
        ...LANDING,
        headwindMs: null,
        crosswindMs: null,
        crabDeg: null,
        runwayIdent: null,
        distanceFromThresholdM: null,
        centrelineOffsetM: null,
        flapSetting: null,
        runwaySource: null
      })
      server.seed('flight', theirFlight(null))
      server.seed('landing', {
        uuid: 'their-landing',
        updatedAt: LATER,
        data: JSON.stringify({
          ...LANDING,
          flightUuid: 'their-flight',
          scoreJson: '{"v":1,"score":3}',
          deletedAt: LATER
        })
      })

      await runSync(db, server, SESSION, dbPath)

      expect(db.select().from(landing).get()!.scoreJson).toBeNull()
    })

    it('does not add a second landing or receipt the merged flight already has', async () => {
      const mine = myFlight()
      createLanding(db, {
        flightId: mine.flightId,
        ...LANDING,
        headwindMs: null,
        crosswindMs: null,
        crabDeg: null,
        runwayIdent: null,
        distanceFromThresholdM: null,
        centrelineOffsetM: null,
        flapSetting: null,
        runwaySource: null
      })
      addInvoicesForFlight(db, mine.flightId, [
        {
          serviceGroup: 'fuel',
          receiptId: 'r1',
          issuedUtc: '2026-04-12T22:00:00Z',
          icao: 'EGLL',
          tail: 'G-ABCD',
          operator: null,
          totalUsd: 1,
          totalText: '£1',
          sourceHtmlPath: '/tmp/r1.html',
          receiptJson: '{}'
        }
      ])
      server.seed('flight', theirFlight(null))
      server.seed('landing', {
        uuid: 'their-landing',
        updatedAt: LATER,
        data: JSON.stringify({ ...LANDING, flightUuid: 'their-flight' })
      })
      server.seed('flightInvoice', {
        uuid: 'their-invoice',
        updatedAt: LATER,
        data: JSON.stringify({
          flightUuid: 'their-flight',
          serviceGroup: 'fuel',
          receiptId: 'r1',
          issuedUtc: '2026-04-12T22:00:00Z',
          icao: 'EGLL',
          tail: 'G-ABCD',
          sourceHtmlPath: '/tmp/r1.html',
          receiptJson: '{}'
        })
      })

      const result = await runSync(db, server, SESSION, dbPath)

      expect(result.tables.landing.skipped).toEqual([])
      expect(result.tables.flightInvoice.skipped).toEqual([])
      expect(db.select().from(landing).all()).toHaveLength(1)
      expect(listInvoicesForFlight(db, mine.flightId)).toHaveLength(1)
    })
  })

  describe('a free flight with no fleet aircraft', () => {
    it('syncs to another device with no aircraft, keeping the registration and type the sim reported', async () => {
      const plane = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const created = createFlight(db, { aircraftId: plane.id, depIcao: 'VHHH', arrIcao: 'VHHH' })
      db.update(flight)
        .set({
          aircraftId: null,
          simRegistration: 'B-456',
          simIcaoType: 'SF50',
          status: 'completed',
          actualOutUtc: '2026-09-18T20:36:54.508Z'
        })
        .where(eq(flight.id, created.id))
        .run()

      const pushed = await runSync(db, server, SESSION, dbPath)

      expect(pushed.tables.flight.pushed).toBe(1)
      const wire = JSON.parse((await server.held('flight'))[0].data) as Record<string, unknown>
      expect(wire.aircraftUuid).toBeNull()
      const other = createDb(':memory:')
      migrate(other.db, { migrationsFolder: 'drizzle' })
      const result = await runSync(other.db, server, SESSION, join(tempDir, 'other.db'))
      expect(result.tables.flight.skipped).toEqual([])
      expect(other.db.select().from(flight).get()).toMatchObject({
        aircraftId: null,
        simRegistration: 'B-456',
        simIcaoType: 'SF50',
        depIcao: 'VHHH'
      })
    })

    it('still skips a flight whose aircraftUuid is missing altogether', async () => {
      server.seed('flight', {
        uuid: 'broken',
        updatedAt: SOON,
        data: JSON.stringify({ depIcao: 'EGLL', arrIcao: 'EGCC' })
      })

      const result = await runSync(db, server, SESSION, dbPath)

      expect(result.tables.flight.skipped).toEqual(['broken'])
    })
  })

  describe('a flight with a SimBrief OFP', () => {
    /** About the size and shape of a real OFP: 1.2 MB of JSON with many strings, which escapes badly inside another JSON string. */
    const bigOfp = (): string =>
      JSON.stringify({
        navlog: Array.from({ length: 6000 }, (_, i) => ({
          ident: `FIX${i}`,
          name: `Waypoint "${i}" / sector`,
          via_airway: 'N' + (i % 90),
          pos_lat: (i * 0.0137).toFixed(6),
          pos_long: (i * 0.0291).toFixed(6),
          wind_dir: String(i % 360),
          note: 'a\\b\\c ' + 'x'.repeat(60)
        }))
      })

    function flightWithOfp(ofp: string): number {
      const plane = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const created = createFlight(db, { aircraftId: plane.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
      db.update(flight).set({ ofpJson: ofp }).where(eq(flight.id, created.id)).run()
      return created.id
    }

    it('sends it compressed, so a 1.2 MB OFP fits the backend’s row limit, and the other device gets the same text back', async () => {
      const ofp = bigOfp()
      expect(ofp.length).toBeGreaterThan(1_000_000)
      flightWithOfp(ofp)

      const pushed = await runSync(db, server, SESSION, dbPath)

      expect(pushed.tables.flight.pushed).toBe(1)
      expect(pushed.tables.flight.skipped).toEqual([])
      const wire = (await server.held('flight'))[0]
      expect(Buffer.byteLength(wire.data)).toBeLessThan(MAX_ROW_DATA_BYTES)
      expect(Buffer.byteLength(wire.data)).toBeLessThan(ofp.length / 2)
      const fields = JSON.parse(wire.data) as Record<string, unknown>
      expect(fields.ofpJson).toBeUndefined()
      expect(fields.ofpJsonZ).toBeTypeOf('string')

      const other = createDb(':memory:')
      migrate(other.db, { migrationsFolder: 'drizzle' })
      const pulled = await runSync(other.db, server, SESSION, join(tempDir, 'other.db'))
      expect(pulled.tables.flight.skipped).toEqual([])
      expect(other.db.select().from(flight).get()?.ofpJson).toBe(ofp)
    })

    it('sends a flight with no OFP as null, and clears the other device’s copy when the OFP is removed', async () => {
      const id = flightWithOfp('{"a":1}')
      await runSync(db, server, SESSION, dbPath)
      const other = createDb(':memory:')
      migrate(other.db, { migrationsFolder: 'drizzle' })
      const otherPath = join(tempDir, 'other.db')
      await runSync(other.db, server, SESSION, otherPath)
      expect(other.db.select().from(flight).get()?.ofpJson).toBe('{"a":1}')

      db.update(flight).set({ ofpJson: null, updatedAt: SOON }).where(eq(flight.id, id)).run()
      await runSync(db, server, SESSION, dbPath)
      await runSync(other.db, server, SESSION, otherPath)

      expect(other.db.select().from(flight).get()?.ofpJson).toBeNull()
    })

    it('still applies a row from before ofpJsonZ that carries a plain ofpJson', async () => {
      server.seed('aircraft', {
        uuid: 'a1',
        updatedAt: SOON,
        data: JSON.stringify({ registration: 'G-OLD1', icaoType: 'A320' })
      })
      server.seed('flight', {
        uuid: 'old-flight',
        updatedAt: SOON,
        data: JSON.stringify({
          aircraftUuid: 'a1',
          depIcao: 'EGLL',
          arrIcao: 'EGCC',
          ofpJson: '{"plain":true}'
        })
      })

      await runSync(db, server, SESSION, dbPath)

      expect(db.select().from(flight).get()?.ofpJson).toBe('{"plain":true}')
    })

    it('skips a row whose OFP cannot be read, and carries on with the rest', async () => {
      server.seed('aircraft', {
        uuid: 'a1',
        updatedAt: SOON,
        data: JSON.stringify({ registration: 'G-OLD1', icaoType: 'A320' })
      })
      server.seed('flight', {
        uuid: 'broken-ofp',
        updatedAt: SOON,
        data: JSON.stringify({ aircraftUuid: 'a1', depIcao: 'EGLL', arrIcao: 'EGCC', ofpJsonZ: 'AAAA' })
      })
      server.seed('flight', {
        uuid: 'fine',
        updatedAt: SOON_AFTER,
        data: JSON.stringify({ aircraftUuid: 'a1', depIcao: 'EGCC', arrIcao: 'EGLL' })
      })

      const result = await runSync(db, server, SESSION, dbPath)

      expect(result.tables.flight.skipped).toEqual(['broken-ofp'])
      expect(db.select().from(flight).all()).toHaveLength(1)
    })
  })
  describe('rows that cannot be applied or found', () => {
    it('skips a pulled aircraft or landing whose fields are the wrong type, and says why', async () => {
      server.seed('aircraft', {
        uuid: 'bad-aircraft',
        updatedAt: SOON,
        data: JSON.stringify({ registration: 'G-BAD1', icaoType: 'A320', operator: 5 })
      })
      server.seed('landing', {
        uuid: 'bad-landing',
        updatedAt: SOON,
        data: JSON.stringify({ flightUuid: 'whatever', verticalSpeedMs: 'hard' })
      })

      const result = await runSync(db, server, SESSION, dbPath)

      expect(result.tables.aircraft.skipped).toEqual(['bad-aircraft'])
      expect(result.tables.landing.skipped).toEqual(['bad-landing'])
    })

    it('finds nothing to send for a uuid that is not in the table, in any of the four', () => {
      for (const table of ['aircraft', 'flight', 'landing', 'flightInvoice'] as const) {
        expect(serializeChange(db, table, 'no-such-uuid')).toBeNull()
      }
    })

    it('takes the pulled registration when the aircraft an alias points to is no longer here', () => {
      setSetting(db, 'aircraftAlias:other-device', 'gone-from-here')
      const outcome = applyPulledRow(db, 'aircraft', {
        uuid: 'other-device',
        updatedAt: SOON,
        data: JSON.stringify({ registration: 'G-NEWR', icaoType: 'A320' })
      })
      expect(outcome).toMatchObject({ ok: true, applied: true, uuid: 'gone-from-here' })
      expect(db.select().from(aircraft).get()?.registration).toBe('G-NEWR')
    })
  })
})

describe('sync-conflicts.log (security audit v2.0, A6)', () => {
  it('starts again past its size, keeping one older file, and cuts a long value short', () => {
    const dir = mkdtempSync(join(tmpdir(), 'winglog-log-'))
    const dbPath = join(dir, 'winglog.db')
    const log = join(dir, 'sync-conflicts.log')
    writeFileSync(log, 'x'.repeat(MAX_CONFLICT_LOG_BYTES + 1))
    logSyncEvent(dbPath, { direction: 'pull', reason: 'y'.repeat(5000) })
    expect(statSync(`${log}.1`).size).toBe(MAX_CONFLICT_LOG_BYTES + 1)
    expect(JSON.parse(readFileSync(log, 'utf8')).reason).toHaveLength(300)
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('a row’s uuid (security audit v2.0, C2)', () => {
  it('is 1 to 64 characters of text, as the backend asks', () => {
    expect(['a', 'x'.repeat(64)].every(isSyncUuid)).toBe(true)
    expect(['', 'x'.repeat(65), 5, null].some(isSyncUuid)).toBe(false)
  })
})
