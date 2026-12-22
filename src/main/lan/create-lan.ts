/** Builds the second-screen server and its controller from the app's real parts. */

import { networkInterfaces } from 'node:os'
import { allRoutines } from '@shared/gsx-routines'
import type { WingLogDb } from '../db/client'
import {
  addLanDevice,
  findActiveLanDevice,
  listLanDevices,
  renameLanDevice,
  revokeLanDevice,
  revokeLanDevicesOfKind,
  touchLanDevice
} from '../db/lan-device-repo'
import { listHiddenBuiltIns, listOwnRoutines } from '../db/gsx-routine-repo'
import {
  getAltitudeUnit,
  getAppLanguage,
  getBeyondAtcSettings,
  getGsxRemoteSettings,
  getTrackingSettings,
  getLanSettings,
  getMapLanguage,
  getTheme,
  getWeightUnit,
  getWindSpeedUnit,
  setLanSettings
} from '../db/settings-repo'
import type { LiveHub } from '../live/LiveHub'
import type { OnlineNetwork, ProcedureSelection, TrackingSettings } from '@shared/ipc'
import type { ProcedureSelectionStore } from '../procedures/ProcedureSelectionStore'
import type { TrackingController } from '../tracking/TrackingController'
import { listAirfields } from '../airports/airfields'
import type { SimFacilitiesProvider } from '../navdata/sim-facilities-provider'
import { listLanAddresses, type LanAddress } from './adapters'
import { defaultRouteAddress } from './default-route'
import { trackCommands } from '../live/commands'
import type { LiveCommand } from '@shared/live'
import { fetchMetars } from '../weather/metar-client'
import { LanController } from './LanController'
import { clearDeferredRows } from '../db/sync-deferred-repo'
import { getOnlineNetworkSettings } from '../online/online-settings'
import { twinOrigin, twinSyncDeviceQueries, twinSyncQueries } from './twin-sync'
import { twinFlightQueries, type FlightControl } from './twin-flight'
import { twinProcedureQueries } from './twin-procedures'
import { shownFlightUuid as shownUuidOf } from '../procedures/shown-flight-uuid'
import { onLocalWrite } from '../sync/local-write-hints'
import { lanFlightKey, lanFlightSnapshot } from './lan-flight'
import { LanServer, type LanServerDeps, type StaticFile } from './LanServer'
import { PlannedRoutePublisher } from './PlannedRoutePublisher'
import { staticFilesFrom } from './static-files'
import { standsForDevices } from './stands-for-devices'
import type { HostIdentity, HostIdentityStore } from './host-identity-store'
import { logger } from '../logging/logger'
import { localSyncVersion, SYNC_PROTOCOL_VERSION } from '../sync/sync-version'

/** What the second screen needs from the rest of the app. */
export interface CreateLanDeps {
  db: WingLogDb
  /** The database file's path: where a twin's sync conflicts are logged, next to it. */
  dbPath: string
  /** What a twin may make this computer do with a flight (fly, start, finish, stop, cancel). */
  flightControl: FlightControl
  /** Called when another WingLog changed data here (rows it pushed, a flight it flew or cancelled): the window reads again. */
  onTwinChange?: () => void
  liveHub: Pick<LiveHub, 'subscribe' | 'snapshot' | 'publish'>
  trackingController: Pick<TrackingController, 'getActive' | 'on'>
  /** The procedure choice for the flight shown: the one every screen follows. */
  selection: Pick<ProcedureSelectionStore, 'current' | 'set' | 'on' | 'refresh' | 'shownFlightId'>
  /** The cached taxi charts, stands and procedures a device's map and Procedures dialog show. */
  navdata: Pick<
    SimFacilitiesProvider,
    | 'hasTaxiNetwork'
    | 'hasStands'
    | 'getTaxiNetwork'
    | 'getStands'
    | 'listRunways'
    | 'listSids'
    | 'listStars'
    | 'listApproaches'
    | 'getProcedureWaypoints'
    | 'onAirportRefreshed'
  >
  /** The BeyondATC and GSX Remote commands a second screen may send (the same tables the window's own channels use). */
  addOnCommands: Partial<Record<LiveCommand, (...args: unknown[]) => void>>
  /** The live ATIS for the weather panel's airports, as the PC's own window asks for it (it checks the request). */
  atis: (requests: unknown) => Promise<unknown>
  /** BeyondATC's ATIS read fresh, for the BeyondATC page's ATIS button on a twin. */
  beyondAtcAtis: () => Promise<unknown>
  /** The whole network's traffic, from the feed held (cached per feed read). */
  trafficWhole: () => unknown
  /** The User-Agent METAR lookups send. */
  userAgent: string
  /** Where METAR lookups go: the real service unless an end-to-end test says otherwise (an unpackaged build only; see index.ts). */
  metarUrl?: string
  /** The OS language the PC reports, which its "system" language setting follows; the phone shows the same one. */
  systemLocale?: () => string
  /** The built page's folder (`out/lan`). */
  pageFolder: string
  /** An acceptance test's own address to listen on, instead of the machine's (an unpackaged build only; see index.ts). */
  testAddress?: string
  /** Where the sim PC keeps its TLS identity. Without one (tests that do not need twins) only phones can connect. */
  identityStore?: HostIdentityStore
}

/**
 * @param value A lookup argument from a device.
 * @returns The airport code when it is 3 or 4 letters or digits.
 * @throws When it is anything else.
 */
function icaoArg(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z0-9]{3,4}$/.test(value)) throw new Error('Invalid airport')
  return value
}

/**
 * @param value A runway, procedure or transition name from a device.
 * @returns The name when it is a short string, or null when it is null or absent.
 * @throws When it is anything else.
 */
function nameArg(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' || value.length === 0 || value.length > 40) throw new Error('Invalid name')
  return value
}

/** The kinds of procedure a device may ask the legs of. */
const PROCEDURE_KINDS = ['sid', 'star', 'approach'] as const

/** The most airports one weather lookup may ask about. */
const MAX_METAR_CODES = 6

/** What of the PC's own only a twin reads (`twinReadQueries`): two settings and BeyondATC's ATIS. */
export interface TwinReads {
  /** Whether tracking starts and finishes a flight by itself on this PC. A twin shows both read only; only this PC changes them. */
  tracking(): TrackingSettings
  /** The online network chosen on this PC, or null for none. A twin reads it to offer filing on that network; it never changes it. */
  onlineNetwork(): OnlineNetwork | null
  /** BeyondATC's ATIS, read fresh, for the BeyondATC page's ATIS button on a twin (the PC's own button reads it the same way). */
  beyondAtcAtis(): Promise<unknown>
}

/** The PC's own settings and weather a device's pages read, as lookups. */
export interface LanLocalData {
  /** The unit and map-language settings, so the page shows figures as the PC does. */
  display(): unknown
  /** Whether GSX Remote and BeyondATC are switched on at the PC (their pages only show then). */
  addOns(): { gsxRemote: boolean; beyondAtc: boolean }
  /** The GSX routines a device may start: the built-ins, then the pilot's own. Read only; editing stays on the PC. */
  routines(): unknown
  /** Current METARs for airport codes. */
  metars(codes: unknown): Promise<unknown>
  /** The live ATIS for the weather panel's airports. Checks the request. */
  atis(requests: unknown): Promise<unknown>
  /** The whole network's traffic for a screen set to "Whole network". */
  trafficWhole(): unknown
}

/**
 * The PC's own settings that only a twin reads, to show them (automatic start and finish) or to act on them (which network to file on).
 * A phone has no use for them and is refused them as if they did not exist (`TWIN_ONLY_QUERIES`). Read only: a twin never changes them.
 *
 * @param local The PC's settings.
 * @returns The queries table.
 */
export function twinReadQueries(local: TwinReads): Record<string, (...args: unknown[]) => unknown> {
  return {
    'settings.tracking': () => local.tracking(),
    // Only the network's name: the member numbers stay on the PC.
    'settings.onlineNetwork': () => ({ network: local.onlineNetwork() }),
    // Read fresh each time, and held back by nothing: a phone must not read it while the pilot is online and BeyondATC is hidden.
    'beyondatc.atis': () => local.beyondAtcAtis()
  }
}

/**
 * The read-only lookups a device may ask for: the airfield list, an airport's taxi chart, stands, runways and procedures by its code,
 * the PC's unit settings, which add-ons are on, and weather.
 *
 * @param navdata The cached navdata provider.
 * @param local The PC's settings and weather.
 * @returns The queries table.
 */
export function lanQueries(
  navdata: CreateLanDeps['navdata'],
  local: LanLocalData
): Record<string, (...args: unknown[]) => unknown> {
  const stands = standsForDevices(navdata, () => Date.now())
  return {
    airfields: () => listAirfields(),
    'settings.display': () => local.display(),
    // Only whether they are on: the host and port stay on the PC.
    'settings.gsxRemote': () => ({ enabled: local.addOns().gsxRemote, host: '', port: 1 }),
    'settings.beyondAtc': () => ({ enabled: local.addOns().beyondAtc, host: '' }),
    'gsx.routines': () => local.routines(),
    'weather.metars': (codes) => {
      if (!Array.isArray(codes) || codes.length > MAX_METAR_CODES) throw new Error('Invalid airports')
      return local.metars(codes)
    },
    'online.atis': (requests) => local.atis(requests),
    'online.trafficWhole': () => local.trafficWhole(),
    'taxi.has': (icao) => navdata.hasTaxiNetwork(icaoArg(icao)),
    // The PC fetches the shown flight's navdata itself (FlightNavdataFetcher), so the refreshes only answer, for pages that still ask.
    // `stands` may fetch an airport the PC has not got, one at a time and seldom for one that gave nothing (stands-for-devices.ts).
    'taxi.refresh': (icao) => void icaoArg(icao),
    'taxi.get': (icao) => navdata.getTaxiNetwork(icaoArg(icao)),
    stands: (icao) => stands(icaoArg(icao)),
    'navdata.refreshAirport': (icao) => void icaoArg(icao),
    'navdata.listRunways': (icao) => navdata.listRunways(icaoArg(icao)),
    'navdata.listSids': (icao, runway) => navdata.listSids(icaoArg(icao), nameArg(runway)),
    'navdata.listStars': (icao, runway) => navdata.listStars(icaoArg(icao), nameArg(runway)),
    'navdata.listApproaches': (icao, runway) => navdata.listApproaches(icaoArg(icao), nameArg(runway)),
    'navdata.procedureWaypoints': (icao, kind, identifier, runway, transition) => {
      const checked = PROCEDURE_KINDS.find((k) => k === kind)
      const name = nameArg(identifier)
      if (!checked || name === null) throw new Error('Invalid procedure')
      return navdata.getProcedureWaypoints(icaoArg(icao), checked, name, nameArg(runway), nameArg(transition))
    }
  }
}

/**
 * Forgets the rows kept for a device that was revoked (a twin that is gone does not come back to have them tried again). Separate from the
 * revoke so that the caller can drop the device's open sockets first: this write can fail, and the revoked device must not stay connected
 * because of it.
 *
 * @param db The database.
 * @param id The device.
 */
function forgetDevice(db: WingLogDb, id: number): void {
  clearDeferredRows(db, twinOrigin(id))
}

/**
 * @param db The database.
 * @returns What the server needs to add, find, touch and revoke the paired devices.
 */
function serverDevices(db: WingLogDb): LanServerDeps['devices'] {
  return {
    add: (name, tokenHash, kind) => addLanDevice(db, name, tokenHash, new Date().toISOString(), kind),
    find: (tokenHash) => findActiveLanDevice(db, tokenHash),
    touch: (id) => touchLanDevice(db, id, new Date().toISOString()),
    revoke: (id) => revokeLanDevice(db, id, new Date().toISOString()),
    forget: (id) => forgetDevice(db, id)
  }
}

/**
 * Loads the sim PC's identity for the server. A new one means every paired twin pinned another certificate, and its token travelled in the
 * clear, so each is revoked: it shows "certificate changed" and the pilot pairs it again. Phones are not affected. The new identity is
 * kept only after that, so a failure in between (the load throws, the server runs for phones only) leaves the old identity in place and the
 * next start makes a new one and revokes again.
 *
 * @param db The database.
 * @param store Where the identity is kept.
 * @returns The identity, or null when this computer cannot keep one safely.
 */
async function loadIdentityRevokingTwins(
  db: WingLogDb,
  store: HostIdentityStore
): Promise<HostIdentity | null> {
  const identity = await store.load()
  if (identity?.isNew) {
    const twins = listLanDevices(db).filter((device) => device.kind === 'twin')
    const revoked = revokeLanDevicesOfKind(db, 'twin', new Date().toISOString())
    for (const twin of twins) clearDeferredRows(db, twinOrigin(twin.id))
    logger.info(`[lan] made a new identity for the sim PC; ${revoked} paired twin(s) unpaired`)
    await store.save(identity)
  }
  return identity
}

/**
 * @param route The planned route publisher.
 * @param selection The procedure choice.
 * @param source Which kind of device sent the choice, for the log.
 * @param shownFlightUuid The uuid of the flight shown, or null: a choice that names another flight is left out.
 * @returns What a device's choice does.
 */
export function chooseProcedures(
  route: Pick<PlannedRoutePublisher, 'publishedCount' | 'resend'>,
  selection: Pick<ProcedureSelectionStore, 'set'>,
  source: 'phone' | 'twin',
  shownFlightUuid: () => string | null = () => null
): { setProcedureSelection(chosen: ProcedureSelection, flightUuid?: string): void } {
  return {
    setProcedureSelection: (chosen, flightUuid) => {
      // A device that says which flight its choice is for is heard only for the flight shown: it may be a moment behind. It is answered with
      // the current route, as a choice the PC already had is, which is how it learns what the PC really holds.
      if (flightUuid !== undefined && flightUuid !== shownFlightUuid()) {
        logger.warn(
          `[selection] a choice from a ${source} for another flight than the one shown was left out`
        )
        route.resend()
        return
      }
      const before = route.publishedCount
      selection.set(chosen, source)
      // A choice the PC already had changes nothing and so builds no new route: answer it with the current one, which is how the
      // device learns it was heard.
      if (route.publishedCount === before) route.resend()
    }
  }
}

/**
 * Builds the route again whenever what it is made from may have changed, and once now.
 *
 * @param route The planned route publisher.
 * @param selection The procedure choice.
 * @param trackingController Tracking.
 * @param navdata The navdata cache.
 */
function followRoute(
  route: Pick<PlannedRoutePublisher, 'refresh'>,
  selection: Pick<ProcedureSelectionStore, 'on'>,
  trackingController: Pick<TrackingController, 'on'>,
  navdata: Pick<CreateLanDeps['navdata'], 'onAirportRefreshed'>
): void {
  selection.on('changed', () => route.refresh())
  for (const event of ['started', 'stopped', 'completed'] as const)
    trackingController.on(event, () => route.refresh())
  navdata.onAirportRefreshed(() => route.refresh())
  route.refresh()
}

/**
 * What a phone's command and a twin's choice do, each named to the flight shown.
 *
 * @param db The database.
 * @param route The planned route publisher.
 * @param selection The procedure choice.
 * @returns The phone's command, and the twin's lookup for a choice named to a flight.
 */
function deviceChoices(
  db: WingLogDb,
  route: Pick<PlannedRoutePublisher, 'publishedCount' | 'resend'>,
  selection: Pick<ProcedureSelectionStore, 'set' | 'shownFlightId'>
): {
  phone: ReturnType<typeof chooseProcedures>
  /** The twin-only lookup that takes a choice named to a flight. */
  queries: ReturnType<typeof twinProcedureQueries>
} {
  const shownFlightUuid = (): string | null => shownUuidOf(db, selection)
  const twin = chooseProcedures(route, selection, 'twin', shownFlightUuid)
  return {
    phone: chooseProcedures(route, selection, 'phone', shownFlightUuid),
    queries: twinProcedureQueries({
      shownFlightUuid,
      choose: (chosen) => twin.setProcedureSelection(chosen)
    })
  }
}

/**
 * What runs when a twin's push or command may have changed the flight shown: the window is told, the procedure store looks at the flight's row
 * again (a Mac accepting a BeyondATC runway change writes its choice on the row), so the route follows its change, and every device hears of
 * the flight.
 *
 * @param onTwinChange Tells the window its data changed.
 * @param selection The procedure store.
 * @param checkFlight Has the devices told of a changed flight.
 * @returns The function to run.
 */
function afterTwinChange(
  onTwinChange: (() => void) | undefined,
  selection: Pick<ProcedureSelectionStore, 'refresh'>,
  checkFlight: () => void
): () => void {
  return () => {
    onTwinChange?.()
    selection.refresh()
    checkFlight()
  }
}

/**
 * A write to this PC's database is a hint to the twins that they can sync, and may have changed the flight shown, which every device hears of
 * at once.
 *
 * @param server The second-screen server.
 */
function followLocalWrites(server: Pick<LanServer, 'notifyTwins' | 'checkFlightSoon'>): void {
  onLocalWrite(() => {
    server.notifyTwins()
    server.checkFlightSoon()
  })
}

/**
 * The second-screen controller, wired to the database, the live hub and the machine's network. A device may send only the commands in the
 * remote-safe tables (`live/commands.ts`): BeyondATC, GSX Remote and choosing procedures.
 *
 * @param deps The database, hub, tracking and page folder.
 * @returns The controller; call `init()` to start the server if it was left on.
 */
export function createLan({
  db,
  dbPath,
  flightControl,
  onTwinChange,
  liveHub,
  trackingController,
  selection,
  navdata,
  addOnCommands,
  atis,
  beyondAtcAtis,
  trafficWhole,
  userAgent,
  metarUrl,
  systemLocale = () => 'en',
  pageFolder,
  testAddress,
  identityStore
}: CreateLanDeps): LanController {
  // The planned route of the flight shown, built here and pushed to the devices: built again whenever the choice, the flight or the
  // navdata it uses may have changed.
  const route = new PlannedRoutePublisher({
    db,
    hub: liveHub,
    navdata,
    activeFlightId: () => trackingController.getActive()?.flightId,
    chosenSelection: () => selection.current()
  })
  followRoute(route, selection, trackingController, navdata)
  const twinChanged = afterTwinChange(onTwinChange, selection, () => server.checkFlightSoon())
  const choices = deviceChoices(db, route, selection)
  // The page is read from disk the first time a device asks for it, not at every launch.
  let files: ((path: string) => StaticFile | null) | undefined
  const server = new LanServer({
    hub: liveHub,
    commands: {
      ...addOnCommands,
      ...trackCommands(choices.phone)
    },
    devices: serverDevices(db),
    // Each kind of device has its own switch; the server runs while either is on, and refuses a token of a kind that is off.
    enabledKinds: () => {
      const settings = getLanSettings(db)
      return { screen: settings.enabled, twin: settings.twinEnabled }
    },
    deviceQueries: twinSyncDeviceQueries(db, dbPath, twinChanged),
    queries: {
      ...twinSyncQueries(db),
      ...twinFlightQueries(flightControl, twinChanged),
      ...choices.queries,
      ...twinReadQueries({
        tracking: () => getTrackingSettings(db),
        onlineNetwork: () => getOnlineNetworkSettings(db).network,
        beyondAtcAtis: () => beyondAtcAtis()
      }),
      ...lanQueries(navdata, {
        display: () => ({
          weightUnit: getWeightUnit(db),
          altitudeUnit: getAltitudeUnit(db),
          windSpeedUnit: getWindSpeedUnit(db),
          mapLanguage: getMapLanguage(db),
          appLanguage: getAppLanguage(db),
          theme: getTheme(db),
          systemLocale: systemLocale()
        }),
        addOns: () => ({
          gsxRemote: getGsxRemoteSettings(db).enabled,
          beyondAtc: getBeyondAtcSettings(db).enabled
        }),
        routines: () => allRoutines(listOwnRoutines(db).routines, listHiddenBuiltIns(db)),
        metars: (codes) => fetchMetars(codes, userAgent, metarUrl),
        atis: (requests) => atis(requests),
        trafficWhole: () => trafficWhole()
      })
    },
    flightKey: () => lanFlightKey(db, trackingController.getActive()?.flightId),
    onFlightChanged: () => route.refresh(),
    flight: () => lanFlightSnapshot(db, trackingController.getActive()?.flightId, selection.current()),
    staticFile: (path) => (files ??= staticFilesFrom(pageFolder))(path),
    identity: identityStore ? () => loadIdentityRevokingTwins(db, identityStore) : undefined,
    syncVersion: SYNC_PROTOCOL_VERSION,
    syncSchema: localSyncVersion(db).schema,
    now: () => Date.now()
  })
  followLocalWrites(server)
  return new LanController({
    server,
    settings: { get: () => getLanSettings(db), set: (settings) => setLanSettings(db, settings) },
    addresses: (): LanAddress[] =>
      testAddress
        ? [{ adapter: 'Test network', address: testAddress, kind: 'physical' }]
        : listLanAddresses(networkInterfaces()),
    routeAddress: () => (testAddress ? Promise.resolve(null) : defaultRouteAddress()),
    devices: {
      list: () => listLanDevices(db),
      revoke: (id) => revokeLanDevice(db, id, new Date().toISOString()),
      rename: (id, name) => renameLanDevice(db, id, name),
      forget: (id) => forgetDevice(db, id)
    },
    now: () => Date.now()
  })
}
