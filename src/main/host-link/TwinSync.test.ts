import { SYNC_TABLES } from '../backend/sync-client'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { createDb, type WingLogDb } from '../db/client'
import { createAircraft, listAircraft } from '../db/aircraft-repo'
import { completeFlight, createFlight, getFlightUuidById } from '../db/flight-repo'
import { createTrackPoint, listTrackPoints } from '../db/track-point-repo'
import type { SyncRow } from '../backend/sync-client'
import {
  getKnownCounter,
  getPullCursor,
  getPushCursor,
  highestChangeSeq,
  ownEpoch
} from '../db/sync-change-repo'
import { TRACK_PAGE_ROWS, twinSyncDeviceQueries, twinSyncQueries } from '../lan/twin-sync'
import {
  getSetting,
  getSimbriefUsername,
  getWeightUnit,
  setSimbriefUsername,
  setWeightUnit
} from '../db/settings-repo'
import { readCounterMark, reconcileCounterMark } from '../sync/counter-mark'
import { localSyncVersion, SYNC_PROTOCOL_VERSION, type SyncVersion } from '../sync/sync-version'
import { chunkRows, LanSyncClient, PUSH_CHUNK_ROWS } from './lan-sync-client'
import { syncTrackPoints } from './track-point-sync'
import { RETRY_FIRST_MS, TwinSync } from './TwinSync'

vi.mock('../logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

function freshDb(): WingLogDb {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  return db
}

describe('LanSyncClient and the host’s lookups, end to end between two databases', () => {
  let host: WingLogDb
  let client: WingLogDb
  let dir: string
  let asked: { name: string; args: unknown[] }[]

  beforeEach(() => {
    host = freshDb()
    client = freshDb()
    dir = mkdtempSync(join(tmpdir(), 'winglog-twin-'))
    asked = []
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /** A link in which the client asks the host's own lookups, through JSON as the socket would; the host knows this client as device 1. */
  function link(twin: WingLogDb = client, deviceId = 1): TwinSync {
    const queries = twinSyncQueries(host)
    const deviceQueries = twinSyncDeviceQueries(host, join(dir, 'host.db'))
    const ask = (name: string, ...args: unknown[]): Promise<unknown> => {
      const sent = JSON.parse(JSON.stringify(args)) as unknown[]
      asked.push({ name, args: sent })
      const answer = deviceQueries[name] ? deviceQueries[name](deviceId, ...sent) : queries[name](...sent)
      // A lookup may answer later (a push is applied a few rows at a time).
      return Promise.resolve(answer).then((value) => JSON.parse(JSON.stringify(value)))
    }
    return new TwinSync({
      db: twin,
      dbPath: join(dir, `client-${deviceId}.db`),
      client: new LanSyncClient(ask, () => 'twin-epoch'),
      canSync: () => true
    })
  }

  const addAircraft = (db: WingLogDb, registration: string): void => {
    createAircraft(db, { registration, icaoType: 'A320' })
  }
  const registrations = (db: WingLogDb): string[] =>
    listAircraft(db)
      .map((a) => a.registration)
      .sort()

  it('notes a snapshot on both computers before their first sync, and takes a new one here for a new sim PC', async () => {
    const sync = link()
    await sync.run()
    expect(getSetting(client, 'beforeFirstSync:host')).toBeDefined()
    expect(getSetting(host, 'beforeFirstSync:twin:1')).toBeDefined()

    sync.forgetCursors()
    expect(getSetting(client, 'beforeFirstSync:host')).toBeUndefined()
  })

  it('brings a new client level with the host, and the host with what the client made', async () => {
    addAircraft(host, 'G-HOST')
    addAircraft(client, 'G-MACX')
    const sync = link()
    await sync.run()
    expect(sync.status().state).toBe('idle')
    expect(sync.status().lastSyncedAt).not.toBeNull()
    expect(registrations(client)).toEqual(['G-HOST', 'G-MACX'])
    expect(registrations(host)).toEqual(['G-HOST', 'G-MACX'])
  })

  it('takes the sim PC’s SimBrief username and units at the first sync after pairing, and never again', async () => {
    setSimbriefUsername(host, 'example-pilot')
    setWeightUnit(host, 'kg')
    const sync = link()
    sync.forgetCursors()
    await sync.run()
    expect(getSimbriefUsername(client)).toBe('example-pilot')
    expect(getWeightUnit(client)).toBe('kg')
    setSimbriefUsername(host, 'another-name')
    asked.length = 0
    await sync.run()
    expect(asked.map((a) => a.name)).not.toContain('settings.atPairing')
    expect(getSimbriefUsername(client)).toBe('example-pilot')
  })

  it('does not ask for the settings on a computer that has not just paired', async () => {
    setSimbriefUsername(host, 'example-pilot')
    await link().run()
    expect(asked.map((a) => a.name)).not.toContain('settings.atPairing')
    expect(getSimbriefUsername(client)).toBeUndefined()
  })

  it('asks at the next start when the app was closed between pairing and the first sync', async () => {
    setSimbriefUsername(host, 'example-pilot')
    link().forgetCursors()
    await link().run()
    expect(getSimbriefUsername(client)).toBe('example-pilot')
  })

  it('syncs only what changed the second time, from cursors of its own', async () => {
    addAircraft(host, 'G-ONE')
    const sync = link()
    await sync.run()
    const firstCursor = getPullCursor(client, 'host', 'aircraft')
    expect(firstCursor).toBeGreaterThan(0)
    addAircraft(host, 'G-TWO')
    asked.length = 0
    await sync.run()
    expect(registrations(client)).toEqual(['G-ONE', 'G-TWO'])
    expect(asked.find((a) => a.name === 'sync.pull' && a.args[0] === 'aircraft')?.args[1]).toBe(firstCursor)
    // The cloud account's cursors are untouched, and the host's rows were not sent back to it.
    expect(getPullCursor(client, 'cloud', 'aircraft')).toBeNull()
    expect(getPushCursor(client, 'cloud', 'aircraft')).toBe(0)
    expect(asked.filter((a) => a.name === 'sync.push')).toEqual([])
  })

  it('sends a new sim PC database everything when the twin pairs again, and forgets nothing it has not been asked to (audit M8)', async () => {
    addAircraft(host, 'G-HOST')
    addAircraft(client, 'G-MACX')
    const first = link()
    await first.run()
    await first.run()
    expect(getPullCursor(client, 'host', 'aircraft')).toBeGreaterThan(0)
    expect(getPushCursor(client, 'host', 'aircraft')).toBeGreaterThan(0)

    // Pairing again, or forgetting the sim PC, drops the cursors kept for the old one.
    first.forgetCursors()
    expect(getPullCursor(client, 'host', 'aircraft')).toBeNull()
    expect(getPushCursor(client, 'host', 'aircraft')).toBe(0)
    // The cloud account's cursors are not the sim PC's to drop.
    expect(getPullCursor(client, 'cloud', 'aircraft')).toBeNull()

    // The sim PC now keeps a new, empty database: the twin sends it every row.
    host = freshDb()
    await link().run()
    // G-HOST came from the old sim PC, which is gone: it is sent too, not only what was made here (review of M8).
    expect(registrations(host)).toEqual(['G-HOST', 'G-MACX'])
  })

  it('starts a second twin again too when the sim PC’s database is restored from a backup (review of M8)', async () => {
    const opened = createDb(join(dir, 'host-live.db'))
    migrate(opened.db, { migrationsFolder: 'drizzle' })
    host = opened.db
    const mac2 = freshDb()
    addAircraft(host, 'G-HOST')
    await link(client, 1).run()
    await link(mac2, 2).run()
    await opened.sqlite.backup(join(dir, 'host-backup.db'))

    // After the backup the first twin sends three; the second takes them and sends one of its own that the first never takes.
    for (const registration of ['G-ONEA', 'G-ONEB', 'G-ONEC']) addAircraft(client, registration)
    await link(client, 1).run()
    addAircraft(mac2, 'G-TWOA')
    await link(mac2, 2).run()

    // The backup is put back. The first twin, which made four more meanwhile, syncs first: its re-send takes the counter past everything the
    // second twin has seen, so only the new epoch tells the second one.
    opened.sqlite.close()
    const restored = createDb(join(dir, 'host-backup.db'))
    host = restored.db
    for (const registration of ['G-ONED', 'G-ONEE', 'G-ONEF', 'G-ONEG']) addAircraft(client, registration)
    await link(client, 1).run()
    await link(mac2, 2).run()
    await link(client, 1).run()

    expect(registrations(host)).toContain('G-TWOA')
    expect(registrations(host)).toHaveLength(9)
    expect(registrations(client)).toEqual(registrations(host))
    expect(registrations(mac2)).toEqual(registrations(host))
    // Windows will not delete the folder while a database in it is open.
    restored.sqlite.close()
  })

  it('also starts the sim PC again on its own when its database is new and the cursors were kept (no pairing between)', async () => {
    addAircraft(client, 'G-MACX')
    addAircraft(client, 'G-MACY')
    addAircraft(client, 'G-MACZ')
    const first = link()
    await first.run()
    await first.run()
    expect(registrations(host)).toEqual(['G-MACX', 'G-MACY', 'G-MACZ'])

    // A restored or new database on the sim PC, with a counter that starts low.
    host = freshDb()
    addAircraft(host, 'G-NEWH')
    await link().run()

    expect(registrations(host)).toEqual(['G-MACX', 'G-MACY', 'G-MACZ', 'G-NEWH'])
    expect(registrations(client)).toEqual(['G-MACX', 'G-MACY', 'G-MACZ', 'G-NEWH'])
  })

  it('pages a long table across the link', async () => {
    for (let i = 0; i < 260; i++) addAircraft(host, `G-${String(i).padStart(4, '0')}`)
    await link().run()
    expect(listAircraft(client)).toHaveLength(260)
  })

  it('does not hand a client back the rows it pushed, but hands them to another', async () => {
    addAircraft(client, 'G-MACX')
    await link().run()
    expect(registrations(host)).toEqual(['G-MACX'])
    // The host gives device 1 nothing it did not already have; device 2 would be given the Mac's row.
    const deviceQueries = twinSyncDeviceQueries(host, join(dir, 'host.db'))
    const page = (device: number) =>
      deviceQueries['sync.pull'](device, 'aircraft', null, {
        seen: null,
        epoch: null,
        selfEpoch: 'twin-epoch'
      }) as { rows: SyncRow[] }
    expect(page(1).rows).toEqual([])
    expect(page(2).rows).toHaveLength(1)
  })
})

describe('chunkRows', () => {
  const row = (i: number, size = 10): SyncRow => ({
    uuid: `u${i}`,
    updatedAt: '2026-11-08T00:00:00.000Z',
    data: 'x'.repeat(size)
  })

  it('keeps rows in order and splits by count', () => {
    const rows = Array.from({ length: PUSH_CHUNK_ROWS * 2 + 1 }, (_, i) => row(i))
    const chunks = chunkRows(rows)
    expect(chunks.map((chunk) => chunk.length)).toEqual([PUSH_CHUNK_ROWS, PUSH_CHUNK_ROWS, 1])
    expect(chunks.flat()).toEqual(rows)
  })

  it('splits by size, and puts one very large row on its own', () => {
    const chunks = chunkRows([row(1, 1_500_000), row(2, 1_500_000), row(3, 100)])
    expect(chunks.map((chunk) => chunk.map((r) => r.uuid))).toEqual([['u1'], ['u2', 'u3']])
    expect(chunkRows([])).toEqual([])
  })
})

describe('LanSyncClient says this computer’s own epoch (review of 2026-11-17, finding 3)', () => {
  const row = { uuid: 'a', updatedAt: 't', data: '{}' }

  it('sends it with each pull inside the counter it knows, and with each push as a third argument', async () => {
    const ask = vi.fn(() =>
      Promise.resolve({ rows: [], cursor: 0, more: false, head: 0, epoch: 'e', upserted: [], rejected: [] })
    )
    const client = new LanSyncClient(ask, () => 'my-epoch')

    await client.syncPullPage('', '', 'aircraft', 4, { seen: 9, epoch: 'host-epoch' })
    await client.syncPush('', '', 'aircraft', [row])

    expect(ask).toHaveBeenNthCalledWith(1, 'sync.pull', 'aircraft', 4, {
      seen: 9,
      epoch: 'host-epoch',
      selfEpoch: 'my-epoch'
    })
    expect(ask).toHaveBeenNthCalledWith(2, 'sync.push', 'aircraft', [row], 'my-epoch')
  })
})

describe('LanSyncClient refuses what is not rows', () => {
  const pull = (answer: unknown) =>
    new LanSyncClient(
      () => Promise.resolve(answer),
      () => 'twin-epoch'
    ).syncPullPage('', '', 'aircraft', null, {
      seen: null,
      epoch: null
    })

  it('on a pull that is not a page, a row that is not a row, or a cursor that is not a counter', async () => {
    const counted = { head: 7, epoch: 'e-1' }
    await expect(pull('nope')).rejects.toThrow('not rows')
    await expect(pull({ rows: [{ uuid: 'a' }], cursor: 1, more: false, ...counted })).rejects.toThrow(
      'not a row'
    )
    for (const bad of [
      { rows: [], more: false, ...counted },
      { rows: [], cursor: -1, more: false, ...counted },
      { rows: [], cursor: 1, ...counted }
    ]) {
      await expect(pull(bad)).rejects.toThrow('not rows')
    }
    for (const head of [-1, 1.5, '3', null]) {
      await expect(pull({ rows: [], cursor: 3, more: true, head, epoch: 'e-1' })).rejects.toThrow('not rows')
    }
    // The sim PC runs the same sync version, so a page always says its highest change number and its epoch: one that leaves either out is refused.
    await expect(pull({ rows: [], cursor: 3, more: false, epoch: 'e-1' })).rejects.toThrow('not rows')
    await expect(pull({ rows: [], cursor: 3, more: false, head: 7 })).rejects.toThrow('not rows')
    await expect(pull({ rows: [], cursor: 3, more: false, ...counted })).resolves.toEqual({
      rows: [],
      cursor: 3,
      more: false,
      head: 7,
      epoch: 'e-1'
    })
    for (const epoch of [5, '', 'x'.repeat(65), null]) {
      await expect(pull({ rows: [], cursor: 3, more: false, head: 7, epoch })).rejects.toThrow('not rows')
    }
  })

  it('on a push whose answer is not a result', async () => {
    const client = new LanSyncClient(
      () => Promise.resolve({ upserted: 'x' }),
      () => 'twin-epoch'
    )
    await expect(
      client.syncPush('', '', 'aircraft', [{ uuid: 'a', updatedAt: 'b', data: '{}' }])
    ).rejects.toThrow('not a result')
  })

  it('passes on the highest head of a push’s chunks, and refuses one that is not a counter (review of M8)', async () => {
    const rows = Array.from({ length: PUSH_CHUNK_ROWS + 1 }, (_, i) => ({
      uuid: `u${i}`,
      updatedAt: 't',
      data: '{}'
    }))
    const heads = [40, 41]
    const client = new LanSyncClient(
      () => Promise.resolve({ upserted: [], rejected: [], head: heads.shift() }),
      () => 'twin-epoch'
    )
    await expect(client.syncPush('', '', 'aircraft', rows)).resolves.toEqual({
      upserted: [],
      rejected: [],
      head: 41
    })
    // The sim PC runs the same sync version, so an answer with no head is refused.
    const headless = new LanSyncClient(
      () => Promise.resolve({ upserted: ['a'], rejected: [] }),
      () => 'twin-epoch'
    )
    await expect(headless.syncPush('', '', 'aircraft', rows.slice(0, 1))).rejects.toThrow('not a result')
    for (const head of [-1, 'x', null]) {
      const bad = new LanSyncClient(
        () => Promise.resolve({ upserted: [], rejected: [], head }),
        () => 'twin-epoch'
      )
      await expect(bad.syncPush('', '', 'aircraft', rows.slice(0, 1))).rejects.toThrow('not a result')
    }
  })

  it('on a version that is not a version', async () => {
    await expect(
      new LanSyncClient(
        () => Promise.resolve({ protocol: 'x' }),
        () => 'twin-epoch'
      ).version()
    ).rejects.toThrow('not a version')
    await expect(
      new LanSyncClient(
        () => Promise.resolve({ protocol: 2, schema: 44 }),
        () => 'twin-epoch'
      ).version()
    ).resolves.toEqual({
      protocol: 2,
      schema: 44
    })
  })
})

/** A track point of a flight, for a recorded track to be sent. */
function trackPointRow(flightId: number, i: number) {
  return {
    flightId,
    tsUtc: new Date(Date.UTC(2026, 10, 8, 12, 0, i)).toISOString(),
    latitude: 51 + i / 1000,
    longitude: -0.4,
    altitudeM: 100 + i,
    pressureAltitudeM: null,
    altitudeAglM: 0,
    indicatedAirspeedMs: 70,
    machSpeed: 0.2,
    groundSpeedMs: 70,
    verticalSpeedMs: 0,
    headingTrueDeg: 270,
    pitchDeg: 0,
    bankDeg: 0,
    phase: 'climb' as const,
    onGround: false,
    fuelKg: 5000,
    gForce: 1,
    windSpeedMs: 0,
    windDirectionDeg: 0,
    resumeSegment: 0,
    simRate: 1,
    excludedReason: null
  }
}

describe('TwinSync', () => {
  function sync(
    overrides: {
      canSync?: () => boolean
      fail?: boolean
      hostVersion?: { protocol: number; schema: number }
      afterSync?: () => Promise<unknown>
    } = {}
  ) {
    let calls = 0
    let release: () => void = () => {}
    const db = freshDb()
    const ask = vi.fn(async (name: string) => {
      calls += 1
      if (overrides.fail) throw new Error('down')
      if (calls === 1) await new Promise<void>((resolve) => (release = resolve))
      if (name === 'sync.version') return overrides.hostVersion ?? localSyncVersion(db)
      return name === 'sync.pull'
        ? { rows: [], cursor: 0, more: false, head: 0, epoch: 'e' }
        : { upserted: [], rejected: [], head: 0 }
    })
    const dir = mkdtempSync(join(tmpdir(), 'winglog-twin-'))
    const twin = new TwinSync({
      db,
      dbPath: join(dir, 'winglog.db'),
      client: new LanSyncClient(ask, () => 'twin-epoch'),
      canSync: overrides.canSync ?? (() => true),
      afterSync: overrides.afterSync
    })
    const states: string[] = []
    twin.onChange(() => states.push(twin.status().state))
    return {
      twin,
      ask,
      states,
      db,
      release: () => release(),
      cleanup: () => rmSync(dir, { recursive: true, force: true })
    }
  }

  it('runs one sync at a time, and once more when asked during one', async () => {
    const { twin, ask, release, states, cleanup } = sync()
    const first = twin.run()
    const during = [twin.run(), twin.run()]
    release()
    await first
    // Whoever asked during the sync hears how the next one went.
    expect(await Promise.all(during)).toEqual([true, true])
    // Five tables pulled in the first run, five again in the one asked for while it ran, however many times it was asked.
    expect(ask.mock.calls.filter(([name]) => name === 'sync.pull')).toHaveLength(2 * SYNC_TABLES.length)
    expect(states).toEqual(['syncing', 'idle', 'syncing', 'idle'])
    cleanup()
  })

  it('forgets the sim PC’s cursors again when a sync under way while they were forgotten ends, so it cannot save the old ones (review of M8)', async () => {
    const { twin, db, release, cleanup } = sync()
    const running = twin.run()
    // Pairing with another sim PC while the sync with the old one is waiting on an answer.
    twin.forgetCursors()
    release()
    await running
    // The old sync's pages would have left cursors behind; they are gone.
    expect(getPullCursor(db, 'host', 'aircraft')).toBeNull()
    expect(getPushCursor(db, 'host', 'aircraft')).toBe(0)
    cleanup()
  })

  it('asks the sim PC nothing more, and takes nothing from an answer that was on its way, once the sim PC was forgotten during the sync (review of 2026-11-17)', async () => {
    const { twin, ask, db, release, cleanup } = sync()
    const running = twin.run()
    // Pairing with another sim PC while the sync with the old one waits on its first answer.
    twin.forgetCursors()
    release()
    await running

    // Only the question that was already out: the new connection is never asked a page or given a row of the old sync.
    expect(ask.mock.calls.map(([name]) => name)).toEqual(['sync.version'])
    expect(twin.status().state).toBe('error')
    expect(getKnownCounter(db, 'host')).toEqual({ seen: null, epoch: null })
    cleanup()
  })

  it('asks the sim PC nothing more when it is forgotten between two of its answers, and syncs normally at the next sync', async () => {
    const { twin, ask, release, cleanup } = sync()
    const running = twin.run()
    release()
    await running
    ask.mockClear()
    // Forgotten before the next sync starts: that sync is not affected.
    twin.forgetCursors()
    await expect(twin.run()).resolves.toBe(true)
    expect(ask.mock.calls.filter(([name]) => name === 'sync.pull')).toHaveLength(SYNC_TABLES.length)
    cleanup()
  })

  it('stores nothing from a malformed answer, still syncs, and asks again next time', async () => {
    const { twin, ask, db, release, cleanup } = sync()
    twin.forgetCursors()
    const first = twin.run()
    release()
    await expect(first).resolves.toBe(true)
    // The stand-in answers the settings lookup with a push result, which is not settings.
    expect(ask.mock.calls.map(([name]) => name)).toContain('settings.atPairing')
    expect(getSimbriefUsername(db)).toBeUndefined()
    ask.mockClear()
    await twin.run()
    expect(ask.mock.calls.map(([name]) => name)).toContain('settings.atPairing')
    cleanup()
  })

  it('does nothing while the link is down', async () => {
    const { twin, ask, cleanup } = sync({ canSync: () => false })
    await twin.run()
    expect(ask).not.toHaveBeenCalled()
    expect(twin.status()).toEqual({ state: 'idle', lastSyncedAt: null, problem: null })
    cleanup()
  })

  it('says it failed, keeps the last good time, and does not throw', async () => {
    const { twin, cleanup } = sync({ fail: true })
    await expect(twin.run()).resolves.toBe(false)
    expect(twin.status()).toEqual({ state: 'error', lastSyncedAt: null, problem: null })
    twin.stop()
    cleanup()
  })

  it('tries a failed sync again, waiting twice as long after each failure', async () => {
    vi.useFakeTimers()
    const { twin, ask, cleanup } = sync({ fail: true })
    await twin.run()
    expect(ask).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS)
    expect(ask).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS)
    expect(ask).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS)
    expect(ask).toHaveBeenCalledTimes(3)
    twin.stop()
    vi.useRealTimers()
    cleanup()
  })

  it.each([
    ['an older sim PC', -1, 'update-sim-pc'],
    ['a newer sim PC', 1, 'update-this-computer']
  ] as const)('does not sync with %s, and says which computer to update', async (_name, offset, problem) => {
    const local = localSyncVersion(freshDb())
    const { twin, ask, release, cleanup } = sync({
      hostVersion: { protocol: local.protocol, schema: local.schema + offset }
    })
    const done = twin.run()
    release()
    await expect(done).resolves.toBe(false)
    expect(twin.status()).toEqual({ state: 'error', lastSyncedAt: null, problem })
    expect(ask.mock.calls.map(([name]) => name)).toEqual(['sync.version'])
    cleanup()
  })

  it('names the protocol as the thing to update when that is what differs', async () => {
    const local = localSyncVersion(freshDb())
    const { twin, release, cleanup } = sync({
      hostVersion: { protocol: local.protocol + 1, schema: local.schema }
    })
    const done = twin.run()
    release()
    await done
    expect(twin.status().problem).toBe('update-this-computer')
    cleanup()
  })

  it('names the sim PC as the one to update when its protocol is the lower one, after the version bump too', async () => {
    const local = localSyncVersion(freshDb())
    expect(local.protocol).toBe(SYNC_PROTOCOL_VERSION)
    const { twin, release, cleanup } = sync({
      hostVersion: { protocol: local.protocol - 1, schema: local.schema }
    })
    const done = twin.run()
    release()
    await done
    expect(twin.status().problem).toBe('update-sim-pc')
    cleanup()
  })

  it('clears the problem when the next sync finds the versions level', async () => {
    const { twin, release, cleanup } = sync()
    const done = twin.run()
    release()
    await done
    expect(twin.status()).toMatchObject({ state: 'idle', problem: null })
    cleanup()
  })

  it('waits after a write so a burst is one sync, and a later ask moves it', async () => {
    vi.useFakeTimers()
    const { twin, ask, release, cleanup } = sync()
    twin.syncSoon(2000)
    await vi.advanceTimersByTimeAsync(1500)
    twin.syncSoon(2000)
    await vi.advanceTimersByTimeAsync(1500)
    expect(ask).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(600)
    expect(ask).toHaveBeenCalledTimes(1)
    release()
    twin.stop()
    vi.useRealTimers()
    cleanup()
  })
  describe('answers that are not objects at all', () => {
    it('a page whose row is null, and a version that is null or text', async () => {
      const pull = new LanSyncClient(
        () => Promise.resolve({ rows: [null], cursor: 1, more: false, head: 1, epoch: 'e' }),
        () => 'twin-epoch'
      )
      await expect(pull.syncPullPage('', '', 'aircraft', null, { seen: null, epoch: null })).rejects.toThrow(
        'not a row'
      )
      for (const answer of [null, 'v2']) {
        await expect(
          new LanSyncClient(
            () => Promise.resolve(answer),
            () => 'twin-epoch'
          ).version()
        ).rejects.toThrow('not a version')
      }
    })
  })
  it('can be stopped twice (a cancelled quit fires before-quit again)', async () => {
    vi.useFakeTimers()
    const { twin, ask, cleanup } = sync()
    twin.syncSoon(2000)
    twin.stop()
    expect(() => twin.stop()).not.toThrow()
    await vi.advanceTimersByTimeAsync(5000)
    expect(ask).not.toHaveBeenCalled()
    vi.useRealTimers()
    cleanup()
  })
  it('stops a sync that is waiting to start', async () => {
    vi.useFakeTimers()
    const { twin, ask, cleanup } = sync()
    twin.syncSoon(2000)
    twin.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(ask).not.toHaveBeenCalled()
    vi.useRealTimers()
    cleanup()
  })

  it('does not hold the sync back for the tracks of completed flights, and brings them one pass at a time', async () => {
    let finishTracks: () => void = () => {}
    const afterSync = vi.fn(() => new Promise<void>((resolve) => (finishTracks = resolve)))
    const { twin, release, cleanup } = sync({ afterSync })
    const first = twin.run()
    release()
    // The sync is over, and whoever waited for it (Fly) is released, while the tracks are still coming.
    await expect(first).resolves.toBe(true)
    expect(afterSync).toHaveBeenCalledTimes(1)
    expect(twin.status().state).toBe('idle')
    // Another sync while the tracks are still coming does not start a second pass.
    await twin.run()
    expect(afterSync).toHaveBeenCalledTimes(1)
    finishTracks()
    await new Promise((resolve) => setImmediate(resolve))
    await twin.run()
    expect(afterSync).toHaveBeenCalledTimes(2)
    cleanup()
  })

  /** Sets up a sync whose first track pass is cut off by the sim PC being forgotten; the new sim PC runs `newHostVersion`. */
  async function cutOffTrackPass(newHostVersion: (db: WingLogDb) => SyncVersion): Promise<{
    stored: number
    asked: string[]
    versionAsks: number
  }> {
    // A flight with two pages of track on the old sim PC; the new sim PC has no track for it.
    const oldHost = freshDb()
    const newHost = freshDb()
    const aircraft = createAircraft(oldHost, { registration: 'G-HOST', icaoType: 'A320' }).id
    const made = createFlight(oldHost, {
      aircraftId: aircraft,
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      status: 'active'
    })
    for (let i = 0; i < TRACK_PAGE_ROWS + 5; i++)
      createTrackPoint(oldHost, trackPointRow(made.id, i) as never)
    completeFlight(oldHost, made.id, 3000)
    const uuid = getFlightUuidById(oldHost, made.id) as string

    const db = freshDb()
    const dir = mkdtempSync(join(tmpdir(), 'winglog-twin-'))
    const copy = createFlight(db, {
      aircraftId: createAircraft(db, { registration: 'G-HOST', icaoType: 'A320' }).id,
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      status: 'completed'
    })
    db.run(`UPDATE flight SET uuid = '${uuid}' WHERE id = ${copy.id}` as never)

    // The tracks are asked of whichever sim PC is current, as the link does; the first page of the old one's track is the last thing it says.
    let current = oldHost
    const asked: string[] = []
    let versionAsks = 0
    const track = new TwinSync({
      db,
      dbPath: join(dir, 'winglog.db'),
      client: new LanSyncClient(
        (name) =>
          Promise.resolve(
            name === 'sync.version'
              ? (versionAsks++, current === oldHost ? localSyncVersion(db) : newHostVersion(db))
              : name === 'sync.pull'
                ? { rows: [], cursor: 0, more: false, head: 0, epoch: 'e' }
                : { upserted: [], rejected: [], head: 0 }
          ),
        () => 'twin-epoch'
      ),
      canSync: () => true,
      afterSync: (guard) =>
        syncTrackPoints(
          db,
          guard(async (name, ...args) => {
            asked.push(name)
            const answer = JSON.parse(
              JSON.stringify(twinSyncQueries(current)[name](...JSON.parse(JSON.stringify(args))))
            ) as unknown
            if (name === 'sync.trackPoints' && current === oldHost) {
              // Pairing with the new sim PC while the old one's first page is on its way.
              current = newHost
              track.forgetCursors()
            }
            return answer
          })
        )
    })
    await track.run()
    // The cut-off pass ends and the one after it is begun, if it is to be begun, by a sync of its own.
    await vi.waitFor(() => expect(versionAsks).toBe(2))
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
    const stored = listTrackPoints(db, copy.id).length
    rmSync(dir, { recursive: true, force: true })
    return { stored, asked, versionAsks }
  }

  it('stops bringing tracks when the sim PC is forgotten part-way through one, and begins again with the new sim PC through a sync of its own (review of 2026-11-17)', async () => {
    const { stored, asked, versionAsks } = await cutOffTrackPass((db) => localSyncVersion(db))
    // The first page of the old sim PC's track was never stored: a track of one page and a half, finished, is not mended by the next sync.
    expect(stored).toBe(0)
    // The new pass came by the version check (it is a sync, not a bare pass), and asked the new sim PC, which has no track for it.
    expect(versionAsks).toBe(2)
    expect(asked.filter((name) => name === 'sync.trackedFlights')).toHaveLength(2)
    expect(asked.filter((name) => name === 'sync.trackPoints')).toHaveLength(1)
  })

  it('asks a new sim PC on a different version for no tracks after the pass was cut off (review of 2026-11-17)', async () => {
    const { stored, asked, versionAsks } = await cutOffTrackPass((db) => ({
      ...localSyncVersion(db),
      protocol: localSyncVersion(db).protocol + 1
    }))
    expect(stored).toBe(0)
    // The version was asked of the new sim PC, and since it differs nothing else was.
    expect(versionAsks).toBe(2)
    expect(asked.filter((name) => name === 'sync.trackedFlights')).toHaveLength(1)
    expect(asked.filter((name) => name === 'sync.trackPoints')).toHaveLength(1)
  })

  it('counts the sync as good even when bringing the tracks of completed flights fails afterwards', async () => {
    const { twin, release, cleanup } = sync({ afterSync: () => Promise.reject(new Error('tracks')) })
    const done = twin.run()
    release()
    await expect(done).resolves.toBe(true)
    expect(twin.status().state).toBe('idle')
    cleanup()
  })
})

/** A computer with its database on disk in a folder of its own, so the counter mark kept beside the database is its own. */
class Machine {
  readonly dir = mkdtempSync(join(tmpdir(), 'winglog-machine-'))
  readonly path = join(this.dir, 'winglog.db')
  private handle = createDb(this.path)

  constructor() {
    migrate(this.handle.db, { migrationsFolder: 'drizzle' })
  }

  get db(): WingLogDb {
    return this.handle.db
  }

  async backup(name: string): Promise<void> {
    await this.handle.sqlite.backup(join(this.dir, name))
  }

  /** Puts a backup back as the database and starts the app on it, as a launch does. */
  restore(name: string): void {
    this.handle.sqlite.close()
    for (const suffix of ['-wal', '-shm']) rmSync(this.path + suffix, { force: true })
    copyFileSync(join(this.dir, name), this.path)
    this.handle = createDb(this.path)
    reconcileCounterMark(this.handle.db, this.path)
  }

  close(): void {
    this.handle.sqlite.close()
    rmSync(this.dir, { recursive: true, force: true })
  }
}

describe('a computer restored from a backup, over the link (review of 2026-11-17)', () => {
  let host: Machine
  let twin: Machine

  beforeEach(() => {
    host = new Machine()
    twin = new Machine()
  })
  afterEach(() => {
    host.close()
    twin.close()
  })

  /** A sync of the twin with the host, which knows the twin as device 1. */
  function sync(): TwinSync {
    const queries = twinSyncQueries(host.db)
    const deviceQueries = twinSyncDeviceQueries(host.db, host.path)
    const ask = (name: string, ...args: unknown[]): Promise<unknown> => {
      const sent = JSON.parse(JSON.stringify(args)) as unknown[]
      const answer = deviceQueries[name] ? deviceQueries[name](1, ...sent) : queries[name](...sent)
      return Promise.resolve(answer).then((value) => JSON.parse(JSON.stringify(value)))
    }
    return new TwinSync({
      db: twin.db,
      dbPath: twin.path,
      client: new LanSyncClient(ask, () => ownEpoch(twin.db)),
      canSync: () => true
    })
  }
  const add = (machine: Machine, ...registrations: string[]): void => {
    for (const registration of registrations) createAircraft(machine.db, { registration, icaoType: 'A320' })
  }
  const registrations = (machine: Machine): string[] =>
    listAircraft(machine.db)
      .map((a) => a.registration)
      .sort()

  it('notes the twin’s own counter in its mark when a sync ends, even one that fails', async () => {
    add(twin, 'G-MACA')
    await sync().run()
    expect(readCounterMark(twin.path)).toBe(highestChangeSeq(twin.db))

    add(twin, 'G-MACB')
    host.close()
    await sync().run()
    expect(readCounterMark(twin.path)).toBe(highestChangeSeq(twin.db))
  })

  it('gives a twin restored from its own backup the rows it made after it, which the sim PC holds as the twin’s own (finding 3)', async () => {
    add(host, 'G-HOST')
    await sync().run()
    await twin.backup('before.db')
    add(twin, 'G-MACA')
    await sync().run()
    await sync().run()
    expect(registrations(host)).toEqual(['G-HOST', 'G-MACA'])

    twin.restore('before.db')
    expect(registrations(twin)).toEqual(['G-HOST'])
    await sync().run()
    await sync().run()

    expect(registrations(twin)).toEqual(['G-HOST', 'G-MACA'])
    expect(registrations(host)).toEqual(['G-HOST', 'G-MACA'])
  })

  it('finds a twin restored to before a push when the app died during that push, before the sync ended (review of 2026-11-17)', async () => {
    add(twin, 'G-MACA')
    await sync().run()
    await twin.backup('before.db')
    const epochBefore = ownEpoch(twin.db)
    const markBefore = readCounterMark(twin.path)

    add(twin, 'G-MACB', 'G-MACC')
    const queries = twinSyncDeviceQueries(host.db, host.path)
    // The sim PC takes the push, and the app dies before the answer: the sync never reaches its end.
    const dying = new TwinSync({
      db: twin.db,
      dbPath: twin.path,
      client: new LanSyncClient(
        (name, ...args) => {
          const answer = name === 'sync.version' ? localSyncVersion(host.db) : queries[name](1, ...args)
          if (name === 'sync.push') return Promise.resolve(answer).then(() => new Promise<never>(() => {}))
          return Promise.resolve(JSON.parse(JSON.stringify(answer)))
        },
        () => ownEpoch(twin.db)
      ),
      canSync: () => true
    })
    void dying.run()
    await vi.waitFor(() => expect(registrations(host)).toEqual(['G-MACA', 'G-MACB', 'G-MACC']))
    expect(readCounterMark(twin.path)).toBe(highestChangeSeq(twin.db))
    expect(readCounterMark(twin.path)).toBeGreaterThan(markBefore ?? 0)

    // The backup is put back before the next launch: the counter is below what the sim PC was sent, so the epoch is new.
    twin.restore('before.db')
    expect(registrations(twin)).toEqual(['G-MACA'])
    expect(ownEpoch(twin.db)).not.toBe(epochBefore)
  })

  it('sends a twin nothing of its own again when its database was not restored', async () => {
    add(twin, 'G-MACA')
    await sync().run()
    const asked: number[] = []
    const queries = twinSyncDeviceQueries(host.db, host.path)
    const counting = new TwinSync({
      db: twin.db,
      dbPath: twin.path,
      client: new LanSyncClient(
        (name, ...args) => {
          const answer = name === 'sync.version' ? localSyncVersion(host.db) : queries[name](1, ...args)
          if (name === 'sync.pull') asked.push((answer as { rows: unknown[] }).rows.length)
          return Promise.resolve(JSON.parse(JSON.stringify(answer)))
        },
        () => ownEpoch(twin.db)
      ),
      canSync: () => true
    })
    await counting.run()
    expect(asked.every((rows) => rows === 0)).toBe(true)
  })

  it('ends with every row on both when the sim PC is restored, flies on its own, and the twin syncs only afterwards (finding 2)', async () => {
    add(host, 'G-HOST')
    await sync().run()
    await host.backup('before.db')
    add(twin, 'G-MACA', 'G-MACB', 'G-MACC')
    await sync().run()
    await sync().run()
    expect(registrations(host)).toEqual(['G-HOST', 'G-MACA', 'G-MACB', 'G-MACC'])

    // The backup is put back and the sim PC flies that evening, making more changes than the twin had seen; the Mac is opened the next day.
    host.restore('before.db')
    add(host, 'G-SIMA', 'G-SIMB', 'G-SIMC', 'G-SIMD')
    expect(highestChangeSeq(host.db)).toBeGreaterThan(getKnownCounter(twin.db, 'host').seen ?? 0)
    await sync().run()
    await sync().run()

    const all = ['G-HOST', 'G-MACA', 'G-MACB', 'G-MACC', 'G-SIMA', 'G-SIMB', 'G-SIMC', 'G-SIMD']
    expect(registrations(host)).toEqual(all)
    expect(registrations(twin)).toEqual(all)
  })
})
