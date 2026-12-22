import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { createDb, type WingLogDb } from './client'
import { createAircraft, getAircraftById, getAircraftByRegistration } from './aircraft-repo'
import { createLanding, getLandingByFlight, type NewLanding } from './landing-repo'
import { aircraft as aircraftTable, flight as flightTable } from './schema'
import { getAircraftIdForTitle } from './settings-repo'
import { createTrackPoint, listTrackPoints } from './track-point-repo'
import { greatCircleDistanceNm } from '../airports/airport-search'
import {
  abandonAllPlanned,
  abandonFlight,
  completeFlight,
  createFlight,
  createFreeFlight,
  createHistoricalFlight,
  deleteFlight,
  getDeleteLocationImpact,
  finalizeFuelOut,
  getFlight,
  getFlightUuidById,
  getLiveFlight,
  getLiveFlightIdByUuid,
  getInProgressFlight,
  isFlightInProgress,
  linkAircraftToFlight,
  listCompletedFlights,
  listFlights,
  listFlightSummaries,
  listFlightsByAircraft,
  listLastParkedByAircraft,
  recordOff,
  recordOn,
  setArrIcao,
  setParkedStand,
  setSelectedProcedures,
  startFlight
} from './flight-repo'
import { getFleetStats, getLogbookStats } from './flight-stats-repo'

function newLandingFixture(flightId: number): NewLanding {
  return {
    flightId,
    seq: 1,
    icao: 'EGCC',
    touchdownTsUtc: '2026-09-01T12:00:00.000Z',
    verticalSpeedMs: -1.5,
    gForce: 1.2,
    pitchDeg: 3,
    bankDeg: 0,
    headingTrueDeg: 70,
    indicatedAirspeedMs: 65,
    groundSpeedMs: 65,
    windSpeedMs: 3,
    windDirectionDeg: 250,
    headwindMs: 2,
    crosswindMs: 1,
    crabDeg: 4,
    runwayIdent: '07L',
    distanceFromThresholdM: 120,
    centrelineOffsetM: 2,
    flapSetting: 3,
    touchdownSource: 'derived',
    runwaySource: null
  }
}

describe('flight repo', () => {
  let db: WingLogDb
  let aircraftId: number

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    aircraftId = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' }).id
  })

  it('starts empty', () => {
    expect(listFlights(db)).toEqual([])
    expect(listFlightSummaries(db)).toEqual([])
  })

  it('creates a planned flight with defaults applied', () => {
    const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })

    expect(created.id).toBeTypeOf('number')
    expect(created.status).toBe('planned')
    expect(created.aircraftId).toBe(aircraftId)
    expect(created.depIcao).toBe('EGLL')
    expect(created.arrIcao).toBe('VHHH')
    expect(created.altnIcao).toBeNull()
    expect(listFlights(db)).toEqual([created])
  })

  it('stores OFP-derived fields', () => {
    const created = createFlight(db, {
      aircraftId,
      depIcao: 'EGLL',
      arrIcao: 'VHHH',
      altnIcao: 'VMMC',
      flightNumber: 'BAW31',
      cruiseAltM: 10058.4,
      fuelPlannedKg: 85029,
      pax: 328,
      ofpId: '184216371',
      ofpJson: '{"raw":true}'
    })

    expect(created.flightNumber).toBe('BAW31')
    expect(created.cruiseAltM).toBe(10058.4)
    expect(created.fuelPlannedKg).toBe(85029)
    expect(created.pax).toBe(328)
    expect(created.ofpId).toBe('184216371')
    expect(created.ofpJson).toBe('{"raw":true}')
  })

  it('rejects a flight for a nonexistent aircraft', () => {
    expect(() => createFlight(db, { aircraftId: 99999, depIcao: 'EGLL', arrIcao: 'VHHH' })).toThrow()
  })

  it('stores the selected procedures given at creation, and lets setSelectedProcedures overwrite them (Phase 5)', () => {
    const created = createFlight(db, {
      aircraftId,
      depIcao: 'EGLL',
      arrIcao: 'VHHH',
      selectedDepartureRunway: '27R',
      selectedSidIdent: 'BPK7F'
    })
    expect(created.selectedDepartureRunway).toBe('27R')
    expect(created.selectedSidIdent).toBe('BPK7F')
    expect(created.selectedApproachIdent).toBeNull()

    setSelectedProcedures(db, created.id, {
      departureRunway: '27L',
      sidIdent: 'DIFFERENT_SID',
      sidTransition: null,
      starIdent: 'SIER7B',
      starTransition: 'WLKES',
      approachIdent: 'ILS 07C',
      approachTransition: 'LIMES',
      arrivalIcao: 'EGKK'
    })

    const updated = getFlight(db, created.id)
    expect(updated?.selectedDepartureRunway).toBe('27L')
    expect(updated?.selectedSidIdent).toBe('DIFFERENT_SID')
    expect(updated?.selectedStarIdent).toBe('SIER7B')
    expect(updated?.selectedStarTransition).toBe('WLKES')
    expect(updated?.selectedApproachIdent).toBe('ILS 07C')
    expect(updated?.selectedApproachTransition).toBe('LIMES')
    expect(updated?.selectedArrivalIcao).toBe('EGKK')
  })

  it('lists newest first', () => {
    const first = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
    const second = createFlight(db, { aircraftId, depIcao: 'VHHH', arrIcao: 'EGLL' })
    expect(listFlights(db).map((f) => f.id)).toEqual([second.id, first.id])
  })

  it('gets a single flight by id', () => {
    const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
    expect(getFlight(db, created.id)).toEqual(created)
    expect(getFlight(db, 99999)).toBeUndefined()
  })

  it('inserts a historical flight already completed, with block time derived from its timestamps', () => {
    const created = createHistoricalFlight(db, {
      aircraftId,
      depIcao: 'EGLL',
      arrIcao: 'RKSI',
      flightNumber: 'KAL667',
      actualOutUtc: '2026-08-21T22:16:00.000Z',
      actualInUtc: '2026-08-22T10:50:00.000Z'
    })

    expect(created.status).toBe('completed')
    expect(created.flightNumber).toBe('KAL667')
    expect(created.blockMinutes).toBe(754) // 22:16 -> next day 10:50
    expect(created.airMinutes).toBeNull() // no off/on data in a summary logbook export
    expect(created.fuelBurnKg).toBeNull()
    // Imports are not in order, so they never move the aircraft.
    expect(getAircraftById(db, aircraftId)?.currentIcao).toBeNull()
  })

  describe('createFreeFlight (free-flight-tracking.md)', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-09-16T14:00:00Z'))
    })

    it('goes straight to active with actualOutUtc/fuelOutKg already set, skipping planned', () => {
      const created = createFreeFlight(db, {
        aircraftId,
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null,
        fuelOutKg: 3500
      })
      expect(created.status).toBe('active')
      expect(created.actualOutUtc).toBe('2026-09-16T14:00:00.000Z')
      expect(created.fuelOutKg).toBe(3500)
      expect(created.ofpJson).toBeNull()
    })

    it("takes the flight's uuid when a second computer chose it, and makes one otherwise", () => {
      const base = { aircraftId, depIcao: 'EGLL', arrIcao: 'ZZZZ', flightNumber: null, fuelOutKg: 3500 }
      const chosen = createFreeFlight(db, { ...base, uuid: 'chosen-by-the-mac' })
      expect(getFlightUuidById(db, chosen.id)).toBe('chosen-by-the-mac')
      const made = createFreeFlight(db, base)
      expect(getFlightUuidById(db, made.id)).toMatch(/^[0-9a-f-]{36}$/)
    })

    it('accepts a null-coalesced flight number and a ZZZZ placeholder arrival', () => {
      const created = createFreeFlight(db, {
        aircraftId,
        depIcao: 'ZZZZ',
        arrIcao: 'ZZZZ',
        flightNumber: null,
        fuelOutKg: 3500
      })
      expect(created.flightNumber).toBeNull()
      expect(created.depIcao).toBe('ZZZZ')
      expect(created.arrIcao).toBe('ZZZZ')
    })

    it('accepts a null aircraftId, keeping the sim-reported identity on the flight row instead — not mandatory to add to fleet', () => {
      const created = createFreeFlight(db, {
        aircraftId: null,
        simRegistration: 'G-TEST',
        simIcaoType: 'C172',
        simTitle: 'FenixA320 IAE SL',
        depIcao: 'VHHH',
        arrIcao: 'VHHH',
        flightNumber: null,
        fuelOutKg: 500
      })
      expect(created.aircraftId).toBeNull()
      expect(created.simRegistration).toBe('G-TEST')
      expect(created.simIcaoType).toBe('C172')
      expect(created.simTitle).toBe('FenixA320 IAE SL')
      expect(created.status).toBe('active')
    })
  })

  describe('setArrIcao (free-flight-tracking.md)', () => {
    it('overwrites arr_icao in place, leaving everything else untouched', () => {
      const created = createFreeFlight(db, {
        aircraftId,
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null,
        fuelOutKg: 3500
      })
      setArrIcao(db, created.id, 'EGCC')
      const updated = getFlight(db, created.id)
      expect(updated?.arrIcao).toBe('EGCC')
      expect(updated?.depIcao).toBe('EGLL')
      expect(updated?.status).toBe('active')
    })
  })

  describe('linkAircraftToFlight — Logbook "Add to fleet" (free-flight-tracking.md follow-up)', () => {
    it('links the aircraft, nulls the sim-reported identity, backfills currentIcao, and remembers the title', () => {
      const freeAircraftId = createAircraft(db, { registration: 'G-NEW', icaoType: 'C172' }).id
      const created = createFreeFlight(db, {
        aircraftId: null,
        simRegistration: 'G-TEST',
        simIcaoType: 'C172',
        simTitle: 'FenixA320 IAE SL',
        depIcao: 'VHHH',
        arrIcao: 'EGLL',
        flightNumber: null,
        fuelOutKg: 500
      })

      const linked = linkAircraftToFlight(db, created.id, freeAircraftId)

      expect(linked?.aircraftId).toBe(freeAircraftId)
      expect(linked?.simRegistration).toBeNull()
      expect(linked?.simIcaoType).toBeNull()
      expect(linked?.simTitle).toBeNull()
      expect(getAircraftById(db, freeAircraftId)?.currentIcao).toBe('EGLL')
      expect(getAircraftIdForTitle(db, 'FenixA320 IAE SL')).toBe(freeAircraftId)
    })

    it('does not backfill currentIcao from an unresolved ZZZZ arrival', () => {
      const freeAircraftId = createAircraft(db, { registration: 'G-NEW', icaoType: 'C172' }).id
      const created = createFreeFlight(db, {
        aircraftId: null,
        simRegistration: 'G-TEST',
        simIcaoType: 'C172',
        depIcao: 'ZZZZ',
        arrIcao: 'ZZZZ',
        flightNumber: null,
        fuelOutKg: 500
      })

      linkAircraftToFlight(db, created.id, freeAircraftId)

      expect(getAircraftById(db, freeAircraftId)?.currentIcao).toBeNull()
    })

    it('skips the title memory when the flight predates simTitle being recorded', () => {
      const freeAircraftId = createAircraft(db, { registration: 'G-NEW', icaoType: 'C172' }).id
      const created = createFreeFlight(db, {
        aircraftId: null,
        simRegistration: 'G-TEST',
        simIcaoType: 'C172',
        depIcao: 'EGLL',
        arrIcao: 'EGLL',
        flightNumber: null,
        fuelOutKg: 500
      })

      expect(() => linkAircraftToFlight(db, created.id, freeAircraftId)).not.toThrow()
      expect(getAircraftIdForTitle(db, '')).toBeUndefined()
    })

    it('returns undefined for a nonexistent flight', () => {
      const freeAircraftId = createAircraft(db, { registration: 'G-NEW', icaoType: 'C172' }).id
      expect(linkAircraftToFlight(db, 99999, freeAircraftId)).toBeUndefined()
    })
  })

  describe('tracking lifecycle', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-09-01T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('walks a flight from planned through completed with correct block/air time and fuel burn', () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })

      const started = startFlight(db, created.id, 10000)
      expect(started?.status).toBe('active')
      expect(started?.actualOutUtc).toBe('2026-09-01T12:00:00.000Z')
      expect(started?.fuelOutKg).toBe(10000)

      vi.setSystemTime(new Date('2026-09-01T12:10:00Z'))
      recordOff(db, created.id)

      vi.setSystemTime(new Date('2026-09-01T13:40:00Z'))
      recordOn(db, created.id)

      vi.setSystemTime(new Date('2026-09-01T13:50:00Z'))
      const completed = completeFlight(db, created.id, 4000)

      expect(completed?.status).toBe('completed')
      expect(completed?.actualOffUtc).toBe('2026-09-01T12:10:00.000Z')
      expect(completed?.actualOnUtc).toBe('2026-09-01T13:40:00.000Z')
      expect(completed?.actualInUtc).toBe('2026-09-01T13:50:00.000Z')
      expect(completed?.blockMinutes).toBe(110) // 12:00 -> 13:50
      expect(completed?.airMinutes).toBe(90) // 12:10 -> 13:40
      expect(completed?.fuelBurnKg).toBe(6000) // 10000 - 4000
    })

    it(
      'excludes real wall-clock time the sim was paused from block/air minutes — real case, ' +
        'pausing mid-cruise to test this exact thing otherwise added the paused duration',
      () => {
        vi.setSystemTime(new Date('2026-09-01T12:00:00Z'))
        const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
        startFlight(db, created.id, 10000)

        vi.setSystemTime(new Date('2026-09-01T12:10:00Z'))
        recordOff(db, created.id)

        vi.setSystemTime(new Date('2026-09-01T13:40:00Z'))
        recordOn(db, created.id)

        vi.setSystemTime(new Date('2026-09-01T13:50:00Z'))
        // A 20-minute pause entirely inside the off->on window, plus a 5-minute one before
        // liftoff (taxi) that should count against block time but not air time.
        const completed = completeFlight(db, created.id, 4000, [
          { startIso: '2026-09-01T12:03:00.000Z', endIso: '2026-09-01T12:08:00.000Z' },
          { startIso: '2026-09-01T13:00:00.000Z', endIso: '2026-09-01T13:20:00.000Z' }
        ])

        expect(completed?.blockMinutes).toBe(85) // 110 raw - 5 (taxi pause) - 20 (cruise pause)
        expect(completed?.airMinutes).toBe(70) // 90 raw - 20 (cruise pause; taxi pause is outside off->on)
      }
    )

    it('getInProgressFlight finds a planned flight too, not just an active one — for restoring Dispatch after a restart', () => {
      expect(getInProgressFlight(db)).toBeUndefined()

      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      // Still 'planned' — Fly was pressed, but tracking hasn't started (the sim hasn't
      // settled yet, or the user just hasn't clicked Start tracking).
      expect(getInProgressFlight(db)?.id).toBe(created.id)

      startFlight(db, created.id, 10000)
      expect(getInProgressFlight(db)?.id).toBe(created.id)

      completeFlight(db, created.id, 4000)
      expect(getInProgressFlight(db)).toBeUndefined()
    })

    it('isFlightInProgress is true for a planned or active flight and false once it is completed', () => {
      expect(isFlightInProgress(db)).toBe(false)
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      expect(isFlightInProgress(db)).toBe(true)
      startFlight(db, created.id, 10000)
      expect(isFlightInProgress(db)).toBe(true)
      completeFlight(db, created.id, 4000)
      expect(isFlightInProgress(db)).toBe(false)
    })

    it('getInProgressFlight ignores a soft-deleted flight even if its status is still planned/active', () => {
      // abandonFlight (deleteFlight) tombstones via deletedAt — it never touches status
      // itself, so a stale 'active' flight retired this way must be excluded on deletedAt,
      // not status alone. A real flight was found stuck reappearing in the resume-or-
      // discard prompt on every future launch because this filter was missing.
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      startFlight(db, created.id, 10000)
      expect(getInProgressFlight(db)?.id).toBe(created.id)

      abandonFlight(db, created.id)
      expect(getFlight(db, created.id)?.status).toBe('active') // status untouched by design
      expect(getInProgressFlight(db)).toBeUndefined()
    })

    it('finalizeFuelOut corrects the fuel_out_kg written by startFlight, and feeds into a later fuel-burn calculation', () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      startFlight(db, created.id, 10187) // provisional — a stale/pre-service reading
      finalizeFuelOut(db, created.id, 6504) // corrected once past ground fuel service

      expect(getFlight(db, created.id)?.fuelOutKg).toBe(6504)

      const completed = completeFlight(db, created.id, 3239)
      expect(completed?.fuelBurnKg).toBe(3265) // 6504 - 3239, not 10187 - 3239
    })

    it("updates the aircraft's currentIcao to the arrival airport on completion", () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      startFlight(db, created.id, 10000)
      completeFlight(db, created.id, 4000)

      expect(getAircraftByRegistration(db, 'G-ABCD')?.currentIcao).toBe('VHHH')
    })

    it('stamps the aircraft when completion moves it, so the new airport is counted as a change to send', () => {
      const before = getAircraftByRegistration(db, 'G-ABCD')!
      db.update(aircraftTable)
        .set({ updatedAt: '2026-01-01T00:00:00.000Z' })
        .where(eq(aircraftTable.id, before.id))
        .run()
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      startFlight(db, created.id, 10000)
      completeFlight(db, created.id, 4000)

      const row = db.select().from(aircraftTable).where(eq(aircraftTable.id, before.id)).get()
      expect(row?.updatedAt).not.toBe('2026-01-01T00:00:00.000Z')
    })

    it('leaves the flight unfinished when the aircraft cannot be moved: the two are written together', () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      startFlight(db, created.id, 10000)
      db.run(sql`CREATE TRIGGER fail_move BEFORE UPDATE ON aircraft BEGIN SELECT RAISE(ABORT, 'no'); END`)

      expect(() => completeFlight(db, created.id, 4000)).toThrow()

      expect(getFlight(db, created.id)?.status).toBe('active')
    })

    it('completes a free flight with no fleet aircraft without touching the aircraft table', () => {
      const created = createFreeFlight(db, {
        aircraftId: null,
        simRegistration: 'G-TEST',
        simIcaoType: 'C172',
        depIcao: 'VHHH',
        arrIcao: 'VHHH',
        flightNumber: null,
        fuelOutKg: 500
      })
      const completed = completeFlight(db, created.id, 400)
      expect(completed?.status).toBe('completed')
      // No aircraft row exists to have been touched — this just confirms completion
      // doesn't throw trying to update one that was never there.
      expect(getAircraftByRegistration(db, 'G-ABCD')?.currentIcao).toBeNull()
    })

    it('deletes a cancelled flight outright, including its track points, rather than saving it as abandoned', () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      startFlight(db, created.id, 10000)
      createTrackPoint(db, {
        flightId: created.id,
        tsUtc: '2026-09-01T11:00:00.000Z',
        latitude: 22.3,
        longitude: 113.9,
        altitudeM: 0,
        pressureAltitudeM: null,
        altitudeAglM: 0,
        indicatedAirspeedMs: 0,
        machSpeed: 0,
        groundSpeedMs: 0,
        verticalSpeedMs: 0,
        headingTrueDeg: 70,
        pitchDeg: 0,
        bankDeg: 0,
        phase: 'preflight',
        onGround: true,
        fuelKg: 10000,
        gForce: 1,
        windSpeedMs: 0,
        windDirectionDeg: 0,
        resumeSegment: 0,
        simRate: 1,
        excludedReason: null
      })

      abandonFlight(db, created.id)

      expect(listFlights(db)).toEqual([])
      expect(listTrackPoints(db, created.id)).toEqual([])
      const raw = db.select().from(flightTable).where(eq(flightTable.id, created.id)).get()
      expect(raw?.deletedAt).not.toBeNull()
    })

    it('abandonAllPlanned abandons every planned flight, leaving other statuses untouched', () => {
      const planned = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      const alsoPlanned = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EDDF' })
      const active = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'LFPG' })
      startFlight(db, active.id, 10000)

      abandonAllPlanned(db)

      expect(getFlight(db, planned.id)?.status).toBe('abandoned')
      expect(getFlight(db, alsoPlanned.id)?.status).toBe('abandoned')
      expect(getFlight(db, active.id)?.status).toBe('active')
    })

    it('deleteFlight tombstones the flight and its landing dependent, hard-deleting track points', () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      startFlight(db, created.id, 10000)
      createTrackPoint(db, {
        flightId: created.id,
        tsUtc: '2026-09-01T11:00:00.000Z',
        latitude: 22.3,
        longitude: 113.9,
        altitudeM: 0,
        pressureAltitudeM: null,
        altitudeAglM: 0,
        indicatedAirspeedMs: 0,
        machSpeed: 0,
        groundSpeedMs: 0,
        verticalSpeedMs: 0,
        headingTrueDeg: 70,
        pitchDeg: 0,
        bankDeg: 0,
        phase: 'preflight',
        onGround: true,
        fuelKg: 10000,
        gForce: 1,
        windSpeedMs: 0,
        windDirectionDeg: 0,
        resumeSegment: 0,
        simRate: 1,
        excludedReason: null
      })
      createLanding(db, newLandingFixture(created.id))
      completeFlight(db, created.id, 3700)

      expect(listTrackPoints(db, created.id)).toHaveLength(1)
      expect(getLandingByFlight(db, created.id)).toBeDefined()

      deleteFlight(db, created.id)

      // A tombstone, not a hard delete — getFlight (an internal FK-resolution lookup) still
      // finds the row, but every user-facing list filters it out, and the raw column
      // confirms it's actually marked deleted, not silently untouched.
      expect(getFlight(db, created.id)).toBeDefined()
      expect(listFlights(db)).toEqual([])
      expect(listCompletedFlights(db)).toEqual([])
      const raw = db.select().from(flightTable).where(eq(flightTable.id, created.id)).get()
      expect(raw?.deletedAt).not.toBeNull()
      expect(listTrackPoints(db, created.id)).toEqual([]) // never synced, still hard-deleted
      expect(getLandingByFlight(db, created.id)).toBeUndefined() // tombstoned, filtered out
    })

    describe('deleteFlight reverts the aircraft location', () => {
      const location = (): string | null | undefined =>
        db.select().from(aircraftTable).where(eq(aircraftTable.id, aircraftId)).get()?.currentIcao

      beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-09-01T12:00:00Z'))
      })
      afterEach(() => {
        vi.useRealTimers()
      })

      /** Creates, starts and completes a flight, which moves the aircraft to `arrIcao`. */
      function fly(depIcao: string, arrIcao: string): number {
        vi.advanceTimersByTime(60 * 60 * 1000)
        const f = createFlight(db, { aircraftId, depIcao, arrIcao })
        startFlight(db, f.id, 10000)
        completeFlight(db, f.id, 9000)
        return f.id
      }

      it('goes back to the previous flight arrival', () => {
        fly('VHHH', 'WSSS')
        const second = fly('WSSS', 'EGLL')
        expect(location()).toBe('EGLL')
        deleteFlight(db, second, true)
        expect(location()).toBe('WSSS')
      })

      it('goes back to the deleted flight departure when it was the only flight', () => {
        const only = fly('WSSS', 'EGLL')
        deleteFlight(db, only, true)
        expect(location()).toBe('WSSS')
      })

      it('does nothing unless the revert is asked for', () => {
        const f = fly('WSSS', 'EGLL')
        deleteFlight(db, f)
        expect(location()).toBe('EGLL')
      })

      it('reports the impact only for the most recent flight', () => {
        const first = fly('VHHH', 'WSSS')
        const second = fly('WSSS', 'EGLL')
        expect(getDeleteLocationImpact(db, first)).toBeUndefined()
        expect(getDeleteLocationImpact(db, second)).toEqual({ currentIcao: 'EGLL', revertIcao: 'WSSS' })
        expect(getDeleteLocationImpact(db, 9999)).toBeUndefined()
      })

      it('leaves a manually changed location alone', () => {
        const f = fly('WSSS', 'EGLL')
        db.update(aircraftTable).set({ currentIcao: 'KJFK' }).where(eq(aircraftTable.id, aircraftId)).run()
        deleteFlight(db, f, true)
        expect(location()).toBe('KJFK')
      })

      it('leaves the location alone when a later flight exists', () => {
        const first = fly('WSSS', 'EGLL')
        fly('EGLL', 'LFPG')
        deleteFlight(db, first, true)
        expect(location()).toBe('LFPG')
      })
    })

    it('deleteFlight on a flight with no dependents still tombstones it', () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      deleteFlight(db, created.id)
      expect(listFlights(db)).toEqual([])
      const raw = db.select().from(flightTable).where(eq(flightTable.id, created.id)).get()
      expect(raw?.deletedAt).not.toBeNull()
    })
  })

  describe('logbook queries', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-09-01T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    /** Drives a flight from planned through completed, advancing the fake clock by `blockMinutes`. */
    function flyAndComplete(
      forAircraftId: number,
      arrIcao: string,
      blockMinutes: number,
      fuelBurnKg: number
    ): void {
      const created = createFlight(db, { aircraftId: forAircraftId, depIcao: 'EGLL', arrIcao })
      startFlight(db, created.id, 10000)
      vi.setSystemTime(new Date(Date.now() + blockMinutes * 60_000))
      completeFlight(db, created.id, 10000 - fuelBurnKg)
    }

    it('lists every live flight newest first without the OFP text, hasOfp in its place', () => {
      const first = createFlight(db, {
        aircraftId,
        depIcao: 'EGLL',
        arrIcao: 'EGCC',
        ofpJson: '{"big":"ofp"}'
      })
      const second = createFlight(db, { aircraftId, depIcao: 'EGCC', arrIcao: 'EGPH' })
      const gone = createFlight(db, { aircraftId, depIcao: 'EGPH', arrIcao: 'EGLL' })
      deleteFlight(db, gone.id)

      const summaries = listFlightSummaries(db)
      expect(summaries.map((f) => f.id)).toEqual([second.id, first.id])
      expect(summaries.every((f) => !('ofpJson' in f))).toBe(true)
      expect(summaries.map((f) => f.hasOfp)).toEqual([false, true])
    })

    it('lists only completed flights, newest actualInUtc first', () => {
      createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' }) // stays planned
      flyAndComplete(aircraftId, 'EGCC', 30, 500)
      vi.setSystemTime(new Date('2026-09-01T14:00:00Z'))
      flyAndComplete(aircraftId, 'EGPH', 45, 700)

      const completed = listCompletedFlights(db)
      expect(completed).toHaveLength(2)
      expect(completed.map((f) => f.arrIcao)).toEqual(['EGPH', 'EGCC'])
      expect(completed.every((f) => f.status === 'completed')).toBe(true)
    })

    it('leaves the OFP text out of the list, with hasOfp in its place (2026-10-01: ~16 MB per Logbook open)', () => {
      const withOfp = createFlight(db, {
        aircraftId,
        depIcao: 'EGLL',
        arrIcao: 'EGCC',
        ofpJson: '{"big":"ofp"}'
      })
      startFlight(db, withOfp.id, 10000)
      completeFlight(db, withOfp.id, 9500)
      flyAndComplete(aircraftId, 'EGPH', 45, 700) // no OFP

      const completed = listCompletedFlights(db)
      expect(completed.every((f) => !('ofpJson' in f))).toBe(true)
      expect(completed.find((f) => f.id === withOfp.id)?.hasOfp).toBe(true)
      expect(completed.find((f) => f.arrIcao === 'EGPH')?.hasOfp).toBe(false)
      // The full flight, OFP included, is still there for the detail view.
      expect(getLiveFlight(db, withOfp.id)?.ofpJson).toBe('{"big":"ofp"}')
    })

    it('getLiveFlight never returns a deleted flight', () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC' })
      deleteFlight(db, created.id)
      expect(getFlight(db, created.id)).toBeDefined() // internal lookup still finds the tombstone
      expect(getLiveFlight(db, created.id)).toBeUndefined()
    })

    it('returns no fleet stats when nothing has completed', () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      startFlight(db, created.id, 10000) // active, not completed
      expect(getFleetStats(db)).toEqual([])
    })

    it('aggregates hours/cycles per aircraft from completed flights only', () => {
      const secondAircraftId = createAircraft(db, {
        registration: 'G-WXYZ',
        icaoType: 'B738'
      }).id

      flyAndComplete(aircraftId, 'EGCC', 60, 500) // 1h
      vi.setSystemTime(new Date('2026-09-01T14:00:00Z'))
      flyAndComplete(aircraftId, 'EGPH', 30, 300) // +0.5h, most recent for this tail
      vi.setSystemTime(new Date('2026-09-01T15:00:00Z'))
      flyAndComplete(secondAircraftId, 'EGKK', 90, 900) // 1.5h, one cycle

      const stats = getFleetStats(db)
      expect(stats).toHaveLength(2)

      const first = stats.find((s) => s.aircraftId === aircraftId)
      expect(first?.registration).toBe('G-ABCD')
      expect(first?.totalCycles).toBe(2)
      expect(first?.totalHours).toBeCloseTo(1.5)
      expect(first?.lastArrIcao).toBe('EGPH') // most recent completed flight for this tail

      const second = stats.find((s) => s.aircraftId === secondAircraftId)
      expect(second?.registration).toBe('G-WXYZ')
      expect(second?.totalCycles).toBe(1)
      expect(second?.totalHours).toBeCloseTo(1.5)
      expect(second?.lastArrIcao).toBe('EGKK')

      // Sorted by registration.
      expect(stats.map((s) => s.registration)).toEqual(['G-ABCD', 'G-WXYZ'])
    })

    it('omits an aircraft with no completed flights, even if it has a planned one', () => {
      createAircraft(db, { registration: 'G-IDLE', icaoType: 'A320' })
      flyAndComplete(aircraftId, 'EGCC', 30, 500)

      const stats = getFleetStats(db)
      expect(stats.map((s) => s.registration)).toEqual(['G-ABCD'])
    })

    it('omits a completed free flight with no fleet aircraft, rather than crashing on its null aircraftId', () => {
      const freeFlight = createFreeFlight(db, {
        aircraftId: null,
        simRegistration: 'G-TEST',
        simIcaoType: 'C172',
        depIcao: 'VHHH',
        arrIcao: 'VHHH',
        flightNumber: null,
        fuelOutKg: 500
      })
      completeFlight(db, freeFlight.id, 400)
      flyAndComplete(aircraftId, 'EGCC', 30, 500)

      const stats = getFleetStats(db)
      expect(stats.map((s) => s.registration)).toEqual(['G-ABCD'])
    })

    it("lists one aircraft's own completed flights, newest first, excluding other tails and planned flights", () => {
      const secondAircraftId = createAircraft(db, { registration: 'G-WXYZ', icaoType: 'B738' }).id
      createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' }) // stays planned, must be excluded

      flyAndComplete(aircraftId, 'EGCC', 30, 500)
      vi.setSystemTime(new Date('2026-09-01T14:00:00Z'))
      flyAndComplete(secondAircraftId, 'EGKK', 90, 900) // other tail, must be excluded
      vi.setSystemTime(new Date('2026-09-01T15:00:00Z'))
      flyAndComplete(aircraftId, 'EGPH', 45, 700)

      const flights = listFlightsByAircraft(db, aircraftId)
      expect(flights.map((f) => f.arrIcao)).toEqual(['EGPH', 'EGCC'])
      expect(flights.every((f) => f.aircraftId === aircraftId && f.status === 'completed')).toBe(true)
    })

    it('returns an empty list for an aircraft with no completed flights', () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      startFlight(db, created.id, 10000) // active, not completed
      expect(listFlightsByAircraft(db, aircraftId)).toEqual([])
    })

    it('returns zeroed logbook stats when nothing has completed', () => {
      const created = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' })
      startFlight(db, created.id, 10000) // active, not completed
      expect(getLogbookStats(db)).toEqual({ totalFlights: 0, totalBlockMinutes: 0, totalNm: 0 })
    })

    it('sums flight count, block minutes, and great-circle dep/arr distance across completed flights', () => {
      flyAndComplete(aircraftId, 'EGCC', 60, 500) // 1h, EGLL -> EGCC
      vi.setSystemTime(new Date('2026-09-01T14:00:00Z'))
      flyAndComplete(aircraftId, 'EGPH', 30, 300) // 0.5h, EGLL -> EGPH

      const stats = getLogbookStats(db)
      expect(stats.totalFlights).toBe(2)
      expect(stats.totalBlockMinutes).toBe(90)
      // Cross-checked against the same distance function rather than a hardcoded figure —
      // this validates the sum wiring, not airport-search.ts's own maths (covered by its
      // own tests).
      const expectedNm =
        (greatCircleDistanceNm('EGLL', 'EGCC') ?? 0) + (greatCircleDistanceNm('EGLL', 'EGPH') ?? 0)
      expect(stats.totalNm).toBeCloseTo(expectedNm)
      expect(stats.totalNm).toBeGreaterThan(0)
    })
  })

  describe('parked stand (stand-positions.md)', () => {
    function completed(dep: string, arr: string, inUtc: string): number {
      const f = createFlight(db, { aircraftId, depIcao: dep, arrIcao: arr })
      startFlight(db, f.id, 10000)
      completeFlight(db, f.id, 4000)
      db.update(flightTable).set({ actualInUtc: inUtc }).where(eq(flightTable.id, f.id)).run()
      return f.id
    }

    it("gives each aircraft its latest flight's stand, skipping deleted flights and flights with none", () => {
      const older = completed('YBBN', 'VHHH', '2026-10-02T08:00:00Z')
      setParkedStand(db, older, 'VHHH', 'N32')
      const newer = completed('VHHH', 'YBBN', '2026-10-03T08:00:00Z')
      setParkedStand(db, newer, 'YBBN', '79')
      completed('YBBN', 'YSSY', '2026-10-04T08:00:00Z') // no stand found for this one

      expect(listLastParkedByAircraft(db)).toEqual([{ aircraftId, icao: 'YBBN', stand: '79' }])

      deleteFlight(db, newer)
      expect(listLastParkedByAircraft(db)).toEqual([{ aircraftId, icao: 'VHHH', stand: 'N32' }])
    })

    it('bumps updatedAt so the stand syncs', () => {
      const id = completed('YBBN', 'VHHH', '2026-10-02T08:00:00Z')
      db.update(flightTable)
        .set({ updatedAt: '2000-01-01T00:00:00.000Z' })
        .where(eq(flightTable.id, id))
        .run()
      setParkedStand(db, id, 'VHHH', 'N32')
      const row = db.select().from(flightTable).where(eq(flightTable.id, id)).get()!
      expect(row).toMatchObject({ parkedStandIcao: 'VHHH', parkedStand: 'N32' })
      expect(row.updatedAt! > '2000-01-01').toBe(true)
    })
  })

  describe('getLiveFlightIdByUuid', () => {
    it('finds a live flight by its uuid, and nothing for an unknown uuid', () => {
      const flight = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC' })
      const uuid = getFlightUuidById(db, flight.id) as string
      expect(getLiveFlightIdByUuid(db, uuid)).toBe(flight.id)
      expect(getLiveFlightIdByUuid(db, 'no-such-uuid')).toBeUndefined()
    })

    it('finds nothing for a deleted flight, which a screen must not show as the sim PC’s flight', () => {
      const flight = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC' })
      const uuid = getFlightUuidById(db, flight.id) as string
      deleteFlight(db, flight.id)
      expect(getLiveFlightIdByUuid(db, uuid)).toBeUndefined()
    })
  })
})
