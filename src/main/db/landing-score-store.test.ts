import { beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { LANDING_SCORE_VERSION } from '@shared/landing-score'
import { createAircraft, updateAircraft } from './aircraft-repo'
import { createDb, type WingLogDb } from './client'
import { completeFlight, createFlight, createFreeFlight, deleteFlight } from './flight-repo'
import { dbFlightStore } from './flight-store'
import { parseKeptScore, serialiseKeptScore } from './kept-landing-score'
import { createLanding, type NewLanding } from './landing-repo'
import { landingRescorer, rescoreLandings } from './landing-score-store'
import { landing, navdataRunway } from './schema'

vi.mock('../logging/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

function makeLanding(flightId: number, overrides: Partial<NewLanding> = {}): NewLanding {
  return {
    flightId,
    seq: 1,
    icao: 'EGLL',
    touchdownTsUtc: '2026-09-12T12:00:00.000Z',
    verticalSpeedMs: -1.8,
    gForce: 1.3,
    pitchDeg: -4,
    bankDeg: 0,
    headingTrueDeg: 270,
    indicatedAirspeedMs: 70,
    groundSpeedMs: 68,
    windSpeedMs: 5,
    windDirectionDeg: 260,
    headwindMs: 4,
    crosswindMs: 1,
    crabDeg: 1,
    runwayIdent: '27L',
    distanceFromThresholdM: 420,
    centrelineOffsetM: 3,
    flapSetting: 3,
    touchdownSource: 'derived',
    runwaySource: 'database',
    ...overrides
  }
}

describe('keeping landing scores', () => {
  let db: WingLogDb
  let aircraftId: number
  let flightId: number

  beforeEach(() => {
    db = createDb(':memory:').db
    migrate(db, { migrationsFolder: 'drizzle' })
    aircraftId = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' }).id
    flightId = createFlight(db, { aircraftId, depIcao: 'EGCC', arrIcao: 'EGLL' }).id
  })

  const row = (seq = 1): typeof landing.$inferSelect =>
    db
      .select()
      .from(landing)
      .where(and(eq(landing.flightId, flightId), eq(landing.seq, seq)))
      .get()!
  const kept = (seq = 1): ReturnType<typeof parseKeptScore> => parseKeptScore(row(seq).scoreJson)

  /** The sim's runway at WSSS 20R, 60 m wide where the database has its own figures. */
  function cacheSimRunway(widthM = 45): void {
    db.insert(navdataRunway)
      .values({
        icao: 'WSSS',
        ident: '20R',
        headingTrueDeg: 203,
        lengthM: 3000,
        widthM,
        surface: 4,
        thresholdLat: 1.3757,
        thresholdLon: 103.9887,
        source: 'sim-facility',
        fetchedAt: '2026-10-12T10:19:46.706Z'
      })
      .run()
  }

  describe('rescoreLandings', () => {
    it('scores a landing that has none, with what it used, and stamps it to be synced', () => {
      createLanding(db, makeLanding(flightId))
      db.update(landing).set({ updatedAt: '2026-01-01T00:00:00.000Z' }).run()

      expect(rescoreLandings(db)).toBe(1)

      expect(kept()).toMatchObject({
        version: LANDING_SCORE_VERSION,
        wakeCategory: 'M',
        runway: { source: 'database', ident: '27L', aimingPointDistanceM: 400 }
      })
      expect(row().updatedAt).not.toBe('2026-01-01T00:00:00.000Z')
      expect(JSON.parse(row().fieldTimes!).scoreJson).toBe(row().updatedAt)
    })

    it('writes nothing when every score still matches', () => {
      createLanding(db, makeLanding(flightId))
      rescoreLandings(db)
      const before = row()

      expect(rescoreLandings(db)).toBe(0)
      expect(row()).toEqual(before)
    })

    it("scores again when the aircraft's type changes its wake category", () => {
      createLanding(db, makeLanding(flightId))
      rescoreLandings(db)
      const asMedium = kept()!.result.score

      updateAircraft(db, { id: aircraftId, icaoType: 'C172' })

      expect(rescoreLandings(db)).toBe(1)
      expect(kept()!.wakeCategory).toBe('L')
      expect(kept()!.result.score).not.toBe(asMedium)
    })

    it("scores a flight with no fleet aircraft by the sim's own type", () => {
      const free = createFreeFlight(db, {
        aircraftId: null,
        simRegistration: 'G-TEST',
        simIcaoType: 'C172',
        depIcao: 'EGLL',
        arrIcao: 'EGLL',
        flightNumber: null,
        fuelOutKg: 500
      })
      createLanding(db, makeLanding(free.id))

      rescoreLandings(db)

      const stored = db.select().from(landing).where(eq(landing.flightId, free.id)).get()!
      expect(parseKeptScore(stored.scoreJson)!.wakeCategory).toBe('L')
    })

    it('leaves a deleted landing alone, so a deletion made elsewhere is never undone', () => {
      createLanding(db, makeLanding(flightId))
      completeFlight(db, flightId, 4000)
      deleteFlight(db, flightId, false)
      const before = row()

      expect(rescoreLandings(db)).toBe(0)
      expect(row()).toEqual(before)
    })

    it('redoes an older version’s score and leaves a newer version’s', () => {
      createLanding(db, makeLanding(flightId))
      createLanding(db, makeLanding(flightId, { seq: 2 }))
      const at = (version: number, seq: number): void => {
        const json = serialiseKeptScore({
          version,
          result: { score: 1, severity: 'none', categories: [] },
          wakeCategory: null,
          runway: null
        })
        db.update(landing).set({ scoreJson: json }).where(eq(landing.seq, seq)).run()
      }
      at(LANDING_SCORE_VERSION - 1, 1)
      at(LANDING_SCORE_VERSION + 1, 2)

      expect(rescoreLandings(db)).toBe(1)
      expect(kept(1)!.version).toBe(LANDING_SCORE_VERSION)
      expect(kept(2)!.result.score).toBe(1)
    })

    it('replaces text it cannot read', () => {
      createLanding(db, makeLanding(flightId), '{"v":')

      expect(rescoreLandings(db)).toBe(1)
      expect(kept()).not.toBeNull()
    })

    it('scores against the airport database until the sim runway is cached, then against the sim’s', () => {
      createLanding(db, makeLanding(flightId, { icao: 'WSSS', runwayIdent: '20R', runwaySource: 'sim' }))
      rescoreLandings(db)
      expect(kept()!.runway!.source).toBe('database')

      cacheSimRunway()

      expect(rescoreLandings(db)).toBe(1)
      expect(kept()!.runway).toMatchObject({ source: 'sim', widthM: 45 })
    })

    it('never puts an airport database score over a sim runway one, when the sim’s runway is gone', () => {
      cacheSimRunway()
      createLanding(db, makeLanding(flightId, { icao: 'WSSS', runwayIdent: '20R', runwaySource: 'sim' }))
      rescoreLandings(db)
      const fromSim = row().scoreJson

      db.delete(navdataRunway).run()

      expect(rescoreLandings(db)).toBe(0)
      expect(row().scoreJson).toBe(fromSim)
    })
  })

  describe('landingRescorer', () => {
    it('works nothing out on a client', () => {
      createLanding(db, makeLanding(flightId))
      const onScored = vi.fn()

      landingRescorer(db, { isSimPc: false, onScored })()

      expect(row().scoreJson).toBeNull()
      expect(onScored).not.toHaveBeenCalled()
    })

    it('says so only when the sim PC wrote a score', () => {
      createLanding(db, makeLanding(flightId))
      const onScored = vi.fn()
      const rescore = landingRescorer(db, { isSimPc: true, onScored })

      rescore()
      rescore()

      expect(onScored).toHaveBeenCalledTimes(1)
    })

    it('does not fail its caller when the database cannot be read', () => {
      const broken = createDb(':memory:').db

      expect(() => landingRescorer(broken, { isSimPc: true, onScored: vi.fn() })()).not.toThrow()
    })
  })

  describe('at capture', () => {
    it('stores the score in the same write as the landing', () => {
      const onWrite = vi.fn(() => expect(row().scoreJson).not.toBeNull())

      dbFlightStore(db, onWrite).addLanding(makeLanding(flightId))

      expect(onWrite).toHaveBeenCalledTimes(1)
      expect(kept()!.runway!.ident).toBe('27L')
      expect(JSON.parse(row().fieldTimes!).scoreJson).toBe(row().updatedAt)
    })

    it('never keeps the replaced touchdown’s score on a re-captured landing', () => {
      const store = dbFlightStore(db)
      store.addLanding(makeLanding(flightId, { verticalSpeedMs: -0.7 }))
      const soft = kept()!.result.score

      store.addLanding(makeLanding(flightId, { verticalSpeedMs: -5 }))

      expect(kept()!.result.score).toBeLessThan(soft)
      expect(rescoreLandings(db)).toBe(0)
    })
  })
})
