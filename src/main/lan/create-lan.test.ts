import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import { type AddressInfo } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { WebSocket } from 'ws'
import { createDb } from '../db/client'
import { createAircraft } from '../db/aircraft-repo'
import { eq } from 'drizzle-orm'
import { aircraft, flight } from '../db/schema'
import { serializeChange } from '../sync/sync-engine'
import { completeFlight, createFlight, startFlight } from '../db/flight-repo'
import { localWriteHappened } from '../sync/local-write-hints'
import { addLanDevice } from '../db/lan-device-repo'
import { countDeferredRows, deferRow } from '../db/sync-deferred-repo'
import { setAppLanguage, setLanSettings, setTheme } from '../db/settings-repo'
import { LiveHub } from '../live/LiveHub'
import type { LanController } from './LanController'
import { LAN_QUERY_KINDS, TWIN_ONLY_QUERIES } from '@shared/lan-queries'
import { twinOrigin, twinSyncDeviceQueries, twinSyncQueries } from './twin-sync'
import { emptyProcedureSelection } from '@shared/procedure-selection'
import { twinFlightQueries } from './twin-flight'
import { twinProcedureQueries } from './twin-procedures'
import { chooseProcedures, createLan, lanQueries, twinReadQueries } from './create-lan'
import { findQuery } from './find-query'
import { certificatePin, makeHostCertificate } from './host-certificate'
import type { HostIdentity, HostIdentityStore } from './host-identity-store'

/** A port nothing listens on. */
async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

const NAVDATA = {
  hasTaxiNetwork: (icao: string) => icao === 'WSSS',
  hasStands: () => false,
  getTaxiNetwork: (icao: string) => [{ icao }] as never,
  getStands: (icao: string) => Promise.resolve([{ icao }] as never),
  onAirportRefreshed: () => () => undefined,
  listRunways: (icao: string) => [{ ident: '02L', icao }] as never,
  listSids: (icao: string, runway: string | null) => [{ kind: 'sid', icao, runway }] as never,
  listStars: (icao: string, runway: string | null) => [{ kind: 'star', icao, runway }] as never,
  listApproaches: (icao: string, runway: string | null) => [{ kind: 'approach', icao, runway }] as never,
  getProcedureWaypoints: (
    icao: string,
    kind: string,
    identifier: string,
    runway: string | null,
    transition: string | null
  ) => [{ icao, kind, identifier, runway, transition }] as never
}

const TRACKING = Object.assign(new EventEmitter(), { getActive: () => undefined }) as never

/** The procedure selection store as the second screen sees it: the choice held, and a change (only) announced. */
function fakeSelection(): EventEmitter & { current: () => unknown; set: (selection: unknown) => void } {
  const emitter = new EventEmitter()
  let current: unknown
  return Object.assign(emitter, {
    current: () => current,
    set: (selection: unknown) => {
      if (JSON.stringify(current) === JSON.stringify(selection)) return
      current = selection
      emitter.emit('changed', selection)
    }
  })
}

const TWIN_READS = {
  tracking: () => ({ autoStart: true, autoFinish: false }),
  onlineNetwork: () => 'vatsim' as const,
  beyondAtcAtis: () => Promise.resolve({ state: 'shown', airports: [] })
}

const LOCAL = {
  display: () => ({ weightUnit: 'kg', altitudeUnit: 'ft', windSpeedUnit: 'kt', mapLanguage: 'en' }),
  addOns: () => ({ gsxRemote: true, beyondAtc: false }),
  routines: () => [{ id: 'builtin-arrival', name: 'Arrival' }],
  metars: (codes: unknown) => Promise.resolve([{ asked: codes }]),
  atis: (requests: unknown) => Promise.resolve({ network: 'vatsim', asked: requests }),
  trafficWhole: () => ({ network: 'vatsim', state: 'shown', aircraft: [] })
}

const FLIGHT_CONTROL = {
  fly: () => undefined,
  start: () => undefined,
  finish: () => undefined,
  stop: () => undefined,
  cancel: () => undefined,
  setDestination: () => undefined,
  setDeparture: () => undefined,
  startFree: () => 'uuid'
}
const CREATE_DEPS = {
  navdata: NAVDATA,
  addOnCommands: {},
  userAgent: 'WingLog/test',
  atis: LOCAL.atis,
  beyondAtcAtis: TWIN_READS.beyondAtcAtis,
  trafficWhole: LOCAL.trafficWhole,
  flightControl: FLIGHT_CONTROL
}

describe('twinReadQueries', () => {
  const settings = twinReadQueries(TWIN_READS)

  it('answers the PC’s automatic start and finish, which a twin shows read only', () => {
    expect(settings['settings.tracking']()).toEqual({ autoStart: true, autoFinish: false })
  })

  it('says which online network the PC has chosen, and nothing else of its network settings', () => {
    expect(settings['settings.onlineNetwork']()).toEqual({ network: 'vatsim' })
  })

  it('reads BeyondATC’s ATIS fresh for a twin’s BeyondATC page', async () => {
    await expect(settings['beyondatc.atis']()).resolves.toEqual({ state: 'shown', airports: [] })
  })

  it('is for a twin only: a phone is refused both as if they did not exist', () => {
    const tables = { queries: settings }
    for (const name of Object.keys(settings)) {
      expect(TWIN_ONLY_QUERIES).toContain(name)
      expect(findQuery(tables, 'screen', 3, name), name).toBeNull()
      expect(findQuery(tables, 'twin', 3, name), name).not.toBeNull()
    }
  })
})

describe('the settings a twin takes when it pairs', () => {
  it('refuses a phone the lookup, which carries the SimBrief username', () => {
    const tables = { queries: twinSyncQueries({} as never) }
    expect(findQuery(tables, 'screen', 3, 'settings.atPairing')).toBeNull()
    expect(findQuery(tables, 'twin', 3, 'settings.atPairing')).not.toBeNull()
  })
})

describe('lanQueries', () => {
  const queries = lanQueries(NAVDATA, LOCAL)

  it("answers the PC's unit settings and which add-ons are on, never their host or port", () => {
    expect(queries['settings.display']()).toEqual({
      weightUnit: 'kg',
      altitudeUnit: 'ft',
      windSpeedUnit: 'kt',
      mapLanguage: 'en'
    })
    expect(queries['settings.gsxRemote']()).toEqual({ enabled: true, host: '', port: 1 })
    expect(queries['settings.beyondAtc']()).toEqual({ enabled: false, host: '' })
  })

  it('answers the GSX routines a device may start, read only', () => {
    expect(queries['gsx.routines']()).toEqual([{ id: 'builtin-arrival', name: 'Arrival' }])
  })

  it('has every lookup placed in a lane in the shared table, and nothing in the table that it does not answer', () => {
    // The twin-only lookups are answered by twin-sync.ts, not by lanQueries.
    const second = Object.keys(LAN_QUERY_KINDS).filter((name) => !TWIN_ONLY_QUERIES.includes(name))
    expect(Object.keys(queries).sort()).toEqual(second.sort())
    expect(
      Object.keys({
        ...twinSyncQueries({} as never),
        ...twinSyncDeviceQueries({} as never, ''),
        ...twinFlightQueries(FLIGHT_CONTROL),
        ...twinProcedureQueries({ shownFlightUuid: () => null, choose: () => undefined }),
        ...twinReadQueries(TWIN_READS)
      }).sort()
    ).toEqual([...TWIN_ONLY_QUERIES].sort())
  })

  it('looks up weather for a few airports, and refuses anything else', async () => {
    await expect(queries['weather.metars'](['WSSS', 'EGLL'])).resolves.toEqual([{ asked: ['WSSS', 'EGLL'] }])
    expect(() => queries['weather.metars']('WSSS')).toThrow('Invalid airports')
    expect(() => queries['weather.metars'](['A', 'B', 'C', 'D', 'E', 'F', 'G'])).toThrow('Invalid airports')
  })

  it('hands the weather panel’s ATIS request to the PC’s own lookup, which does the checking', async () => {
    const asked = [{ icao: 'EGLL', slot: 'departure' }]
    await expect(queries['online.atis'](asked)).resolves.toEqual({ network: 'vatsim', asked })
  })

  it('answers the whole network’s traffic from the PC’s own held feed, taking no arguments', () => {
    expect(queries['online.trafficWhole']()).toEqual({ network: 'vatsim', state: 'shown', aircraft: [] })
  })

  it('answers the taxi chart, stands and refresh for an airport code', async () => {
    expect(queries['taxi.has']('WSSS')).toBe(true)
    expect(queries['taxi.has']('EGLL')).toBe(false)
    expect(queries['taxi.get']('WSSS')).toEqual([{ icao: 'WSSS' }])
    await expect(queries.stands('K1B2')).resolves.toEqual([{ icao: 'K1B2' }])
  })

  it('never makes the PC fetch from the sim for a device: the refresh lookups answer at once and do nothing', () => {
    // The provider here has no refresh methods at all, so a call that reached one would throw.
    expect(queries['taxi.refresh']('EGLL')).toBeUndefined()
    expect(queries['navdata.refreshAirport']('WSSS')).toBeUndefined()
    expect(() => queries['taxi.refresh']('../x')).toThrow('Invalid airport')
    expect(() => queries['navdata.refreshAirport'](5)).toThrow('Invalid airport')
  })

  it('lists the airfields', () => {
    expect(Array.isArray(queries.airfields(undefined))).toBe(true)
  })

  it('answers the runways and procedures for the Procedures dialog', async () => {
    expect(queries['navdata.listRunways']('WSSS')).toEqual([{ ident: '02L', icao: 'WSSS' }])
    expect(queries['navdata.listSids']('WSSS', '02L')).toEqual([{ kind: 'sid', icao: 'WSSS', runway: '02L' }])
    expect(queries['navdata.listStars']('WSSS')).toEqual([{ kind: 'star', icao: 'WSSS', runway: null }])
    expect(queries['navdata.listApproaches']('WSSS', null)).toEqual([
      { kind: 'approach', icao: 'WSSS', runway: null }
    ])
    expect(queries['navdata.procedureWaypoints']('WSSS', 'star', 'TEBU1B', '20R', undefined)).toEqual([
      { icao: 'WSSS', kind: 'star', identifier: 'TEBU1B', runway: '20R', transition: null }
    ])
  })

  it('refuses a procedure query with a bad airport, kind, name or runway', () => {
    expect(() => queries['navdata.listSids']('WSSS', 5)).toThrow('Invalid name')
    expect(() => queries['navdata.listSids']('WSSS', 'x'.repeat(41))).toThrow('Invalid name')
    expect(() => queries['navdata.listSids']('../x', null)).toThrow('Invalid airport')
    expect(() => queries['navdata.procedureWaypoints']('WSSS', 'taxi', 'X', null, null)).toThrow(
      'Invalid procedure'
    )
    expect(() => queries['navdata.procedureWaypoints']('WSSS', 'star', '', null, null)).toThrow(
      'Invalid name'
    )
    expect(() => queries['navdata.procedureWaypoints']('WSSS', 'star', null, null, null)).toThrow(
      'Invalid procedure'
    )
  })

  it('refuses anything that is not an airport code', () => {
    for (const bad of [undefined, null, 5, '', 'ab', 'wsss', 'WSSSS', '../etc', {}, ['WSSS']]) {
      expect(() => queries['taxi.get'](bad)).toThrow('Invalid airport')
    }
  })
})

/**
 * Pairs another WingLog as the Mac does: a socket with no token takes the code and is closed, then it opens a socket with its token in the
 * upgrade request and says hello.
 *
 * @param port The server's port.
 * @param code The twin pairing code.
 * @returns The socket it ends on, and everything the server said on it (the snapshot is the first).
 */
async function pairedTwinSocket(
  port: number,
  code: string
): Promise<{ ws: WebSocket; messages: Record<string, unknown>[] }> {
  const open = async (headers?: Record<string, string>) => {
    const messages: Record<string, unknown>[] = []
    const ws = new WebSocket(`wss://127.0.0.1:${port}/live`, { rejectUnauthorized: false, headers })
    ws.on('message', (data) => messages.push(JSON.parse(data.toString())))
    ws.on('error', () => undefined)
    await new Promise<void>((resolve) => ws.once('open', () => resolve()))
    return { ws, messages }
  }
  const pairing = await open()
  pairing.ws.send(JSON.stringify({ t: 'pair', code, name: 'Mac', kind: 'twin' }))
  await expect.poll(() => pairing.messages.some((m) => m.t === 'paired')).toBe(true)
  const token = (pairing.messages.find((m) => m.t === 'paired') as { token: string }).token
  const twin = await open({ authorization: `Bearer ${token}` })
  twin.ws.send(JSON.stringify({ t: 'hello', token }))
  await expect.poll(() => twin.messages.some((m) => m.t === 'snapshot')).toBe(true)
  return twin
}

/** A store that hands out one identity, saying whether it is a new one, and remembers what was saved. */
function storeWith(isNew: boolean): HostIdentityStore & { saved: HostIdentity[] } {
  const { keyPem, certPem, certDer } = makeHostCertificate()
  const saved: HostIdentity[] = []
  return {
    saved,
    load: () => Promise.resolve({ keyPem, certPem, pin: certificatePin(certDer), isNew }),
    save: (identity) => {
      saved.push(identity)
      return Promise.resolve()
    }
  }
}

describe('createLan', () => {
  const folders: string[] = []
  let lan: LanController | null = null

  afterEach(async () => {
    await lan?.stop()
    lan = null
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
  })

  function build(identityStore?: HostIdentityStore) {
    const { db, sqlite } = createDb(':memory:')
    migrate(db, { migrationsFolder: 'drizzle' })
    const pageFolder = mkdtempSync(join(tmpdir(), 'winglog-lan-'))
    folders.push(pageFolder)
    writeFileSync(join(pageFolder, 'index.html'), '<div id="root"></div>')
    const hub = new LiveHub()
    lan = createLan({
      db,
      dbPath: join(folders[0] as string, 'winglog.db'),
      liveHub: hub,
      // Its own emitter, so many builds do not pile listeners onto one.
      trackingController: Object.assign(new EventEmitter(), { getActive: () => undefined }) as never,
      selection: fakeSelection() as never,
      ...CREATE_DEPS,
      systemLocale: () => 'de-DE',
      pageFolder,
      testAddress: '127.0.0.1',
      identityStore
    })
    return { db, sqlite, hub, lan }
  }

  describe("the sim PC's TLS identity", () => {
    /** A twin with a kept row, a phone and a second twin, all paired. */
    function paired(db: ReturnType<typeof build>['db']) {
      const twin = addLanDevice(db, 'Mac', 'hash-1', '2026-11-17T10:00:00.000Z', 'twin')
      const phone = addLanDevice(db, 'iPad', 'hash-2', '2026-11-17T10:00:00.000Z', 'screen')
      deferRow(db, twinOrigin(twin), 'aircraft', {
        uuid: 'row-1',
        updatedAt: '2026-11-17T10:00:00.000Z',
        data: '{}'
      })
      return { twin, phone }
    }

    it('unpairs every twin, and forgets the rows kept for it, when it makes a new identity, but not the phones', async () => {
      const store = storeWith(true)
      const { db, lan } = build(store)
      const { twin, phone } = paired(db)
      setLanSettings(db, { enabled: false, port: await freePort(), twinEnabled: true })
      await lan.init()
      expect(lan.getStatus().devices.map((device) => device.id)).toEqual([phone])
      expect(countDeferredRows(db, twinOrigin(twin))).toBe(0)
      expect(store.saved).toHaveLength(1)
    })

    it('keeps a new identity only after the twins are unpaired: when that fails nothing is saved, and the next start makes a new one and unpairs them', async () => {
      const store = storeWith(true)
      const { db, sqlite, lan } = build(store)
      const { twin, phone } = paired(db)
      setLanSettings(db, { enabled: true, port: await freePort(), twinEnabled: true })
      sqlite.exec(
        "CREATE TRIGGER block_revoke BEFORE UPDATE ON lan_device BEGIN SELECT RAISE(ABORT, 'locked'); END"
      )
      await lan.init()
      // Phones are still served; the twins are not unpaired, no certificate is shown, and the new identity was not kept.
      expect(lan.getStatus()).toMatchObject({ listening: true, twinCertificate: null })
      expect(lan.getStatus().devices.map((device) => device.id)).toEqual([twin, phone])
      expect(store.saved).toEqual([])

      sqlite.exec('DROP TRIGGER block_revoke')
      await lan.stop()
      await lan.init()
      expect(lan.getStatus().devices.map((device) => device.id)).toEqual([phone])
      expect(store.saved).toHaveLength(1)
    })

    it('keeps the twins, and saves nothing, when the store has no identity this time (its file could not be read), and still serves phones', async () => {
      const saved: HostIdentity[] = []
      const store: HostIdentityStore = {
        load: () => Promise.resolve(null),
        save: (identity) => {
          saved.push(identity)
          return Promise.resolve()
        }
      }
      const { db, lan } = build(store)
      const { twin, phone } = paired(db)
      setLanSettings(db, { enabled: true, port: await freePort(), twinEnabled: true })
      await lan.init()
      expect(lan.getStatus()).toMatchObject({ listening: true, twinCertificate: null })
      expect(lan.getStatus().devices.map((device) => device.id)).toEqual([twin, phone])
      expect(countDeferredRows(db, twinOrigin(twin))).toBe(1)
      expect(saved).toEqual([])
    })

    it('keeps the twins when it loads the identity it already had', async () => {
      const { db, lan } = build(storeWith(false))
      const { twin, phone } = paired(db)
      setLanSettings(db, { enabled: false, port: await freePort(), twinEnabled: true })
      await lan.init()
      expect(lan.getStatus().devices.map((device) => device.id)).toEqual([twin, phone])
      expect(countDeferredRows(db, twinOrigin(twin))).toBe(1)
    })

    it('shows the pin of its certificate in the status, and nothing of the key', async () => {
      const store = storeWith(false)
      const identity = await store.load()
      const { db, lan } = build(store)
      setLanSettings(db, { enabled: false, port: await freePort(), twinEnabled: true })
      await lan.init()
      const status = lan.getStatus()
      expect(status.twinCertificate).toBe(identity?.pin)
      expect(JSON.stringify(status)).not.toContain(identity?.keyPem.slice(30, 60) ?? 'unreachable')
    })

    it('gives twins nothing to connect to when this computer cannot keep a certificate (no pin), and still serves phones', async () => {
      const { db, lan } = build({ load: () => Promise.resolve(null), save: () => Promise.resolve() })
      const port = await freePort()
      setLanSettings(db, { enabled: true, port, twinEnabled: true })
      await lan.init()
      expect(lan.getStatus()).toMatchObject({ listening: true, twinCertificate: null })
      expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200)
    })
  })

  it('builds the route of the flight shown, and builds it again when the choice, the navdata or the flight changes', async () => {
    const { db, hub } = build()
    let refreshed: ((icao: string) => void) | undefined
    const tracking = Object.assign(new EventEmitter(), { getActive: () => undefined })
    const selection = fakeSelection()
    const sent: { revision: number; selection: { sidIdent: string | null } }[] = []
    hub.subscribe((topic, payload) => {
      if (topic === 'plannedRoute' && payload) sent.push(payload as never)
    })
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'KJFK' })
    await lan?.stop()
    lan = createLan({
      db,
      dbPath: join(folders[0] as string, 'winglog.db'),
      liveHub: hub,
      trackingController: tracking as never,
      selection: selection as never,
      ...CREATE_DEPS,
      navdata: {
        ...NAVDATA,
        onAirportRefreshed: (listener: (icao: string) => void) => {
          refreshed = listener
          return () => undefined
        }
      },
      pageFolder: folders[0],
      testAddress: '127.0.0.1'
    })
    // Built at once for the flight shown.
    expect(sent).toHaveLength(1)
    expect(hub.snapshot().plannedRoute).toMatchObject({ revision: 1 })

    // A choice made on any screen.
    selection.set({
      departureRunway: '27L',
      sidIdent: 'BPK7F',
      sidTransition: null,
      starIdent: null,
      starTransition: null,
      approachIdent: null,
      approachTransition: null,
      arrivalIcao: null
    })
    expect(sent.map((r) => r.revision)).toEqual([1, 2])
    expect(sent[1].selection.sidIdent).toBe('BPK7F')

    // Nothing changed: nothing more is sent, whatever asks.
    tracking.emit('started', 1)
    tracking.emit('stopped', 1)
    tracking.emit('completed', 1)
    refreshed?.('EGLL')
    expect(sent).toHaveLength(2)
  })

  it("a twin's push of a flight row changes the procedure choice the PC shows and the route it publishes (flight 436: the Mac accepted ILS 07L, the PC kept 07C)", async () => {
    const { db, hub } = build()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    const planned = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'KJFK' })
    // A procedure store that reads the flight's row when asked, as the real one does: the choice on the row, announced when it changed.
    const selection = Object.assign(fakeSelection(), {
      refresh: () => {
        const row = db.select().from(flight).where(eq(flight.id, planned.id)).get()
        selection.set({
          departureRunway: null,
          sidIdent: row?.selectedSidIdent ?? null,
          sidTransition: null,
          starIdent: null,
          starTransition: null,
          approachIdent: null,
          approachTransition: null,
          arrivalIcao: null
        })
      }
    })
    await lan?.stop()
    lan = createLan({
      db,
      dbPath: join(folders[0] as string, 'winglog.db'),
      liveHub: hub,
      trackingController: TRACKING,
      selection: selection as never,
      ...CREATE_DEPS,
      pageFolder: folders[0],
      testAddress: '127.0.0.1',
      identityStore: storeWith(false)
    })
    const port = await freePort()
    setLanSettings(db, { enabled: false, port, twinEnabled: true })
    await lan.init()
    const { ws, messages } = await pairedTwinSocket(port, lan.startPairing('twin').twinPairing!.code)
    expect(hub.snapshot().plannedRoute?.selection.sidIdent).toBeNull()

    // The Mac's copy of the same flight, with the choice the pilot accepted there.
    const mac = createDb(':memory:').db
    migrate(mac, { migrationsFolder: 'drizzle' })
    const macAircraft = createAircraft(mac, { registration: '9V-SKA', icaoType: 'A388' })
    const macFlight = createFlight(mac, { aircraftId: macAircraft.id, depIcao: 'EGLL', arrIcao: 'KJFK' })
    mac.update(flight).set({ selectedSidIdent: 'BPK7F' }).where(eq(flight.id, macFlight.id)).run()
    const macFlightUuid = mac.select().from(flight).where(eq(flight.id, macFlight.id)).get()!.uuid as string
    const macAircraftUuid = mac.select().from(aircraft).where(eq(aircraft.id, macAircraft.id)).get()!
      .uuid as string
    const hostFlightUuid = db.select().from(flight).where(eq(flight.id, planned.id)).get()!.uuid as string
    // It is the same flight: the Mac's row carries the host's uuid and a newer time.
    const row = serializeChange(mac, 'flight', macFlightUuid)!
    const data = { ...JSON.parse(row.data), aircraftUuid: db.select().from(aircraft).get()!.uuid }
    const pushed = {
      uuid: hostFlightUuid,
      updatedAt: new Date(Date.now() + 60_000).toISOString(),
      data: JSON.stringify(data)
    }
    expect(macAircraftUuid).toBeTruthy()
    ws.send(
      JSON.stringify({ t: 'query', id: 1, name: 'sync.push', args: ['flight', [pushed], 'twin-epoch'] })
    )
    await expect.poll(() => messages.some((m) => m.t === 'result' && m.id === 1)).toBe(true)

    // The row took the choice, the store was asked to look again, and the route the PC publishes follows.
    expect(db.select().from(flight).where(eq(flight.id, planned.id)).get()?.selectedSidIdent).toBe('BPK7F')
    expect(selection.current()).toMatchObject({ sidIdent: 'BPK7F' })
    expect(hub.snapshot().plannedRoute?.selection.sidIdent).toBe('BPK7F')
    ws.terminate()
  })

  it("takes a twin's choice named to the flight shown, and leaves out one named to another flight, over the wire (twin-gaps step 8, edges 1 and 2)", async () => {
    const { db, hub } = build()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    const planned = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'KJFK' })
    const plannedUuid = db.select().from(flight).where(eq(flight.id, planned.id)).get()!.uuid as string
    const selection = Object.assign(fakeSelection(), {
      refresh: () => undefined,
      shownFlightId: () => planned.id
    })
    await lan?.stop()
    lan = createLan({
      db,
      dbPath: join(folders[0] as string, 'winglog.db'),
      liveHub: hub,
      trackingController: TRACKING,
      selection: selection as never,
      ...CREATE_DEPS,
      pageFolder: folders[0],
      testAddress: '127.0.0.1',
      identityStore: storeWith(false)
    })
    const port = await freePort()
    setLanSettings(db, { enabled: false, port, twinEnabled: true })
    await lan.init()
    const { ws, messages } = await pairedTwinSocket(port, lan.startPairing('twin').twinPairing!.code)
    const choice = { ...emptyProcedureSelection(), sidIdent: 'BPK7F' }
    const ask = async (id: number, flightUuid: string): Promise<unknown> => {
      ws.send(JSON.stringify({ t: 'query', id, name: 'track.chooseProcedures', args: [choice, flightUuid] }))
      await expect.poll(() => messages.some((m) => m.t === 'result' && m.id === id)).toBe(true)
      return messages.find((m) => m.t === 'result' && m.id === id)?.data
    }

    // Named to a flight that is not the one shown (it finished a moment ago): left out, and the choice stays as it was.
    expect(await ask(1, 'finished-flight')).toEqual({ taken: false, reason: 'other-flight' })
    expect(selection.current()).toBeUndefined()
    // Named to the flight shown, a planned one with nothing tracking: taken, announced and answered.
    expect(await ask(2, plannedUuid)).toEqual({ taken: true })
    expect(selection.current()).toMatchObject({ sidIdent: 'BPK7F' })
    expect(hub.snapshot().plannedRoute?.selection.sidIdent).toBe('BPK7F')
    ws.terminate()
  })

  it('answers a choice from a device with the route built for it, even when the PC already had that choice', async () => {
    const { db, hub } = build()
    const selection = fakeSelection()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'KJFK' })
    await lan?.stop()
    lan = createLan({
      db,
      dbPath: join(folders[0] as string, 'winglog.db'),
      liveHub: hub,
      trackingController: TRACKING,
      selection: selection as never,
      ...CREATE_DEPS,
      pageFolder: folders[0],
      testAddress: '127.0.0.1'
    })
    const port = await freePort()
    setLanSettings(db, { enabled: true, port, twinEnabled: false })
    await lan.init()
    const { code } = lan.startPairing().pairing!
    const messages: Record<string, unknown>[] = []
    const ws = new WebSocket(`ws://127.0.0.1:${port}/live`)
    ws.on('message', (data) => messages.push(JSON.parse(data.toString())))
    await new Promise<void>((resolve) => ws.once('open', () => resolve()))
    ws.send(JSON.stringify({ t: 'pair', code, name: 'Phone' }))
    await expect.poll(() => messages.some((m) => m.t === 'snapshot')).toBe(true)
    const routes = () => messages.filter((m) => m.t === 'topic' && m.name === 'plannedRoute')
    const choice = {
      departureRunway: '27L',
      sidIdent: 'BPK7F',
      sidTransition: null,
      starIdent: null,
      starTransition: null,
      approachIdent: null,
      approachTransition: null,
      arrivalIcao: null
    }

    ws.send(JSON.stringify({ t: 'cmd', name: 'track.setProcedureSelection', args: [choice] }))
    await expect.poll(() => routes().length).toBe(1)
    expect(routes()[0]).toMatchObject({ payload: { revision: 2, selection: { sidIdent: 'BPK7F' } } })

    // The same choice again: nothing changed on the PC, and the device is still answered, with the same route.
    ws.send(JSON.stringify({ t: 'cmd', name: 'track.setProcedureSelection', args: [choice] }))
    await expect.poll(() => routes().length).toBe(2)
    expect(routes()[1]).toEqual(routes()[0])
    ws.terminate()
  })

  it('stays off until the settings say otherwise', async () => {
    const { lan } = build()
    await lan.init()
    expect(lan.getStatus()).toMatchObject({ listening: false, url: null, devices: [] })
  })

  it("tells a paired device how the PC looks: its language and theme, and the OS language 'system' means", async () => {
    const { db, lan } = build()
    setAppLanguage(db, 'system')
    setTheme(db, 'dark')
    const port = await freePort()
    setLanSettings(db, { enabled: true, port, twinEnabled: false })
    await lan.init()
    const { code } = lan.startPairing().pairing!
    const messages: Record<string, unknown>[] = []
    const ws = new WebSocket(`ws://127.0.0.1:${port}/live`)
    ws.on('message', (data) => messages.push(JSON.parse(data.toString())))
    await new Promise<void>((resolve) => ws.once('open', () => resolve()))
    ws.send(JSON.stringify({ t: 'pair', code, name: 'iPhone (Safari)' }))
    await expect.poll(() => messages.some((m) => m.t === 'snapshot')).toBe(true)

    ws.send(JSON.stringify({ t: 'query', id: 7, name: 'settings.display', args: [] }))
    await expect.poll(() => messages.some((m) => m.t === 'result' && m.id === 7)).toBe(true)
    expect(messages.find((m) => m.t === 'result' && m.id === 7)).toMatchObject({
      data: { appLanguage: 'system', theme: 'dark', systemLocale: 'de-DE', mapLanguage: 'en' }
    })
    ws.terminate()
  })

  it('forgets the rows kept for a twin when the twin is revoked, and no other peer’s (review of 2026-11-17, finding 4)', () => {
    const { db, lan } = build()
    const gone = addLanDevice(db, 'Mac', 'hash-1', '2026-11-17T10:00:00.000Z', 'twin')
    const staying = addLanDevice(db, 'Mac mini', 'hash-2', '2026-11-17T10:00:00.000Z', 'twin')
    const kept = { uuid: 'row-1', updatedAt: '2026-11-17T10:00:00.000Z', data: '{}' }
    for (const id of [gone, staying]) deferRow(db, twinOrigin(id), 'aircraft', kept)
    deferRow(db, 'cloud', 'aircraft', kept)

    lan.revokeDevice(gone)

    expect(countDeferredRows(db, twinOrigin(gone))).toBe(0)
    expect(countDeferredRows(db, twinOrigin(staying))).toBe(1)
    expect(countDeferredRows(db, 'cloud')).toBe(1)
  })

  it('still drops a revoked phone’s open socket, telling it denied, when forgetting the rows kept for it fails (review of 2026-11-18)', async () => {
    const { db, sqlite, lan } = build()
    const port = await freePort()
    setLanSettings(db, { enabled: true, port, twinEnabled: false })
    await lan.init()
    const { code } = lan.startPairing().pairing!
    const messages: Record<string, unknown>[] = []
    const ws = new WebSocket(`ws://127.0.0.1:${port}/live`)
    ws.on('message', (data) => messages.push(JSON.parse(data.toString())))
    await new Promise<void>((resolve) => ws.once('open', () => resolve()))
    ws.send(JSON.stringify({ t: 'pair', code, name: 'iPad (Safari)' }))
    await expect.poll(() => messages.some((m) => m.t === 'snapshot')).toBe(true)
    const closed = new Promise<void>((resolve) => ws.once('close', () => resolve()))
    sqlite.exec(
      "CREATE TRIGGER block_forget BEFORE DELETE ON sync_deferred_row BEGIN SELECT RAISE(ABORT, 'locked'); END"
    )
    const id = lan.getStatus().devices[0].id
    deferRow(db, twinOrigin(id), 'aircraft', {
      uuid: 'row-1',
      updatedAt: '2026-11-17T10:00:00.000Z',
      data: '{}'
    })

    expect(() => lan.revokeDevice(id)).toThrow()

    await closed
    expect(messages.some((m) => m.t === 'denied')).toBe(true)
    // The revoke itself had been made: the token no longer works.
    expect(lan.getStatus().devices).toEqual([])
  })

  it('serves the built page and pairs a device once switched on, keeping only its token hash', async () => {
    const { db, hub, lan } = build()
    const port = await freePort()
    setLanSettings(db, { enabled: true, port, twinEnabled: false })
    await lan.init()
    expect(lan.getStatus().url).toBe(`http://127.0.0.1:${port}/`)

    const page = await fetch(`http://127.0.0.1:${port}/`)
    expect(await page.text()).toBe('<div id="root"></div>')

    const { code } = lan.startPairing().pairing!
    const messages: Record<string, unknown>[] = []
    const ws = new WebSocket(`ws://127.0.0.1:${port}/live`)
    ws.on('message', (data) => messages.push(JSON.parse(data.toString())))
    await new Promise<void>((resolve) => ws.once('open', () => resolve()))
    ws.send(JSON.stringify({ t: 'pair', code, name: 'iPad (Safari)' }))
    await expect.poll(() => messages.some((m) => m.t === 'snapshot')).toBe(true)
    expect(messages[0]).toMatchObject({ t: 'paired' })
    expect(lan.getStatus().devices).toMatchObject([{ name: 'iPad (Safari)' }])

    hub.publish('simConnectionStatus', { state: 'connected', lastError: null } as never)
    await expect
      .poll(() => messages.some((m) => m.t === 'topic' && m.name === 'simConnectionStatus'))
      .toBe(true)

    // The snapshot has no flight when nothing is tracked, and a later hello is recognised by its token.
    expect(messages.find((m) => m.t === 'snapshot')).toMatchObject({ flight: null })
    const token = (messages[0] as { token: string }).token
    const again: Record<string, unknown>[] = []
    const second = new WebSocket(`ws://127.0.0.1:${port}/live`)
    second.on('message', (data) => again.push(JSON.parse(data.toString())))
    await new Promise<void>((resolve) => second.once('open', () => resolve()))
    second.send(JSON.stringify({ t: 'hello', token }))
    await expect.poll(() => again.some((m) => m.t === 'snapshot')).toBe(true)
    expect(lan.getStatus().devices[0].lastSeenAt).not.toBeNull()

    lan.revokeDevice(lan.getStatus().devices[0].id)
    expect(lan.getStatus().devices).toEqual([])
    ws.terminate()
    second.terminate()
  })
})

describe('chooseProcedures', () => {
  it("sets a device's choice with the kind of device it came from, and answers the device with the route when nothing changed", () => {
    const route = { publishedCount: 3, resend: vi.fn() }
    const selection = { set: vi.fn() }
    const chosen = {
      departureRunway: '07R',
      sidIdent: 'PECA3A',
      sidTransition: null,
      starIdent: null,
      starTransition: null,
      approachIdent: null,
      approachTransition: null,
      arrivalIcao: null
    }
    chooseProcedures(route, selection, 'twin').setProcedureSelection(chosen)
    expect(selection.set).toHaveBeenLastCalledWith(chosen, 'twin')
    expect(route.resend).toHaveBeenCalledTimes(1)
    // A choice that builds a new route is answered by that route, not a second copy.
    selection.set.mockImplementationOnce(() => (route.publishedCount += 1))
    chooseProcedures(route, selection, 'phone').setProcedureSelection(chosen)
    expect(selection.set).toHaveBeenLastCalledWith(chosen, 'phone')
    expect(route.resend).toHaveBeenCalledTimes(1)
  })

  it('leaves out a choice that names another flight than the one shown, answering the device with the route, and takes one for the flight shown (edge 1)', () => {
    const route = { publishedCount: 3, resend: vi.fn() }
    const selection = { set: vi.fn() }
    const chosen = { ...emptyProcedureSelection(), sidIdent: 'PECA3A' }
    const phone = chooseProcedures(route, selection, 'phone', () => 'shown-flight')
    phone.setProcedureSelection(chosen, 'finished-flight')
    expect(selection.set).not.toHaveBeenCalled()
    expect(route.resend).toHaveBeenCalledTimes(1)
    // No flight shown at all: a choice that names one is left out too.
    chooseProcedures(route, selection, 'phone', () => null).setProcedureSelection(chosen, 'finished-flight')
    expect(selection.set).not.toHaveBeenCalled()
    phone.setProcedureSelection(chosen, 'shown-flight')
    expect(selection.set).toHaveBeenCalledWith(chosen, 'phone')
    // A device that names no flight (an older page) is heard as before.
    selection.set.mockClear()
    phone.setProcedureSelection(chosen)
    expect(selection.set).toHaveBeenCalledWith(chosen, 'phone')
  })
})

/**
 * Pairs a phone with the PC and connects it.
 *
 * @param port The PC's port.
 * @param code The code it shows.
 * @returns The connected socket, and everything the server said on it (the snapshot is the first).
 */
async function pairedPhoneSocket(
  port: number,
  code: string
): Promise<{ ws: WebSocket; messages: Record<string, unknown>[] }> {
  const open = async () => {
    const messages: Record<string, unknown>[] = []
    const ws = new WebSocket(`ws://127.0.0.1:${port}/live`)
    ws.on('message', (data) => messages.push(JSON.parse(data.toString())))
    ws.on('error', () => undefined)
    await new Promise<void>((resolve) => ws.once('open', () => resolve()))
    return { ws, messages }
  }
  const pairing = await open()
  pairing.ws.send(JSON.stringify({ t: 'pair', code, name: 'iPhone' }))
  await expect.poll(() => pairing.messages.some((m) => m.t === 'paired')).toBe(true)
  const token = (pairing.messages.find((m) => m.t === 'paired') as { token: string }).token
  const phone = await open()
  phone.ws.send(JSON.stringify({ t: 'hello', token }))
  await expect.poll(() => phone.messages.some((m) => m.t === 'snapshot')).toBe(true)
  return phone
}

// Flight 458: the phone showed a flight, and cleared it, later than the Mac: a flight planned or finished between two 10 second heartbeats waited
// for the next one. A write here, or a second computer's change, now has the flight checked at once.
describe('createLan: a phone hears of the flight when the PC writes it', () => {
  const folders: string[] = []
  let lan: LanController | null = null

  afterEach(async () => {
    await lan?.stop()
    lan = null
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
  })

  /** Well inside the heartbeat, so only a message sent for the change itself arrives in time. */
  const PROMPTLY = { timeout: 2000 }

  async function setUp() {
    const { db } = createDb(':memory:')
    migrate(db, { migrationsFolder: 'drizzle' })
    const folder = mkdtempSync(join(tmpdir(), 'winglog-lan-'))
    folders.push(folder)
    writeFileSync(join(folder, 'index.html'), '<div id="root"></div>')
    let active: { flightId: number } | undefined
    const tracking = Object.assign(new EventEmitter(), { getActive: () => active })
    lan = createLan({
      db,
      dbPath: join(folder, 'winglog.db'),
      liveHub: new LiveHub(),
      trackingController: tracking as never,
      // A twin’s change asks the store to look at the flight’s row again.
      selection: Object.assign(fakeSelection(), { refresh: () => undefined }) as never,
      ...CREATE_DEPS,
      pageFolder: folder,
      testAddress: '127.0.0.1',
      identityStore: storeWith(false)
    })
    const port = await freePort()
    setLanSettings(db, { enabled: true, port, twinEnabled: true })
    await lan.init()
    const aircraftId = createAircraft(db, { registration: 'G-XWBS', icaoType: 'A35K' }).id
    const connect = () => pairedPhoneSocket(port, lan!.startPairing().pairing!.code)
    const track = (next: { flightId: number } | undefined) => {
      active = next
    }
    const connectTwin = () => pairedTwinSocket(port, lan!.startPairing('twin').twinPairing!.code)
    return { db, aircraftId, tracking, track, connect, connectTwin }
  }

  /** The flight messages a phone has had, after its snapshot: the flight's id, or null for none. */
  const flightsSent = (messages: Record<string, unknown>[]): (number | null)[] =>
    messages
      .filter((m) => m.t === 'flight')
      .map((m) => (m.flight as { flight: { flightId: number } } | null)?.flight.flightId ?? null)

  it('sends a flight planned on the PC without waiting for the heartbeat', async () => {
    const { db, aircraftId, connect } = await setUp()
    const { ws, messages } = await connect()

    const planned = createFlight(db, { aircraftId, depIcao: 'WMKK', arrIcao: 'EGLL' })
    localWriteHappened() // What every write does, through scheduleBackgroundSync.

    await expect.poll(() => flightsSent(messages), PROMPTLY).toContain(planned.id)
    ws.terminate()
  })

  it('clears a flight that finished on the PC without waiting for the heartbeat', async () => {
    const { db, aircraftId, tracking, track, connect } = await setUp()
    const tracked = createFlight(db, { aircraftId, depIcao: 'WMKK', arrIcao: 'EGLL' })
    startFlight(db, tracked.id, 100_000)
    track({ flightId: tracked.id })
    const { ws, messages } = await connect()
    expect(messages[0]).toMatchObject({
      t: 'snapshot',
      flight: { flight: { flightId: tracked.id, tracking: true } }
    })

    // As TrackingController finishes: the row is written and hinted while it still counts as tracked, then it lets go and says so.
    completeFlight(db, tracked.id, 8000)
    localWriteHappened()
    track(undefined)
    tracking.emit('completed', tracked.id)

    await expect.poll(() => flightsSent(messages).at(-1), PROMPTLY).toBeNull()
    ws.terminate()
  })

  // A twin's push writes the row without a local-write hint, so it is checked on its own.
  it('clears a flight a second computer cancelled, without waiting for the heartbeat', async () => {
    const { db, aircraftId, connect, connectTwin } = await setUp()
    const planned = createFlight(db, { aircraftId, depIcao: 'WMKK', arrIcao: 'EGLL' })
    const phone = await connect()
    const twin = await connectTwin()
    expect(phone.messages[0]).toMatchObject({ t: 'snapshot', flight: { flight: { flightId: planned.id } } })

    const uuid = db.select().from(flight).where(eq(flight.id, planned.id)).get()!.uuid as string
    const row = serializeChange(db, 'flight', uuid)!
    const later = new Date(Date.now() + 60_000).toISOString()
    const cancelled = {
      uuid,
      updatedAt: later,
      data: JSON.stringify({ ...JSON.parse(row.data), deletedAt: later })
    }
    twin.ws.send(
      JSON.stringify({ t: 'query', id: 1, name: 'sync.push', args: ['flight', [cancelled], 'twin-epoch'] })
    )

    await expect.poll(() => twin.messages.some((m) => m.t === 'result' && m.id === 1)).toBe(true)
    await expect.poll(() => flightsSent(phone.messages).at(-1), PROMPTLY).toBeNull()
    phone.ws.terminate()
    twin.ws.terminate()
  })
})
