import { beforeEach, describe, expect, it } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { IpcChannels, type FlightSuggestions, type HomeStats, type RouteMap } from '@shared/ipc'
import { eq } from 'drizzle-orm'
import { createAircraft } from '../db/aircraft-repo'
import { aircraft } from '../db/schema'
import { createDb, type WingLogDb } from '../db/client'
import {
  abandonFlight,
  completeFlight,
  createFlight,
  deleteFlight,
  recordOff,
  recordOn,
  startFlight
} from '../db/flight-repo'
import { createLanding } from '../db/landing-repo'
import type { SimTelemetry } from '@shared/ipc'
import { buildLandingRecord } from '../tracking/landing-capture'
import { fakeIpc } from './fake-ipc'
import { registerHomeHandlers } from './home-handlers'

// A touchdown on EGLL 27L: 1.2 m/s down, about 236 fpm.
const TOUCHDOWN = {
  latitude: 51.4649,
  longitude: -0.4398,
  headingTrueDeg: 269.7,
  verticalSpeedMs: -1.2,
  gForce: 1.2,
  pitchDeg: 3,
  bankDeg: 0,
  indicatedAirspeedMs: 68,
  groundSpeedMs: 70,
  windSpeedMs: 5,
  windDirectionDeg: 250,
  flapsHandleIndex: 4
} as SimTelemetry

describe('Home IPC handlers', () => {
  let db: WingLogDb
  let invoke: ReturnType<typeof fakeIpc>['invoke']
  let aircraftId: number

  /** Flies and completes a flight, and returns its id. */
  function fly(depIcao: string, arrIcao: string): number {
    const { id } = createFlight(db, { aircraftId, depIcao, arrIcao })
    startFlight(db, id, 6000)
    recordOff(db, id)
    recordOn(db, id)
    completeFlight(db, id, 3000)
    return id
  }

  beforeEach(() => {
    db = createDb(':memory:').db
    migrate(db, { migrationsFolder: 'drizzle' })
    aircraftId = createAircraft(db, { registration: 'G-EUPT', icaoType: 'A319' }).id
    const ipc = fakeIpc()
    invoke = ipc.invoke
    registerHomeHandlers(ipc.ipcMain, { db })
  })

  it('draws a line for each pair flown, from the real airport list, and none for an empty logbook', () => {
    expect(invoke(IpcChannels.logbookGetRouteMap)).toEqual({ routes: [], skippedRoutes: 0 })
    fly('EGLL', 'KJFK')
    fly('KJFK', 'EGLL')
    fly('EGLL', 'EGLL')
    const map = invoke(IpcChannels.logbookGetRouteMap) as RouteMap
    expect(map.skippedRoutes).toBe(0)
    expect(map.routes).toHaveLength(1)
    expect(map.routes[0]).toMatchObject({ a: { icao: 'EGLL' }, b: { icao: 'KJFK' }, flights: 2 })
    expect(map.routes[0].a.lat).toBeCloseTo(51.47, 1)
    expect(map.routes[0].b.lon).toBeCloseTo(-73.78, 1)
  })

  it('leaves out an airport the bundled list does not have, and counts it', () => {
    fly('EGLL', 'ZZZZ')
    expect(invoke(IpcChannels.logbookGetRouteMap)).toEqual({ routes: [], skippedRoutes: 1 })
  })

  it('works out the stats from the real airport list, with countries, the fleet and a landing', () => {
    const id = fly('EGLL', 'EDDF')
    fly('EDDF', 'LFPG')
    createLanding(db, buildLandingRecord(id, 1, 'EGLL', TOUCHDOWN, '2026-10-05T12:30:00Z'))
    const stats = invoke(IpcChannels.logbookGetHomeStats) as HomeStats
    expect(stats.totals).toMatchObject({ flights: 2, airports: 3, aircraft: 1, countries: 3 })
    expect(stats.totals.distanceM).toBeGreaterThan(500 * 1852)
    expect(stats.records.countriesVisited?.codes).toEqual(['DE', 'FR', 'GB'])
    expect(stats.records.favouriteType).toEqual({ icaoType: 'A319', flights: 2 })
    expect(stats.records.mostFlownAircraft).toMatchObject({ registration: 'G-EUPT', flights: 2 })
    expect(stats.records.smoothestLanding).toMatchObject({ flightId: id, verticalSpeedMs: -1.2 })
    expect(stats.flightsWithLanding).toBe(1)
    expect(stats.months).toHaveLength(12)
    expect(stats.months[11].flights).toBe(2)
  })

  it('still counts the flights of an aircraft that has since been deleted', () => {
    fly('EGLL', 'EDDF')
    const retired = createAircraft(db, { registration: 'G-GONE', icaoType: 'B744' }).id
    const { id } = createFlight(db, { aircraftId: retired, depIcao: 'EDDF', arrIcao: 'EGLL' })
    startFlight(db, id, 6000)
    recordOff(db, id)
    recordOn(db, id)
    completeFlight(db, id, 3000)
    db.update(aircraft).set({ deletedAt: new Date().toISOString() }).where(eq(aircraft.id, retired)).run()
    const stats = invoke(IpcChannels.logbookGetHomeStats) as HomeStats
    expect(stats.totals.aircraft).toBe(2)
  })

  it('ignores a deleted flight and one that is not completed', () => {
    const gone = fly('EGLL', 'KJFK')
    deleteFlight(db, gone)
    createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'OMDB' })
    const stats = invoke(IpcChannels.logbookGetHomeStats) as HomeStats
    expect(stats.totals.flights).toBe(0)
    expect(invoke(IpcChannels.logbookGetRouteMap)).toEqual({ routes: [], skippedRoutes: 0 })
    // No completed flight is left, so the current airport is the aircraft's own: where the deleted flight left it.
    expect(invoke(IpcChannels.logbookGetSuggestions)).toMatchObject({ from: 'KJFK', suggestions: [] })
  })

  it('suggests where to fly from the newest flight’s arrival', () => {
    fly('EGLL', 'EDDF')
    fly('EDDF', 'EGLL')
    fly('EGLL', 'EDDF')
    fly('EDDF', 'EGLL')
    const result = invoke(IpcChannels.logbookGetSuggestions) as FlightSuggestions
    expect(result.from).toBe('EGLL')
    expect(result.fromPosition?.lat).toBeCloseTo(51.47, 1)
    expect(result.suggestions).toMatchObject([{ icao: 'EDDF', flights: 2 }])
  })

  it('with no flight yet, starts from the current airport of an aircraft in the fleet', () => {
    createAircraft(db, { registration: 'G-HOME', icaoType: 'A320', currentIcao: 'EGLL' })
    const result = invoke(IpcChannels.logbookGetSuggestions) as FlightSuggestions
    expect(result.from).toBe('EGLL')
    expect(result.suggestions).toEqual([])
  })

  it('opens on Home, and on Track while a flight is planned or in progress', () => {
    expect(invoke(IpcChannels.appGetStartPage)).toBe('home')
    fly('EGLL', 'EDDF')
    expect(invoke(IpcChannels.appGetStartPage)).toBe('home')
    const { id } = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'KJFK' })
    expect(invoke(IpcChannels.appGetStartPage)).toBe('track')
    startFlight(db, id, 6000)
    expect(invoke(IpcChannels.appGetStartPage)).toBe('track')
    abandonFlight(db, id)
    expect(invoke(IpcChannels.appGetStartPage)).toBe('home')
  })
})
