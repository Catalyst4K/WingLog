import { beforeEach, describe, expect, it } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { eq } from 'drizzle-orm'
import { createDb, type WingLogDb } from './client'
import { createAircraft } from './aircraft-repo'
import { createFlight, createFreeFlight } from './flight-repo'
import { flight, landing } from './schema'
import type { NewLanding } from './landing-repo'
import {
  adoptLandingScore,
  createLanding,
  getLandingByFlight,
  listAllLandings,
  listLandingsByAircraft,
  listLandingsByFlight,
  upsertLandingByUuid
} from './landing-repo'

function makeLanding(flightId: number, overrides: Partial<NewLanding> = {}): NewLanding {
  return {
    flightId,
    seq: 1,
    icao: 'EGCC',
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
    headwindMs: 4,
    crosswindMs: 1,
    crabDeg: 2,
    runwayIdent: '27L',
    distanceFromThresholdM: 120,
    centrelineOffsetM: 1.5,
    flapSetting: 3,
    touchdownSource: 'derived',
    runwaySource: null,
    ...overrides
  }
}

describe('landing repo', () => {
  let db: WingLogDb
  let aircraftId: number
  let flightId: number

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    aircraftId = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' }).id
    flightId = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC' }).id
  })

  it('returns undefined when a flight has no landing', () => {
    expect(getLandingByFlight(db, flightId)).toBeUndefined()
  })

  it('creates a landing and reads it back', () => {
    const created = createLanding(db, makeLanding(flightId))
    expect(created.id).toBeTypeOf('number')
    expect(getLandingByFlight(db, flightId)).toEqual(created)
  })

  it('excludes a soft-deleted landing from getLandingByFlight', () => {
    const created = createLanding(db, makeLanding(flightId))
    db.update(landing).set({ deletedAt: new Date().toISOString() }).where(eq(landing.id, created.id)).run()
    expect(getLandingByFlight(db, flightId)).toBeUndefined()
  })

  it('replaces the existing landing on a re-capture of the same seq rather than duplicating it', () => {
    const first = createLanding(db, makeLanding(flightId, { seq: 1, verticalSpeedMs: -1.0 }))
    const second = createLanding(db, makeLanding(flightId, { seq: 1, verticalSpeedMs: -3.5 }))

    expect(second.id).toBe(first.id)
    expect(getLandingByFlight(db, flightId)?.verticalSpeedMs).toBe(-3.5)
    const rows = db.select().from(landing).all()
    expect(rows).toHaveLength(1)
  })

  it('keeps a second touchdown as its own row when it has a different seq', () => {
    const first = createLanding(db, makeLanding(flightId, { seq: 1, verticalSpeedMs: -1.0 }))
    const second = createLanding(db, makeLanding(flightId, { seq: 2, verticalSpeedMs: -3.5, icao: 'EGLL' }))

    expect(second.id).not.toBe(first.id)
    const rows = db.select().from(landing).where(eq(landing.flightId, flightId)).all()
    expect(rows).toHaveLength(2)
  })

  describe('listLandingsByFlight', () => {
    it('returns every landing for a flight, in touchdown order', () => {
      createLanding(db, makeLanding(flightId, { seq: 2, touchdownTsUtc: '2026-09-06T12:05:00.000Z' }))
      createLanding(db, makeLanding(flightId, { seq: 1, touchdownTsUtc: '2026-09-06T12:00:00.000Z' }))

      const rows = listLandingsByFlight(db, flightId)
      expect(rows.map((r) => r.seq)).toEqual([1, 2])
    })

    it('returns an empty array for a flight with no landings', () => {
      expect(listLandingsByFlight(db, flightId)).toEqual([])
    })

    it('excludes a soft-deleted landing', () => {
      const created = createLanding(db, makeLanding(flightId, { seq: 1 }))
      db.update(landing).set({ deletedAt: new Date().toISOString() }).where(eq(landing.id, created.id)).run()
      expect(listLandingsByFlight(db, flightId)).toEqual([])
    })
  })

  it('getLandingByFlight returns the most recent touchdown, not the first', () => {
    createLanding(db, makeLanding(flightId, { seq: 1, verticalSpeedMs: -1.0 }))
    createLanding(db, makeLanding(flightId, { seq: 2, verticalSpeedMs: -3.5 }))
    expect(getLandingByFlight(db, flightId)?.seq).toBe(2)
    expect(getLandingByFlight(db, flightId)?.verticalSpeedMs).toBe(-3.5)
  })

  it('keeps the original uuid across a re-capture', () => {
    createLanding(db, makeLanding(flightId))
    const originalUuid = db.select().from(landing).where(eq(landing.flightId, flightId)).get()?.uuid
    createLanding(db, makeLanding(flightId, { verticalSpeedMs: -2 }))
    const afterUuid = db.select().from(landing).where(eq(landing.flightId, flightId)).get()?.uuid

    expect(originalUuid).not.toBeNull()
    expect(afterUuid).toBe(originalUuid)
  })

  describe('listLandingsByAircraft', () => {
    it('returns an empty array for an aircraft with no landings', () => {
      expect(listLandingsByAircraft(db, aircraftId)).toEqual([])
    })

    it('lists landings newest-first, joined with flight route info', () => {
      const olderFlight = createFlight(db, {
        aircraftId,
        depIcao: 'EGCC',
        arrIcao: 'EGLL',
        flightNumber: 'BA100'
      })
      createLanding(db, makeLanding(olderFlight.id, { touchdownTsUtc: '2026-09-01T00:00:00.000Z' }))
      createLanding(db, makeLanding(flightId, { touchdownTsUtc: '2026-09-06T12:00:00.000Z' }))

      const rows = listLandingsByAircraft(db, aircraftId)
      expect(rows).toHaveLength(2)
      expect(rows[0].touchdownTsUtc).toBe('2026-09-06T12:00:00.000Z')
      expect(rows[0].depIcao).toBe('EGLL')
      expect(rows[1].flightNumber).toBe('BA100')
    })

    it('excludes landings whose flight is soft-deleted', () => {
      createLanding(db, makeLanding(flightId))
      db.update(flight).set({ deletedAt: new Date().toISOString() }).where(eq(flight.id, flightId)).run()
      expect(listLandingsByAircraft(db, aircraftId)).toEqual([])
    })
  })

  describe('listAllLandings', () => {
    it('returns an empty array when nothing has landed yet', () => {
      expect(listAllLandings(db)).toEqual([])
    })

    it('spans every aircraft, newest touchdown first, with flight/aircraft context attached', () => {
      const otherAircraftId = createAircraft(db, { registration: 'G-WXYZ', icaoType: 'B738' }).id
      const otherFlight = createFlight(db, {
        aircraftId: otherAircraftId,
        depIcao: 'EGCC',
        arrIcao: 'EGLL',
        flightNumber: 'BA200'
      })
      createLanding(db, makeLanding(flightId, { touchdownTsUtc: '2026-09-01T00:00:00.000Z' }))
      createLanding(db, makeLanding(otherFlight.id, { touchdownTsUtc: '2026-09-06T12:00:00.000Z' }))

      const rows = listAllLandings(db)
      expect(rows).toHaveLength(2)
      expect(rows[0].touchdownTsUtc).toBe('2026-09-06T12:00:00.000Z')
      expect(rows[0].aircraftRegistration).toBe('G-WXYZ')
      expect(rows[0].flightNumber).toBe('BA200')
      expect(rows[1].aircraftRegistration).toBe('G-ABCD')
    })

    it("falls back to the flight's own sim-reported registration for a free flight tracked with no fleet aircraft", () => {
      const freeFlight = createFreeFlight(db, {
        aircraftId: null,
        simRegistration: 'G-TEST',
        simIcaoType: 'C172',
        depIcao: 'VHHH',
        arrIcao: 'VHHH',
        flightNumber: null,
        fuelOutKg: 500
      })
      createLanding(db, makeLanding(freeFlight.id, { touchdownTsUtc: '2026-09-10T00:00:00.000Z' }))

      const row = listAllLandings(db).find((r) => r.flightId === freeFlight.id)
      expect(row?.aircraftRegistration).toBe('G-TEST')
    })

    it('returns every landing for a flight with several, not just the last one', () => {
      createLanding(db, makeLanding(flightId, { seq: 1, touchdownTsUtc: '2026-09-06T12:00:00.000Z' }))
      createLanding(db, makeLanding(flightId, { seq: 2, touchdownTsUtc: '2026-09-06T12:05:00.000Z' }))
      expect(listAllLandings(db)).toHaveLength(2)
    })

    it('excludes landings whose flight is soft-deleted', () => {
      createLanding(db, makeLanding(flightId))
      db.update(flight).set({ deletedAt: new Date().toISOString() }).where(eq(flight.id, flightId)).run()
      expect(listAllLandings(db)).toEqual([])
    })

    it('excludes a soft-deleted landing itself', () => {
      const created = createLanding(db, makeLanding(flightId))
      db.update(landing).set({ deletedAt: new Date().toISOString() }).where(eq(landing.id, created.id)).run()
      expect(listAllLandings(db)).toEqual([])
    })
  })

  describe('upsertLandingByUuid', () => {
    it('inserts a new landing when no uuid match exists', () => {
      const applied = upsertLandingByUuid(db, {
        uuid: 'remote-uuid-1',
        flightId,
        touchdownTsUtc: '2026-09-06T12:00:00.000Z',
        verticalSpeedMs: -1,
        gForce: 1.1,
        pitchDeg: 1,
        bankDeg: 0,
        headingTrueDeg: 90,
        indicatedAirspeedMs: 65,
        groundSpeedMs: 63,
        windSpeedMs: 3,
        windDirectionDeg: 90,
        touchdownSource: 'derived',
        runwaySource: null,
        updatedAt: '2026-09-06T12:00:00.000Z'
      })
      expect(applied.applied).toBe(true)
      expect(getLandingByFlight(db, flightId)).toBeTruthy()
    })

    it('updates an existing landing by uuid when the incoming version is newer', () => {
      createLanding(db, makeLanding(flightId))
      const existing = db.select().from(landing).where(eq(landing.flightId, flightId)).get()!

      const applied = upsertLandingByUuid(db, {
        ...existing,
        uuid: existing.uuid as string,
        verticalSpeedMs: -9,
        updatedAt: '2099-01-01T00:00:00.000Z'
      })

      expect(applied.applied).toBe(true)
      expect(getLandingByFlight(db, flightId)?.verticalSpeedMs).toBe(-9)
    })

    it('refuses to apply an incoming row that is not newer than the local one', () => {
      createLanding(db, makeLanding(flightId))
      const existing = db.select().from(landing).where(eq(landing.flightId, flightId)).get()!

      const applied = upsertLandingByUuid(db, {
        ...existing,
        uuid: existing.uuid as string,
        verticalSpeedMs: -9,
        updatedAt: '2000-01-01T00:00:00.000Z'
      })

      expect(applied.applied).toBe(false)
      expect(getLandingByFlight(db, flightId)?.verticalSpeedMs).not.toBe(-9)
    })
  })

  // Another computer's copy of a landing held here under its own uuid is never applied; only its score is taken.
  describe('adoptLandingScore', () => {
    const HERE = '2026-12-01T00:00:00.000Z'
    const LATER = '2026-12-02T00:00:00.000Z'
    const EARLIER = '2026-11-30T00:00:00.000Z'
    const score = (value: number, v = 2): string => JSON.stringify({ v, score: value })

    beforeEach(() => {
      createLanding(db, makeLanding(flightId), score(50))
      db.update(landing).set({ updatedAt: HERE }).run()
    })

    const held = (): string | null => db.select().from(landing).get()!.scoreJson

    it('takes a newer copy’s score, and leaves the landing’s own time alone', () => {
      adoptLandingScore(db, flightId, 1, { updatedAt: LATER, scoreJson: score(60) })

      expect(held()).toBe(score(60))
      expect(db.select().from(landing).get()!.updatedAt).toBe(HERE)
    })

    it.each([
      ['an older copy’s', EARLIER, score(60)],
      ['an older version’s', LATER, score(60, 1)],
      ['text that is no score', LATER, '{"v":'],
      ['a value that is not text', LATER, 60]
    ])('keeps its own score over %s', (_what, updatedAt, scoreJson) => {
      adoptLandingScore(db, flightId, 1, { updatedAt, scoreJson })

      expect(held()).toBe(score(50))
    })

    it('takes even an older copy’s score when it has none', () => {
      db.update(landing).set({ scoreJson: null }).run()

      adoptLandingScore(db, flightId, 1, { updatedAt: EARLIER, scoreJson: score(60) })

      expect(held()).toBe(score(60))
    })
  })
})
