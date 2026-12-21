/**
 * How each lookup a second screen may ask of the PC is treated (winglog-backend's docs/plans/lan-sync.md, step 3). Both sides read this
 * one table, so a device cannot name its own lane: the PC and the page decide by the lookup's name.
 */

/** Which of the two sets of slots a lookup uses: quick ones answer from the PC's own data, slow ones reach the sim or the internet. */
export type LanQueryLane = 'fast' | 'slow'

interface LanQueryKind {
  lane: LanQueryLane
  /** Whether the page may keep a worthwhile answer for the length of its connection: what it asks about changes only when the PC refreshes it. */
  keep: boolean
}

const FAST = { lane: 'fast', keep: false } as const
const FAST_KEPT = { lane: 'fast', keep: true } as const
const SLOW = { lane: 'slow', keep: false } as const

/** Every lookup the PC answers. The completeness test fails if `lanQueries` (create-lan.ts) has one that is not here. */
export const LAN_QUERY_KINDS: Record<string, LanQueryKind> = {
  airfields: FAST_KEPT,
  'settings.display': FAST,
  'settings.gsxRemote': FAST,
  'settings.beyondAtc': FAST,
  'settings.tracking': FAST,
  'settings.onlineNetwork': FAST,
  'gsx.routines': FAST,
  // Reaches the internet.
  'weather.metars': SLOW,
  // Waits for a read of the network's feed when the PC's is too old.
  'online.atis': SLOW,
  // Waits up to a few seconds for BeyondATC to answer. Twin only.
  'beyondatc.atis': SLOW,
  // The whole network's traffic, up to about 600 kB, built once per feed read and cached. The lane only keeps it apart from the quick
  // lookups: the PC frees the slot once the answer is handed to the socket, so the slots do not limit what queues on a slow link. The page
  // itself keeps one ask in flight.
  'online.trafficWhole': SLOW,
  'taxi.has': FAST,
  // Does nothing now: the PC fetches the shown flight's chart itself (flight-navdata-fetcher.ts). Kept, and left in this lane,
  // for pages that still ask.
  'taxi.refresh': SLOW,
  'taxi.get': FAST_KEPT,
  // Fetched from the sim the first time it is asked.
  stands: SLOW,
  // Does nothing now, as `taxi.refresh`.
  'navdata.refreshAirport': SLOW,
  'navdata.listRunways': FAST_KEPT,
  'navdata.listSids': FAST_KEPT,
  'navdata.listStars': FAST_KEPT,
  'navdata.listApproaches': FAST_KEPT,
  'navdata.procedureWaypoints': FAST_KEPT,
  // A twin's sync (multi-device Part 4): they read and write the database, so they sit in the slow lane and are never kept.
  'sync.pull': SLOW,
  'sync.push': SLOW,
  // Which completed flights have a recorded track: one cheap question, so it never waits behind the pages of a track.
  'sync.trackedFlights': FAST,
  // The recorded track of a completed flight, in pages.
  'sync.trackPoints': SLOW,
  // Asked once by a twin that has just paired (multi-device step 4).
  'settings.atPairing': FAST,
  // A twin's flight commands (multi-device Part 3): quick, and the answer says whether the sim PC took them.
  'flight.fly': FAST,
  'flight.start': FAST,
  'flight.finish': FAST,
  'flight.stop': FAST,
  'flight.cancel': FAST,
  // A free flight started from a second computer: the sim PC answers with the new flight's uuid, or a refusal (glass-map-pages.md, step 1b).
  'flight.startFree': FAST,
  // The airports of the free flight being tracked: flight data, not settings, so a twin may set them.
  'flight.setDestination': FAST,
  'flight.setDeparture': FAST,
  // A twin's procedure choice, named to the flight it is for: the answer says whether the sim PC took it (twin-gaps step 8, edges 1 and 2).
  'track.chooseProcedures': FAST
}

/** The lookups only a twin (another WingLog) may ask: a phone or tablet is refused them as if they did not exist. */
export const TWIN_ONLY_QUERIES: readonly string[] = [
  'sync.version',
  'sync.pull',
  'sync.push',
  'sync.trackedFlights',
  'sync.trackPoints',
  'settings.tracking',
  'settings.onlineNetwork',
  'settings.atPairing',
  'beyondatc.atis',
  'flight.fly',
  'flight.start',
  'flight.finish',
  'flight.stop',
  'flight.cancel',
  'flight.startFree',
  'flight.setDestination',
  'flight.setDeparture',
  'track.chooseProcedures'
]

/**
 * @param name A lookup's name.
 * @returns Its lane; a name not in the table is fast.
 */
export function laneOf(name: string): LanQueryLane {
  return Object.hasOwn(LAN_QUERY_KINDS, name) ? LAN_QUERY_KINDS[name].lane : 'fast'
}

/**
 * @param name A lookup's name.
 * @returns Whether the page may keep its answers.
 */
export function isKept(name: string): boolean {
  return Object.hasOwn(LAN_QUERY_KINDS, name) && LAN_QUERY_KINDS[name].keep
}

/**
 * Whether an answer is worth keeping: an empty list, nothing or false usually means "not loaded on the PC yet", and the next ask may
 * find the data there.
 *
 * @param data A lookup's answer.
 * @returns True for an answer that says something.
 */
export function isWorthKeeping(data: unknown): boolean {
  if (data === null || data === undefined || data === false) return false
  return !(Array.isArray(data) && data.length === 0)
}

/** The lookups that fetch fresh data for an airport; once one of these is answered, what the page kept about that airport is out of date. */
export const AIRPORT_REFRESH_QUERIES: readonly string[] = ['navdata.refreshAirport', 'taxi.refresh']
