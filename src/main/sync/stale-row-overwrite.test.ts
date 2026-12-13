/**
 * Proof of winglog-backend's docs/plans/flight-458-notes.md step 5: last write wins takes the whole row, so a copy of a row written later
 * for any reason replaces what another computer holds, its empty fields included. Two databases, the real photo pass, the real sync engine,
 * the sim PC's real lookups, and a cloud that keeps rows as the Worker does. These tests fail until the merge rule changes.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backfillAircraftPhotos } from '../aircraft-lookup/photo-backfill'
import type { SyncRow, SyncTable } from '../backend/sync-client'
import { createAircraft, listAircraft, updateAircraft } from '../db/aircraft-repo'
import { createDb, type WingLogDb } from '../db/client'
import { createFlight, createHistoricalFlight } from '../db/flight-repo'
import { ownEpoch } from '../db/sync-change-repo'
import { flight } from '../db/schema'
import { LanSyncClient } from '../host-link/lan-sync-client'
import { twinSyncDeviceQueries, twinSyncQueries } from '../lan/twin-sync'
import { runCursorSync, type PagedSyncClient } from './cursor-sync'

interface Computer {
  db: WingLogDb
  dbPath: string
  dir: string
}

const SESSION = { email: 'pilot@example.com', token: 'test-token' }
const AIRFRAME = '100000_1700000000000'
/** The device id the sim PC has given the second computer. */
const TWIN = 1

/** The cloud as the Worker keeps it: one whole row per uuid, replaced only by a later `updatedAt`, pulled in the order rows were written. */
class FakeCloud implements PagedSyncClient {
  private readonly rows = new Map<string, { table: SyncTable; row: SyncRow; seq: number }>()
  private counter = 0

  async syncPullPage(_email: string, _token: string, table: SyncTable, cursor: number | null) {
    const after = [...this.rows.values()]
      .filter((entry) => entry.table === table && entry.seq > (cursor ?? 0))
      .sort((a, b) => a.seq - b.seq)
    return { rows: after.map((entry) => entry.row), cursor: after.at(-1)?.seq ?? cursor ?? 0, more: false }
  }

  async syncPush(_email: string, _token: string, table: SyncTable, rows: SyncRow[]) {
    const upserted: string[] = []
    const rejected: string[] = []
    for (const row of rows) {
      const existing = this.rows.get(`${table}:${row.uuid}`)
      if (existing && existing.row.updatedAt >= row.updatedAt) {
        rejected.push(row.uuid)
        continue
      }
      this.rows.set(`${table}:${row.uuid}`, { table, row, seq: ++this.counter })
      upserted.push(row.uuid)
    }
    return { upserted, rejected }
  }
}

function newComputer(): Computer {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  const dir = mkdtempSync(join(tmpdir(), 'winglog-stale-row-'))
  return { db, dir, dbPath: join(dir, 'winglog.db') }
}

/** Sets the clock every write is stamped from. */
function at(time: string): void {
  vi.setSystemTime(new Date(time))
}

/** One sync of the second computer with the sim PC, over the same client and lookups the link uses. */
async function syncOverLink(second: Computer, simPc: Computer): Promise<void> {
  const open = twinSyncQueries(simPc.db)
  const forDevice = twinSyncDeviceQueries(simPc.db, simPc.dbPath)
  const client = new LanSyncClient(
    async (name, ...args) => (name in forDevice ? forDevice[name](TWIN, ...args) : open[name](...args)),
    () => ownEpoch(second.db)
  )
  await runCursorSync(second.db, client, SESSION, second.dbPath, 'host')
}

/** The photo pass every installation runs once, with the services stubbed: it gives each aircraft a photo and nothing else. */
async function runPhotoPass(computer: Computer): Promise<void> {
  await backfillAircraftPhotos(computer.db, {
    fetchAircraft: async () => null,
    fetchPlanespotters: async (registration) => ({
      photoUrl: `https://example.com/${registration}.jpg`,
      photographer: 'A Photographer',
      pageUrl: `https://example.com/${registration}`
    }),
    pause: async () => {}
  })
}

const onlyAircraft = (computer: Computer) => listAircraft(computer.db)[0]

/**
 * The fleet as it stood on 2026-11-08: the same aircraft added on each computer on its own. The sim PC's copy has the details the pilot
 * filled in; the second computer's is bare, and its photo pass runs later than anything the sim PC wrote.
 */
async function twoInstallations(simPc: Computer, second: Computer): Promise<void> {
  const bare = { registration: 'G-TEST', icaoType: 'A35K' }
  at('2026-09-01T16:50:31Z')
  const onSimPc = createAircraft(simPc.db, bare)
  at('2026-10-01T10:00:00Z')
  updateAircraft(simPc.db, {
    ...bare,
    id: onSimPc.id,
    simbriefAirframeId: AIRFRAME,
    operatorIcao: 'BAW',
    currentIcao: 'EGLL'
  })
  at('2026-11-03T22:40:55Z')
  await runPhotoPass(simPc)
  at('2026-09-01T21:32:05Z')
  createAircraft(second.db, bare)
  at('2026-11-08T14:54:45Z')
  await runPhotoPass(second)
}

const DETAILS = { simbriefAirframeId: AIRFRAME, operatorIcao: 'BAW', currentIcao: 'EGLL' }

describe('a later copy of a row does not erase what another computer holds', () => {
  let simPc: Computer
  let second: Computer

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    simPc = newComputer()
    second = newComputer()
  })

  afterEach(() => {
    vi.useRealTimers()
    rmSync(simPc.dir, { recursive: true, force: true })
    rmSync(second.dir, { recursive: true, force: true })
  })

  it('at the first sync over the link, between computers set up on their own', async () => {
    await twoInstallations(simPc, second)

    at('2026-11-08T17:41:46Z')
    await syncOverLink(second, simPc)

    expect(onlyAircraft(simPc)).toMatchObject(DETAILS)
  })

  it('when computers set up on their own sign in to the same cloud account', async () => {
    await twoInstallations(simPc, second)
    const cloud = new FakeCloud()

    at('2026-11-08T17:41:46Z')
    await runCursorSync(simPc.db, cloud, SESSION, simPc.dbPath, 'cloud')
    await runCursorSync(second.db, cloud, SESSION, second.dbPath, 'cloud')
    await runCursorSync(simPc.db, cloud, SESSION, simPc.dbPath, 'cloud')

    expect(onlyAircraft(simPc)).toMatchObject(DETAILS)
  })

  it('when a paired computer changes another field of a copy it has not yet refreshed', async () => {
    const bare = { registration: 'G-TEST', icaoType: 'A35K' }
    at('2026-11-10T09:00:00Z')
    createAircraft(simPc.db, bare)
    await syncOverLink(second, simPc)

    at('2026-11-11T09:00:00Z')
    updateAircraft(simPc.db, { ...bare, id: onlyAircraft(simPc).id, simbriefAirframeId: AIRFRAME })
    at('2026-11-12T09:00:00Z')
    updateAircraft(second.db, { ...bare, id: onlyAircraft(second).id, currentIcao: 'EGLL' })
    await syncOverLink(second, simPc)

    expect(onlyAircraft(simPc)).toMatchObject({ simbriefAirframeId: AIRFRAME, currentIcao: 'EGLL' })
  })

  it('when the second computer imports a flight the sim PC already tracked with its flight plan', async () => {
    const bare = { registration: 'G-TEST', icaoType: 'A35K' }
    const route = { depIcao: 'EGLL', arrIcao: 'VHHH', actualOutUtc: '2026-10-01T12:00:00Z' }
    const ofpJson = '{"general":{"flight_number":"1"}}'
    at('2026-10-02T08:00:00Z')
    const { id } = createAircraft(simPc.db, bare)
    createFlight(simPc.db, { ...route, aircraftId: id, status: 'completed', flightNumber: 'BAW1', ofpJson })
    at('2026-11-08T14:00:00Z')
    createHistoricalFlight(second.db, {
      ...route,
      aircraftId: createAircraft(second.db, bare).id,
      flightNumber: 'BAW1',
      actualInUtc: '2026-10-02T00:00:00Z'
    })

    at('2026-11-08T17:41:46Z')
    await syncOverLink(second, simPc)

    const kept = simPc.db.select().from(flight).all()
    expect(kept).toHaveLength(1)
    expect(kept[0].ofpJson).toBe(ofpJson)
  })
})
