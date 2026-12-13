import { describe, expect, it } from 'vitest'
import type { LanFlightSnapshot, TrackPoint } from '@shared/ipc'
import type { PlannedRoute } from '@shared/live'
import { emptyProcedureSelection } from '@shared/procedure-selection'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, eq, isNull } from 'drizzle-orm'
import { flight } from '../db/schema'
import { createAircraft } from '../db/aircraft-repo'
import { createDb } from '../db/client'
import { createFlight, deleteFlight, getFlightUuidById } from '../db/flight-repo'
import { FlightMirror, HELD_BACK, flightMirrorFor, mapFlightTopic } from './flight-mirror'

const HOST_ID = 7
const UUID = 'flight-uuid-1'

function snapshot(
  overrides: { tracking?: boolean; uuid?: string | null; flightId?: number } = {}
): LanFlightSnapshot {
  return {
    flight: {
      flightId: overrides.flightId ?? HOST_ID,
      uuid: overrides.uuid === undefined ? UUID : overrides.uuid,
      tracking: overrides.tracking ?? true,
      depIcao: 'EGLL',
      arrIcao: 'EGCC'
    },
    trackPoints: []
  } as unknown as LanFlightSnapshot
}

function point(id: number, flightId: number, phase: TrackPoint['phase'] = 'climb'): TrackPoint {
  return { id, flightId, phase, latitude: 51, longitude: -0.4 } as unknown as TrackPoint
}

describe('FlightMirror', () => {
  /** A mirror whose database knows the flight as local id 3 once `synced` is true. */
  function make(synced = true): FlightMirror {
    return new FlightMirror((uuid) => (synced && uuid === UUID ? 3 : undefined))
  }

  // Flight 458: the shutdown point arrives up to 10 s before the flight message that says tracking ended, and a sync lands in between.
  // Track then asked again, was told the flight was still tracked, and showed it again as "Shutdown".
  it('no longer reports the flight as tracked once its shutdown point has arrived', () => {
    const mirror = make()
    mirror.setFlight(snapshot(), () => [])
    expect(mirror.mapPoint(point(1, HOST_ID, 'taxi'))).not.toBeNull()
    expect(mirror.active()).toEqual({ flightId: 3, phase: 'taxi' })

    // The point itself still reaches this computer's screens: it is what ends the flight on Track.
    expect(mirror.mapPoint(point(2, HOST_ID, 'shutdown'))).toMatchObject({ flightId: 3, phase: 'shutdown' })

    expect(mirror.active()).toBeNull()
  })

  // Finishing runs the track cleanup, which sends older points again right after the shutdown point.
  it('stays ended when older points are sent again after the shutdown point', () => {
    const mirror = make()
    const track = [point(1, HOST_ID, 'cruise'), point(2, HOST_ID, 'shutdown')]
    mirror.setFlight(snapshot(), () => [track[0]!])
    mirror.mapPoint(track[1]!)

    mirror.mapPoints([track[0]!])
    expect(mirror.active()).toBeNull()
    mirror.mapPoint(track[0]!)
    expect(mirror.active()).toBeNull()
    mirror.livePoints(3)
    expect(mirror.active()).toBeNull()
  })

  it('shows no flight, rather than throwing, when the message has none it can read', () => {
    const mirror = make()
    for (const bad of [{}, { flight: null }, { flight: 'x' }]) {
      mirror.setFlight(bad as unknown as LanFlightSnapshot, () => [])
      expect(mirror.hostTracking()).toBe(false)
      expect(mirror.active()).toBeNull()
    }
  })

  // The next flight can be tracked before any message said the last one had ended: the two fall within one heartbeat.
  it('does not carry the last flight’s shutdown over to the next one', () => {
    const mirror = make()
    mirror.setFlight(snapshot(), () => [])
    mirror.mapPoint(point(1, HOST_ID, 'shutdown'))

    mirror.setFlight(snapshot({ flightId: HOST_ID + 1 }), () => [])

    expect(mirror.active()).toEqual({ flightId: 3, phase: 'preflight' })
  })

  it('knows nothing before the sim PC shows a flight', () => {
    const mirror = make()
    expect(mirror.active()).toBeNull()
    expect(mirror.mapPoint(point(1, HOST_ID))).toBeNull()
    expect(mirror.livePoints(3)).toBeNull()
  })

  it('says the sim PC is tracking a flight whether or not that flight has synced here yet', () => {
    const mirror = make(false)
    expect(mirror.hostTracking()).toBe(false)
    mirror.setFlight(snapshot({ tracking: false }), () => [])
    expect(mirror.hostTracking()).toBe(false)
    mirror.setFlight(snapshot(), () => [])
    expect(mirror.hostTracking()).toBe(true)
    mirror.clear()
    expect(mirror.hostTracking()).toBe(false)
  })

  it('re-labels the sim PC’s points with this computer’s id for the same flight, found by uuid', () => {
    const mirror = make()
    mirror.setFlight(snapshot(), () => [])
    expect(mirror.mapPoint(point(1, HOST_ID))).toMatchObject({ id: 1, flightId: 3 })
    expect(mirror.localIdOf(HOST_ID)).toBe(3)
    // Another flight id that happens to equal this computer’s own is not this flight.
    expect(mirror.mapPoint(point(2, 3))).toBeNull()
  })

  it('holds a point back until the flight has synced, so it is never shown against the wrong flight', () => {
    const mirror = make(false)
    mirror.setFlight(snapshot(), () => [])
    expect(mirror.mapPoint(point(1, HOST_ID))).toBeNull()
    expect(mirror.active()).toBeNull()
  })

  it('looks the flight up once for a whole track, not once per point (a 3,000-point track froze the app on every Track visit)', () => {
    // Before the uuid index the lookup scanned the flight table: 29 ms on the sim PC's real database, which holds 16 MB of OFPs. It is still one a track, not one a point.
    let lookups = 0
    const mirror = new FlightMirror((uuid) => {
      lookups++
      return uuid === UUID ? 3 : undefined
    })
    const recorded = Array.from({ length: 3000 }, (_, i) => point(i + 1, HOST_ID))
    mirror.setFlight(snapshot(), () => recorded)
    lookups = 0
    expect(mirror.livePoints(3)).toHaveLength(3000)
    expect(lookups).toBe(1)
  })

  it('says a flight is being tracked only when the sim PC is tracking it, with the latest phase', () => {
    const mirror = make()
    mirror.setFlight(snapshot({ tracking: false }), () => [])
    expect(mirror.active()).toBeNull()
    mirror.setFlight(snapshot(), () => [])
    expect(mirror.active()).toEqual({ flightId: 3, phase: 'preflight' })
    mirror.mapPoint(point(5, HOST_ID, 'cruise'))
    expect(mirror.active()).toEqual({ flightId: 3, phase: 'cruise' })
    mirror.setFlight(snapshot({ tracking: false }), () => [])
    mirror.setFlight(snapshot(), () => [])
    expect(mirror.active()).toEqual({ flightId: 3, phase: 'preflight' })
  })

  it('gives the points recorded so far of the tracked flight, and nothing for any other flight', () => {
    const mirror = make()
    const recorded = [point(1, HOST_ID), point(2, HOST_ID)]
    mirror.setFlight(snapshot(), () => recorded)
    expect(mirror.livePoints(3)?.map((p) => [p.id, p.flightId])).toEqual([
      [1, 3],
      [2, 3]
    ])
    expect(mirror.livePoints(4)).toBeNull()
    mirror.setFlight(snapshot({ tracking: false }), () => recorded)
    expect(mirror.livePoints(3)).toBeNull()
  })

  it('refuses a flight with no uuid, and forgets everything when cleared', () => {
    const mirror = make()
    mirror.setFlight(snapshot({ uuid: null }), () => [])
    expect(mirror.active()).toBeNull()
    mirror.setFlight(snapshot(), () => [])
    mirror.clear()
    expect(mirror.active()).toBeNull()
    expect(mirror.livePoints(3)).toBeNull()
  })
})

describe('mapFlightTopic', () => {
  const mirror = new FlightMirror((uuid) => (uuid === UUID ? 3 : undefined))
  mirror.setFlight(snapshot(), () => [])

  it('maps a point, and drops one whose flight is not known here', () => {
    expect(mapFlightTopic(mirror, 'trackingPoint', point(1, HOST_ID))).toMatchObject({ flightId: 3 })
    expect(mapFlightTopic(mirror, 'trackingPoint', point(1, 99))).toBe(HELD_BACK)
  })

  it('maps the points of a cleanup, keeping only the ones it can, and drops it when none', () => {
    const mapped = mapFlightTopic(mirror, 'trackingPointsUpdated', [
      point(1, HOST_ID),
      point(2, 99)
    ]) as TrackPoint[]
    expect(mapped.map((p) => p.id)).toEqual([1])
    expect(mapFlightTopic(mirror, 'trackingPointsUpdated', [point(2, 99)])).toBe(HELD_BACK)
  })

  it('looks the flight up once for a whole cleanup batch, not once per point (R7), and once per point that arrives live', () => {
    let lookups = 0
    const counting = new FlightMirror((uuid) => {
      lookups++
      return uuid === UUID ? 3 : undefined
    })
    counting.setFlight(snapshot(), () => [])
    lookups = 0
    const batch = Array.from({ length: 500 }, (_, i) => point(i + 1, HOST_ID))
    const mapped = mapFlightTopic(counting, 'trackingPointsUpdated', batch) as TrackPoint[]
    expect(mapped).toHaveLength(500)
    expect(mapped.every((p) => p.flightId === 3)).toBe(true)
    expect(lookups).toBe(1)
    // A point arriving live is one lookup; with the uuid index that lookup is a search, which flightMirrorFor's test below checks.
    lookups = 0
    mapFlightTopic(counting, 'trackingPoint', point(501, HOST_ID))
    expect(lookups).toBe(1)
  })

  it('a batch of other flights’ points is dropped after one lookup for each flight, and the phase of the last kept point is remembered', () => {
    const mixed = [
      point(1, 99, 'cruise'),
      point(2, HOST_ID, 'descent'),
      point(3, 99, 'cruise'),
      point(4, HOST_ID, 'approach')
    ]
    const mapped = mapFlightTopic(mirror, 'trackingPointsUpdated', mixed) as TrackPoint[]
    expect(mapped.map((p) => p.id)).toEqual([2, 4])
    expect(mirror.active()?.phase).toBe('approach')
  })

  it('drops a point or a batch that is not one (a host on another version) instead of throwing in the link’s handler', () => {
    for (const odd of [null, 'x', 7, {}]) {
      expect(() => mapFlightTopic(mirror, 'trackingPointsUpdated', odd)).not.toThrow()
      expect(mapFlightTopic(mirror, 'trackingPointsUpdated', odd)).toBe(HELD_BACK)
    }
    expect(mapFlightTopic(mirror, 'trackingPointsUpdated', [null, 'x', point(1, HOST_ID)])).toMatchObject([
      { id: 1 }
    ])
    expect(mapFlightTopic(mirror, 'trackingPoint', null)).toBe(HELD_BACK)
    expect(mapFlightTopic(mirror, 'trackingPoint', 'x')).toBe(HELD_BACK)
  })

  it('holds back the sim PC’s procedure choice unless it is flying a flight, then passes it on (step 9, option 1)', () => {
    const idle = new FlightMirror(() => 3)
    expect(mapFlightTopic(idle, 'procedureSelection', { sidIdent: 'X' })).toBe(HELD_BACK)
    expect(mapFlightTopic(idle, 'procedureSelection', null)).toBe(HELD_BACK)
    expect(mapFlightTopic(mirror, 'procedureSelection', { sidIdent: 'X' })).toEqual({ sidIdent: 'X' })
    expect(mapFlightTopic(mirror, 'procedureSelection', null)).toBeNull()
  })

  it('passes every other topic on as it came', () => {
    const payload = { state: 'connected' }
    expect(mapFlightTopic(mirror, 'gsxRemoteStatus', payload)).toBe(payload)
  })

  it('passes a null on as a null: the host clearing a topic is not a value held back', () => {
    for (const topic of [
      'gsxRoutine',
      'taxiRoute',
      'plannedRoute',
      'gsxRemotePrompt',
      'gsxRemoteGate',
      'beyondAtcArrival'
    ]) {
      expect(mapFlightTopic(mirror, topic, null), topic).toBeNull()
    }
  })
})

describe('the planned route re-labelled for this computer', () => {
  function route(overrides: Partial<PlannedRoute> = {}): PlannedRoute {
    return {
      flightId: 445,
      flightUuid: UUID,
      revision: 2,
      selection: emptyProcedureSelection(),
      waypoints: [],
      ...overrides
    }
  }

  it('gives the route this computer’s id for its flight, found by uuid and not by the sim PC’s id', () => {
    // The sim PC's id for the flight (445) and this computer's (3) differ; 3 here is also not the tracked flight's snapshot.
    const mirror = new FlightMirror((uuid) => (uuid === UUID ? 3 : undefined))
    expect(mapFlightTopic(mirror, 'plannedRoute', route())).toMatchObject({
      flightId: 3,
      flightUuid: UUID,
      revision: 2
    })
  })

  it('maps the route of a planned flight that is not being tracked, since it needs no snapshot', () => {
    const mirror = new FlightMirror((uuid) => (uuid === UUID ? 3 : undefined))
    mirror.setFlight(snapshot({ tracking: false }), () => [])
    expect(mapFlightTopic(mirror, 'plannedRoute', route())).toMatchObject({ flightId: 3 })
  })

  it('shows no route (null, not the one before) until its flight has synced, then releases it once, re-labelled', () => {
    let synced = false
    const mirror = new FlightMirror((uuid) => (synced && uuid === UUID ? 3 : undefined))
    expect(mapFlightTopic(mirror, 'plannedRoute', route())).toBeNull()
    expect(mirror.releaseHeldRoute()).toBeNull()
    synced = true
    expect(mirror.releaseHeldRoute()).toMatchObject({ flightId: 3, revision: 2 })
    expect(mirror.releaseHeldRoute()).toBeNull()
  })

  it('shows no route for one that says no uuid, or a uuid that is not a text, rather than against whatever flight has its id', () => {
    const lookups: unknown[] = []
    const mirror = new FlightMirror((uuid) => {
      lookups.push(uuid)
      return 3
    })
    expect(mapFlightTopic(mirror, 'plannedRoute', route({ flightUuid: undefined }))).toBeNull()
    for (const odd of [7, {}, ['u'], true, null]) {
      expect(
        mapFlightTopic(mirror, 'plannedRoute', route({ flightUuid: odd as never })),
        String(odd)
      ).toBeNull()
    }
    // Nothing but a text ever reaches the database lookup.
    expect(lookups).toEqual([])
  })

  it('keeps only the newest route held, and drops it when the sim PC clears its route or the link closes', () => {
    let synced = false
    const mirror = new FlightMirror((uuid) => (synced && uuid === UUID ? 3 : undefined))
    mapFlightTopic(mirror, 'plannedRoute', route({ revision: 1 }))
    mapFlightTopic(mirror, 'plannedRoute', route({ revision: 2 }))
    synced = true
    expect(mirror.releaseHeldRoute()).toMatchObject({ revision: 2 })
    synced = false
    mapFlightTopic(mirror, 'plannedRoute', route())
    expect(mapFlightTopic(mirror, 'plannedRoute', null)).toBeNull()
    synced = true
    expect(mirror.releaseHeldRoute()).toBeNull()
    synced = false
    mapFlightTopic(mirror, 'plannedRoute', route())
    mirror.clear()
    synced = true
    expect(mirror.releaseHeldRoute()).toBeNull()
  })
})

describe('a snapshot whose uuid is not a text', () => {
  it('names no flight, and is never looked up, rather than throwing inside the link', () => {
    const lookups: unknown[] = []
    const mirror = new FlightMirror((uuid) => {
      lookups.push(uuid)
      return 3
    })
    for (const odd of [7, {}, ['u'], true]) {
      mirror.setFlight(snapshot({ uuid: odd as never }), () => [])
      expect(mirror.localIdOf(HOST_ID), String(odd)).toBeNull()
      expect(mirror.mapPoint(point(1, HOST_ID))).toBeNull()
      expect(mirror.active()).toBeNull()
      expect(mirror.livePoints(3)).toBeNull()
    }
    expect(lookups).toEqual([])
  })
})

describe('flightMirrorFor', () => {
  it('finds a flight by a search on the uuid index, not a scan of the flight table (each flight row holds its OFP)', () => {
    const { db, sqlite } = createDb(':memory:')
    migrate(db, { migrationsFolder: 'drizzle' })
    const { sql } = db
      .select({ id: flight.id })
      .from(flight)
      .where(and(eq(flight.uuid, 'x'), isNull(flight.deletedAt)))
      .toSQL()
    const plan = (sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('x') as { detail: string }[])
      .map((row) => row.detail)
      .join(' | ')
    expect(plan).toMatch(/SEARCH/)
    expect(plan).toContain('flight_uuid_idx')
    expect(plan).not.toMatch(/SCAN/)
  })

  it('finds a live flight of this computer by uuid and not a deleted one, for points, the tracked flight and a route alike', () => {
    const { db } = createDb(':memory:')
    migrate(db, { migrationsFolder: 'drizzle' })
    const aircraftId = createAircraft(db, { registration: 'G-MIRR', icaoType: 'A320' }).id
    const flight = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC' })
    const uuid = getFlightUuidById(db, flight.id) as string
    const mirror = flightMirrorFor(db)
    mirror.setFlight(snapshot({ uuid }), () => [])
    expect(mirror.active()).toMatchObject({ flightId: flight.id })
    expect(mirror.mapPoint(point(1, HOST_ID))).toMatchObject({ flightId: flight.id })
    expect(
      mirror.mapRoute({
        flightId: 9,
        flightUuid: uuid,
        revision: 1,
        selection: emptyProcedureSelection(),
        waypoints: []
      })
    ).toMatchObject({ flightId: flight.id })

    deleteFlight(db, flight.id)
    expect(mirror.active()).toBeNull()
    expect(mirror.mapPoint(point(2, HOST_ID))).toBeNull()
    expect(
      mirror.mapRoute({
        flightId: 9,
        flightUuid: uuid,
        revision: 2,
        selection: emptyProcedureSelection(),
        waypoints: []
      })
    ).toBeNull()
  })
})
