/**
 * winglog-backend's docs/plans/flight-458-notes.md step 5: a copy of a row written later must not erase what another computer holds, and
 * two computers must end up with the same rows and then send nothing. Two databases, the real photo pass, the real sync engine, the sim PC's
 * real lookups, and a cloud that keeps whole rows as the Worker does.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backfillAircraftPhotos } from '../aircraft-lookup/photo-backfill'
import type { AircraftUpdate } from '@shared/ipc'
import type { SyncRow, SyncTable } from '../backend/sync-client'
import {
  createAircraft,
  deleteAircraft,
  listAircraft,
  retireAircraft,
  unretireAircraft,
  updateAircraft
} from '../db/aircraft-repo'
import { createDb, type WingLogDb } from '../db/client'
import { completeFlight, createFlight, createHistoricalFlight, startFlight } from '../db/flight-repo'
import { highestChangeSeq, ownEpoch } from '../db/sync-change-repo'
import { aircraft, flight } from '../db/schema'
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

  /**
   * The G-XLEL report (winglog-backend's docs/plans/v2-polish.md, step 2): a flight finished on the sim PC moved the aircraft there, but not
   * as a change to send, so the other computer kept the old airport and later gave it back.
   */
  describe('where an aircraft is after a flight', () => {
    const bare = { registration: 'G-TEST', icaoType: 'A35K' }

    async function parkedAtWsss(): Promise<void> {
      at('2026-11-19T09:00:00Z')
      createAircraft(simPc.db, bare)
      updateAircraft(simPc.db, { ...bare, id: onlyAircraft(simPc).id, currentIcao: 'WSSS' })
      await syncOverLink(second, simPc)
      expect(onlyAircraft(second).currentIcao).toBe('WSSS')
    }

    function fly(depIcao: string, arrIcao: string): void {
      const flown = createFlight(simPc.db, { aircraftId: onlyAircraft(simPc).id, depIcao, arrIcao })
      startFlight(simPc.db, flown.id, 90_000)
      completeFlight(simPc.db, flown.id, 9_000)
    }

    it('reaches the other computer over the link, survives an unrelated edit made there before it heard, and follows the return leg', async () => {
      await parkedAtWsss()

      at('2026-12-04T13:38:00Z')
      fly('WSSS', 'EGLL')
      at('2026-12-05T09:00:00Z')
      updateAircraft(second.db, { ...bare, id: onlyAircraft(second).id, operator: 'Speedbird' })
      await syncOverLink(second, simPc)
      await syncOverLink(second, simPc)

      expect(onlyAircraft(simPc)).toMatchObject({ currentIcao: 'EGLL', operator: 'Speedbird' })
      expect(onlyAircraft(second)).toMatchObject({ currentIcao: 'EGLL', operator: 'Speedbird' })

      at('2026-12-17T10:33:00Z')
      fly('EGLL', 'WSSS')
      await syncOverLink(second, simPc)

      expect(onlyAircraft(second).currentIcao).toBe('WSSS')
    })

    it('reaches the other computer through the cloud, and a later move the pilot makes there wins', async () => {
      const cloud = new FakeCloud()
      const syncBoth = async (): Promise<void> => {
        for (const computer of [simPc, second, simPc]) {
          await runCursorSync(computer.db, cloud, SESSION, computer.dbPath, 'cloud')
        }
      }
      at('2026-11-19T09:00:00Z')
      createAircraft(simPc.db, bare)
      updateAircraft(simPc.db, { ...bare, id: onlyAircraft(simPc).id, currentIcao: 'WSSS' })
      await syncBoth()

      at('2026-12-04T13:38:00Z')
      fly('WSSS', 'EGLL')
      await syncBoth()
      expect(onlyAircraft(second).currentIcao).toBe('EGLL')

      at('2026-12-06T09:00:00Z')
      updateAircraft(second.db, { ...bare, id: onlyAircraft(second).id, currentIcao: 'VHHH' })
      await syncBoth()

      expect(onlyAircraft(simPc).currentIcao).toBe('VHHH')
    })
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

/** What the two computers hold of their one aircraft, without what is each computer's own. */
function shared(computer: Computer): Record<string, unknown> {
  const own = ['id', 'uuid', 'updatedAt', 'createdAt', 'fieldTimes']
  const row = computer.db.select().from(aircraft).all()[0]
  return Object.fromEntries(Object.entries(row).filter(([property]) => !own.includes(property)))
}

/** How many changes each database has counted: unchanged by a sync that has nothing to say. */
const counted = (computer: Computer): number => highestChangeSeq(computer.db)

/** Syncs over the link until both databases stop counting changes, and fails if they never do. */
async function settle(second: Computer, simPc: Computer): Promise<void> {
  for (let round = 0; round < 4; round++) {
    const before = [counted(simPc), counted(second)]
    at(`2026-12-01T10:0${round}:00Z`)
    await syncOverLink(second, simPc)
    if (counted(simPc) === before[0] && counted(second) === before[1]) return
  }
  throw new Error('The two computers never stopped sending rows to each other')
}

describe('two computers reach the same rows and then stop', () => {
  let simPc: Computer
  let second: Computer
  const bare = { registration: 'G-TEST', icaoType: 'A35K' }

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

  /** The same aircraft on both, paired: the second computer's row is the sim PC's. */
  async function paired(): Promise<void> {
    at('2026-11-10T09:00:00Z')
    createAircraft(simPc.db, bare)
    await syncOverLink(second, simPc)
  }

  const edit = (computer: Computer, changes: Partial<AircraftUpdate>) =>
    updateAircraft(computer.db, { ...bare, ...changes, id: onlyAircraft(computer).id })

  it('between computers set up on their own', async () => {
    await twoInstallations(simPc, second)

    await settle(second, simPc)

    expect(shared(second)).toEqual(shared(simPc))
    expect(shared(simPc)).toMatchObject(DETAILS)
  })

  it('when both hold a different airport at the same row time, as an airport set without a time left them', async () => {
    await paired()
    simPc.db.update(aircraft).set({ currentIcao: 'EGLL' }).run()
    second.db.update(aircraft).set({ currentIcao: 'VHHH' }).run()
    for (const computer of [simPc, second]) computer.db.update(aircraft).set({ fieldTimes: null }).run()
    at('2026-11-20T09:00:00Z')
    edit(simPc, {})
    edit(second, {})

    await settle(second, simPc)

    expect(onlyAircraft(second).currentIcao).toBe(onlyAircraft(simPc).currentIcao)
  })

  it('and a field cleared on one is cleared on the other', async () => {
    await paired()
    at('2026-11-11T09:00:00Z')
    edit(simPc, { operator: 'Test Air' })
    await settle(second, simPc)
    at('2026-11-12T09:00:00Z')
    edit(second, { operator: null })

    await settle(second, simPc)

    expect(onlyAircraft(simPc).operator).toBeNull()
  })

  it('and an aircraft brought out of retirement stays out', async () => {
    await paired()
    at('2026-11-11T09:00:00Z')
    retireAircraft(simPc.db, onlyAircraft(simPc).id)
    await settle(second, simPc)
    at('2026-11-12T09:00:00Z')
    unretireAircraft(second.db, onlyAircraft(second).id)

    await settle(second, simPc)

    expect(onlyAircraft(simPc).retiredAt).toBeNull()
  })

  it('and keeps the airframe id with the labels it was chosen with', async () => {
    await paired()
    at('2026-11-11T09:00:00Z')
    edit(simPc, { simbriefAirframeId: 'picked', simbriefAirframeEngines: 'GE', simbriefType: null })
    at('2026-11-12T09:00:00Z')
    edit(second, { simbriefType: 'A35K', simbriefAirframeId: null })

    await settle(second, simPc)

    expect(shared(simPc)).toMatchObject({
      simbriefAirframeId: null,
      simbriefAirframeEngines: null,
      simbriefType: 'A35K'
    })
    expect(shared(second)).toEqual(shared(simPc))
  })

  it('and a rename survives the deleted duplicate that still has the old registration', async () => {
    const old = { registration: 'G-OLDR', icaoType: 'A35K' }
    at('2026-09-07T19:00:00Z')
    createAircraft(simPc.db, old)
    await syncOverLink(second, simPc)
    at('2026-11-03T22:40:00Z')
    updateAircraft(second.db, { ...old, registration: 'G-NEWR', id: onlyAircraft(second).id })
    at('2026-11-08T21:51:00Z')
    const duplicate = { ...old, icaoType: 'A359', operator: 'Wrong Air' }
    deleteAircraft(second.db, createAircraft(second.db, duplicate).id)
    // Edited again, so the deleted duplicate is sent before the aircraft that took its place.
    at('2026-11-09T09:00:00Z')
    const kept = listAircraft(second.db).find((row) => row.registration === 'G-NEWR')!
    updateAircraft(second.db, { ...old, registration: 'G-NEWR', id: kept.id, currentIcao: 'EGLL' })

    await settle(second, simPc)

    const renamed = (computer: Computer) =>
      computer.db
        .select()
        .from(aircraft)
        .all()
        .find((row) => row.registration === 'G-NEWR')
    // Nothing of the removed duplicate reaches the aircraft that took its place, neither its deletion nor what was typed into it.
    const real = { deletedAt: null, icaoType: 'A35K', operator: null }
    expect(renamed(simPc)).toMatchObject(real)
    expect(renamed(second)).toMatchObject(real)
  })

  it.each(['second', 'sim PC'])(
    'and an aircraft live on one computer is live on both when the %s only had a removed copy of it',
    async (holder) => {
      const [removed, live] = holder === 'second' ? [second, simPc] : [simPc, second]
      at('2026-09-01T09:00:00Z')
      deleteAircraft(removed.db, createAircraft(removed.db, bare).id)
      at('2026-10-01T09:00:00Z')
      createAircraft(live.db, bare)

      await settle(second, simPc)

      expect(listAircraft(simPc.db)).toHaveLength(1)
      expect(listAircraft(second.db)).toHaveLength(1)

      // And removing it afterwards is a real removal, which reaches the other.
      at('2026-12-02T09:00:00Z')
      deleteAircraft(removed.db, onlyAircraft(removed).id)
      at('2026-12-03T09:00:00Z')
      await syncOverLink(second, simPc)

      expect(listAircraft(live.db)).toHaveLength(0)
    }
  )

  it('and a flight matched to one already here stays on the aircraft it was on', async () => {
    const route = { depIcao: 'EGLL', arrIcao: 'VHHH', actualOutUtc: '2026-10-01T12:00:00Z' }
    at('2026-11-01T09:00:00Z')
    // Imported here, so its aircraft has no time; tracked there, so theirs has one, and would win a merge.
    createHistoricalFlight(second.db, {
      ...route,
      aircraftId: createAircraft(second.db, { ...bare, registration: 'G-BBBB' }, { fillsGapsOnly: true }).id,
      flightNumber: 'BAW1',
      actualInUtc: '2026-10-01T21:00:00Z'
    })
    createFlight(second.db, { depIcao: 'VHHH', arrIcao: 'EGLL', aircraftId: onlyAircraft(second).id })
    const theirs = createAircraft(simPc.db, { ...bare, registration: 'G-AAAA' }).id
    // Another flight first, so their aircraft isn't an empty copy to be folded into ours.
    createFlight(simPc.db, { depIcao: 'RJAA', arrIcao: 'RKSI', aircraftId: theirs })
    createFlight(simPc.db, { ...route, aircraftId: theirs, status: 'completed' })

    await syncOverLink(second, simPc)

    const shared = second.db
      .select()
      .from(flight)
      .all()
      .find((row) => row.actualOutUtc === route.actualOutUtc)
    expect(listAircraft(second.db).find((plane) => plane.id === shared?.aircraftId)?.registration).toBe(
      'G-BBBB'
    )
  })

  it('and two computers that hold one flight on different aircraft stop sending it to each other', async () => {
    const route = { depIcao: 'EGLL', arrIcao: 'VHHH', flightNumber: 'BAW1' }
    const imported = (computer: Computer, registration: string, days: string[]) => {
      const plane = createAircraft(computer.db, { registration, icaoType: 'A35K' }, { fillsGapsOnly: true })
      for (const day of days) {
        createHistoricalFlight(computer.db, {
          ...route,
          aircraftId: plane.id,
          actualOutUtc: `2026-10-${day}T12:00:00Z`,
          actualInUtc: `2026-10-${day}T21:00:00Z`
        })
      }
    }
    at('2026-11-01T09:00:00Z')
    // Each holds 1 October on its own aircraft, which has another flight that syncs first, so neither is an empty copy to fold into the other.
    imported(simPc, 'G-AAAA', ['05', '01'])
    imported(second, 'G-BBBB', ['06', '01'])

    await settle(second, simPc)

    /** The registration the 1 October flight is on. */
    const flownBy = (computer: Computer) => {
      const shared = computer.db
        .select()
        .from(flight)
        .all()
        .find((row) => row.actualOutUtc === '2026-10-01T12:00:00Z')
      return listAircraft(computer.db).find((plane) => plane.id === shared?.aircraftId)?.registration
    }
    expect([flownBy(simPc), flownBy(second)]).toEqual(['G-AAAA', 'G-BBBB'])

    // A later change to the flight is sent through the alias, where the two aircraft meet with no time to choose between them.
    at('2026-12-02T09:00:00Z')
    for (const computer of [simPc, second]) {
      computer.db
        .update(flight)
        .set({ routeString: 'DCT CPT', updatedAt: new Date().toISOString() })
        .where(eq(flight.actualOutUtc, '2026-10-01T12:00:00Z'))
        .run()
    }
    await settle(second, simPc)
    expect([flownBy(simPc), flownBy(second)]).toEqual(['G-AAAA', 'G-BBBB'])
    for (const computer of [simPc, second]) {
      expect(computer.db.select().from(flight).all()).toHaveLength(3)
    }
  })

  it('through a cloud that keeps whole rows', async () => {
    await twoInstallations(simPc, second)
    const cloud = new FakeCloud()
    const sync = async (computer: Computer) =>
      runCursorSync(computer.db, cloud, SESSION, computer.dbPath, 'cloud')
    for (let round = 0; round < 3; round++) {
      at(`2026-12-01T10:0${round}:00Z`)
      await sync(simPc)
      await sync(second)
    }
    const before = [counted(simPc), counted(second)]
    await sync(simPc)
    await sync(second)

    expect([counted(simPc), counted(second)]).toEqual(before)
    expect(shared(second)).toEqual(shared(simPc))
    expect(shared(simPc)).toMatchObject(DETAILS)
  })

  it('and an imported flight fills what is empty without replacing what was tracked', async () => {
    const route = { depIcao: 'EGLL', arrIcao: 'VHHH', actualOutUtc: '2026-10-01T12:00:00Z' }
    at('2026-10-02T08:00:00Z')
    const { id } = createAircraft(simPc.db, bare)
    createFlight(simPc.db, { ...route, aircraftId: id, status: 'completed', routeString: 'DCT CPT' })
    at('2026-11-08T14:00:00Z')
    createHistoricalFlight(second.db, {
      ...route,
      aircraftId: createAircraft(second.db, bare, { fillsGapsOnly: true }).id,
      flightNumber: 'BAW1',
      actualInUtc: '2026-10-01T21:00:00Z'
    })

    await settle(second, simPc)

    const kept = simPc.db.select().from(flight).all()
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ routeString: 'DCT CPT', flightNumber: 'BAW1' })
    expect(second.db.select().from(flight).all()[0]).toMatchObject({
      routeString: 'DCT CPT',
      flightNumber: 'BAW1'
    })
  })
})
