import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { createDb, type WingLogDb } from '../db/client'
import { correctLandingsForDisplacedThresholds } from '../db/landing-displacement'
import { navdataRunway } from '../db/schema'
import {
  hasCachedAirport,
  hasCachedTaxiNetwork,
  listCachedRunways,
  listCachedTaxiSegments
} from '../db/navdata-repo'
import { navdataProcedureLeg } from '../db/schema'
import type { ParsedLeg } from '../sim/facility-fields'
import type { FetchedAirportNavdata, FetchedTaxiNetwork } from './sim-facilities-fetch'
import { SimFacilitiesProvider, unplacedFixes, type OpenSimConnect } from './sim-facilities-provider'

vi.mock('../db/landing-displacement', () => ({ correctLandingsForDisplacedThresholds: vi.fn() }))
vi.mock('./sim-facilities-fetch', () => ({
  fetchAirportNavdata: vi.fn(),
  fetchTaxiNetwork: vi.fn()
}))

const FETCHED: FetchedAirportNavdata = {
  icao: 'EGLL',
  runways: [
    {
      latitude: 51.4775,
      longitude: -0.4614,
      headingDeg: 270,
      lengthM: 3902,
      widthM: 50,
      surface: 2,
      primaryIdent: '27R',
      secondaryIdent: '09L'
    }
  ],
  departures: [],
  arrivals: [],
  approaches: []
}

describe('SimFacilitiesProvider', () => {
  let db: WingLogDb
  let close: ReturnType<typeof vi.fn>
  let openSimConnect: OpenSimConnect

  beforeEach(async () => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db

    close = vi.fn()
    openSimConnect = vi.fn(async () => ({ handle: { close } })) as unknown as OpenSimConnect

    const { fetchAirportNavdata, fetchTaxiNetwork } = await import('./sim-facilities-fetch')
    vi.mocked(fetchAirportNavdata).mockReset()
    vi.mocked(fetchTaxiNetwork).mockReset()
  })

  it('opens a connection, fetches, caches the result, and closes the connection', async () => {
    const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
    vi.mocked(fetchAirportNavdata).mockResolvedValue(FETCHED)

    const provider = new SimFacilitiesProvider(db, openSimConnect)
    await provider.refreshAirport('EGLL')

    expect(openSimConnect).toHaveBeenCalledTimes(1)
    expect(fetchAirportNavdata).toHaveBeenCalledWith({ close }, 'EGLL')
    expect(close).toHaveBeenCalledTimes(1)
    expect(hasCachedAirport(db, 'EGLL')).toBe(true)
    expect(listCachedRunways(db, 'EGLL')).toHaveLength(2)
  })

  describe('landings corrected for displaced thresholds', () => {
    /** An airport cached before the sim's displaced thresholds were read: its runway has none recorded. */
    function cacheRunwayWithoutThreshold(): void {
      db.insert(navdataRunway)
        .values({
          icao: 'EGLL',
          source: 'sim-facility',
          fetchedAt: '2026-10-01T00:00:00.000Z',
          ident: '27R',
          headingTrueDeg: 270,
          lengthM: 3902,
          widthM: 50,
          surface: 2,
          thresholdLat: 51.4775,
          thresholdLon: -0.4614,
          displacedThresholdM: null
        })
        .run()
    }

    it('tells sync when it changed landings, since they are synced rows', async () => {
      const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
      vi.mocked(fetchAirportNavdata).mockResolvedValue(FETCHED)
      vi.mocked(correctLandingsForDisplacedThresholds).mockReturnValue(2)
      cacheRunwayWithoutThreshold()
      const onWrite = vi.fn()
      const provider = new SimFacilitiesProvider(db, openSimConnect, undefined, undefined, onWrite)
      await provider.refreshAirport('EGLL')
      expect(correctLandingsForDisplacedThresholds).toHaveBeenCalledWith(db, 'EGLL', true)
      expect(onWrite).toHaveBeenCalledTimes(1)
    })

    it('says nothing to sync when no landing was changed', async () => {
      const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
      vi.mocked(fetchAirportNavdata).mockResolvedValue(FETCHED)
      vi.mocked(correctLandingsForDisplacedThresholds).mockReturnValue(0)
      cacheRunwayWithoutThreshold()
      const onWrite = vi.fn()
      const provider = new SimFacilitiesProvider(db, openSimConnect, undefined, undefined, onWrite)
      await provider.refreshAirport('EGLL')
      expect(correctLandingsForDisplacedThresholds).toHaveBeenCalled()
      expect(onWrite).not.toHaveBeenCalled()
    })
  })

  it('tells its listeners which airport was refreshed, once the new data is cached, and not when the fetch fails', async () => {
    const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
    const provider = new SimFacilitiesProvider(db, openSimConnect)
    const heard: [string, boolean][] = []
    const stop = provider.onAirportRefreshed((icao) => heard.push([icao, hasCachedAirport(db, icao)]))
    vi.mocked(fetchAirportNavdata).mockRejectedValueOnce(new Error('sim not running'))
    await expect(provider.refreshAirport('EGLL')).rejects.toThrow()
    expect(heard).toEqual([])
    vi.mocked(fetchAirportNavdata).mockResolvedValue(FETCHED)
    await provider.refreshAirport('EGLL')
    expect(heard).toEqual([['EGLL', true]])
    stop()
    await provider.refreshAirport('EGLL')
    expect(heard).toHaveLength(1)
  })

  it('still closes the connection when the fetch throws', async () => {
    const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
    vi.mocked(fetchAirportNavdata).mockRejectedValue(new Error('sim not running'))

    const provider = new SimFacilitiesProvider(db, openSimConnect)
    await expect(provider.refreshAirport('EGLL')).rejects.toThrow('sim not running')
    expect(close).toHaveBeenCalledTimes(1)
    expect(hasCachedAirport(db, 'EGLL')).toBe(false)
  })

  describe('an airport cached with FD legs that lack their navaid', () => {
    const fdLeg = (originIdent: string | null): ParsedLeg => ({
      type: 10,
      fixIdent: 'D051L',
      fixType: 'W',
      fixLatitude: 53.4824,
      fixLongitude: -2.0021,
      turnDirection: 0,
      courseDeg: 51,
      altitude1: 0,
      altitude2: 0,
      speedLimit: -1,
      routeDistanceM: 25928,
      originIdent,
      originLatitude: originIdent === null ? null : 53.357,
      originLongitude: originIdent === null ? null : -2.2623
    })
    const cachedWith = async (
      originIdent: string | null,
      cachedBeforeNavaidsWereRead = false
    ): Promise<SimFacilitiesProvider> => {
      const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
      vi.mocked(fetchAirportNavdata).mockResolvedValue({
        ...FETCHED,
        icao: 'EGCC',
        runways: [{ ...FETCHED.runways[0]!, primaryDisplacedM: 0, secondaryDisplacedM: 0 }],
        departures: [
          {
            name: 'DESI1S',
            runwayTransitions: [{ runwayIdent: '05L', legs: [fdLeg(originIdent)] }],
            enrouteTransitions: [],
            commonLegs: [],
            expected: { runwayTransitions: 1, enrouteTransitions: 0, approachLegs: 0 }
          }
        ]
      })
      const provider = new SimFacilitiesProvider(db, openSimConnect)
      await provider.refreshAirport('EGCC')
      if (cachedBeforeNavaidsWereRead) {
        db.update(navdataProcedureLeg)
          .set({ originIdent: null, originLatitude: null, originLongitude: null })
          .run()
      }
      vi.mocked(fetchAirportNavdata).mockClear()
      return provider
    }

    it('fetches it again in the background, whatever the cycle, the next time it is used', async () => {
      const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
      const provider = await cachedWith(null, true)
      provider.listSids('EGCC')
      await vi.waitFor(() => expect(fetchAirportNavdata).toHaveBeenCalledTimes(1))
    })

    it('leaves it alone when the sim named no navaid for them: it was read, and there is none', async () => {
      const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
      const provider = await cachedWith(null)
      provider.listSids('EGCC')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(fetchAirportNavdata).not.toHaveBeenCalled()
    })

    it('leaves it alone once its FD legs have theirs', async () => {
      const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
      const provider = await cachedWith('MCT')
      provider.listSids('EGCC')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(fetchAirportNavdata).not.toHaveBeenCalled()
    })
  })

  it('reports no cached airport before any refresh', () => {
    const provider = new SimFacilitiesProvider(db, openSimConnect)
    expect(provider.hasAirport('EGLL')).toBe(false)
    expect(provider.listRunways('EGLL')).toEqual([])
    expect(provider.listSids('EGLL')).toEqual([])
    expect(provider.listStars('EGLL')).toEqual([])
    expect(provider.listApproaches('EGLL')).toEqual([])
    expect(provider.getProcedureWaypoints('EGLL', 'sid', 'TEST1A')).toEqual([])
  })

  it('reads back cached data through the provider interface after a refresh', async () => {
    const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
    vi.mocked(fetchAirportNavdata).mockResolvedValue(FETCHED)

    const provider = new SimFacilitiesProvider(db, openSimConnect)
    await provider.refreshAirport('EGLL')

    expect(provider.hasAirport('EGLL')).toBe(true)
    expect(provider.listRunways('EGLL')).toHaveLength(2)
  })

  describe('a fetch that names a fix without a position (flight 259: EGCC fetched while the sim was loading)', () => {
    const leg = (fixIdent: string | null, fixLatitude: number, fixLongitude: number): ParsedLeg => ({
      type: 4,
      fixIdent,
      fixType: fixIdent === null ? null : 'W',
      fixLatitude,
      fixLongitude,
      turnDirection: 0,
      courseDeg: 51,
      altitude1: 914.4,
      altitude2: 0,
      speedLimit: -1,
      routeDistanceM: 0,
      originIdent: null,
      originLatitude: null,
      originLongitude: null
    })
    const ils05r = (cf05r: ParsedLeg): FetchedAirportNavdata['approaches'][number] => ({
      identifier: 'ILS 05R',
      runwayIdent: '05R',
      transitions: [],
      finalLegs: [
        cf05r,
        leg('FF05R', 53.24077505618334, -2.4983610212802887),
        leg('RW05R', 53.3412666991353, -2.291453182697296)
      ],
      expected: { transitions: 0, finalApproachLegs: 3, missedApproachLegs: 0 }
    })
    const placed = leg('CF05R', 53.21977235376835, -2.5413917005062103)
    const unplaced = leg('CF05R', 0, 0)

    it('names every such fix, in every part of SIDs, STARs and approaches, and nothing for a leg with no fix', () => {
      const epot3d = {
        name: 'EPOT3D',
        runwayTransitions: [{ runwayIdent: '35', legs: [leg('EPOTU', 0, 0)] }],
        enrouteTransitions: [],
        commonLegs: [],
        expected: { runwayTransitions: 1, enrouteTransitions: 0, approachLegs: 0 }
      }
      const tiln2m = {
        name: 'TILN2M',
        runwayTransitions: [],
        enrouteTransitions: [{ name: 'TILNI', legs: [leg('TILNI', 0, 0)] }],
        commonLegs: [leg(null, 0, 0), leg('ROSUN', 53.66891395300627, -2.349238693714142)],
        expected: { runwayTransitions: 0, enrouteTransitions: 1, approachLegs: 2 }
      }
      const withTransition = {
        ...ils05r(unplaced),
        transitions: [{ name: 'ROSUN', legs: [leg('ROSUN', 0, 0)] }]
      }
      expect(unplacedFixes({ ...FETCHED, approaches: [ils05r(placed)] })).toEqual([])
      expect(
        unplacedFixes({ ...FETCHED, departures: [epot3d], arrivals: [tiln2m], approaches: [withTransition] })
      ).toEqual(['EPOT3D EPOTU', 'TILN2M TILNI', 'ILS 05R CF05R', 'ILS 05R ROSUN'])
    })

    it('is refused: the airport keeps what it had cached, the listeners hear nothing, and the error names the fix', async () => {
      const { fetchAirportNavdata } = await import('./sim-facilities-fetch')
      const provider = new SimFacilitiesProvider(db, openSimConnect)
      vi.mocked(fetchAirportNavdata).mockResolvedValueOnce({ ...FETCHED, approaches: [ils05r(placed)] })
      await provider.refreshAirport('EGLL')
      const heard: string[] = []
      provider.onAirportRefreshed((icao) => heard.push(icao))

      vi.mocked(fetchAirportNavdata).mockResolvedValueOnce({ ...FETCHED, approaches: [ils05r(unplaced)] })
      await expect(provider.refreshAirport('EGLL')).rejects.toThrow(
        "the sim gave 1 fix(es) no position (ILS 05R CF05R), so its data isn't ready yet"
      )
      expect(heard).toEqual([])
      expect(close).toHaveBeenCalledTimes(2)
      expect(provider.getProcedureWaypoints('EGLL', 'approach', 'ILS 05R')[0]).toMatchObject({
        fixIdent: 'CF05R',
        fixLatitude: placed.fixLatitude,
        fixLongitude: placed.fixLongitude
      })
    })
  })

  describe('stands (stand-positions.md)', () => {
    const N32 = {
      name: 'N32',
      nameCode: 25,
      number: 32,
      suffix: 0,
      headingDeg: 161,
      lat: 22.3141453,
      lon: 113.9286249
    }
    const withStands = (stands: (typeof N32)[]): FetchedTaxiNetwork => ({
      icao: 'VHHH',
      segments: [],
      stands
    })

    it('fetches on first ask, with the taxi network, caches, closes the connection, and serves the cache after', async () => {
      const { fetchTaxiNetwork } = await import('./sim-facilities-fetch')
      vi.mocked(fetchTaxiNetwork).mockResolvedValue(withStands([N32]))
      const provider = new SimFacilitiesProvider(db, openSimConnect)

      expect(await provider.getStands('VHHH')).toEqual([
        { name: 'N32', number: 32, suffix: 0, headingDeg: 161, lat: 22.3141453, lon: 113.9286249 }
      ])
      expect(close).toHaveBeenCalledTimes(1)
      await provider.getStands('VHHH')
      expect(openSimConnect).toHaveBeenCalledTimes(1)
    })

    it('gives an empty list, never a rejection, when the sim is not running', async () => {
      const failingOpen = vi.fn(async () => {
        throw new Error('Open timeout')
      }) as unknown as OpenSimConnect
      expect(await new SimFacilitiesProvider(db, failingOpen).getStands('VHHH')).toEqual([])
    })

    it('does not ask again this session for an airport with no stands', async () => {
      const { fetchTaxiNetwork } = await import('./sim-facilities-fetch')
      vi.mocked(fetchTaxiNetwork).mockResolvedValue(withStands([]))
      const provider = new SimFacilitiesProvider(db, openSimConnect)
      await provider.getStands('EGKB')
      await provider.getStands('EGKB')
      expect(openSimConnect).toHaveBeenCalledTimes(1)
    })

    it('keeps the cached stands when a network refresh brings none, and replaces them when it brings some', async () => {
      const { fetchTaxiNetwork } = await import('./sim-facilities-fetch')
      const provider = new SimFacilitiesProvider(db, openSimConnect)
      vi.mocked(fetchTaxiNetwork).mockResolvedValue(withStands([N32]))
      await provider.refreshTaxiNetwork('VHHH')
      vi.mocked(fetchTaxiNetwork).mockResolvedValue(withStands([]))
      await provider.refreshTaxiNetwork('VHHH')
      expect(await provider.getStands('VHHH')).toHaveLength(1)

      vi.mocked(fetchTaxiNetwork).mockResolvedValue(withStands([{ ...N32, number: 33, name: 'N33' }]))
      await provider.refreshTaxiNetwork('VHHH')
      expect((await provider.getStands('VHHH')).map((s) => s.name)).toEqual(['N33'])
    })

    it('asks again for an airport that had no stands once a refresh brings some', async () => {
      const { fetchTaxiNetwork } = await import('./sim-facilities-fetch')
      const provider = new SimFacilitiesProvider(db, openSimConnect)
      vi.mocked(fetchTaxiNetwork).mockResolvedValue(withStands([]))
      expect(await provider.getStands('VHHH')).toEqual([])
      vi.mocked(fetchTaxiNetwork).mockResolvedValue(withStands([N32]))
      await provider.refreshTaxiNetwork('VHHH')
      expect(await provider.getStands('VHHH')).toHaveLength(1)
    })
  })

  describe('taxi network', () => {
    const FETCHED_TAXI: FetchedTaxiNetwork = {
      icao: 'EGKB',
      segments: [
        {
          startLat: 51.338,
          startLon: 0.038,
          endLat: 51.324,
          endLon: 0.027,
          name: null,
          startHoldShort: false,
          endHoldShort: false,
          pathType: 1,
          widthM: 23,
          weight: 0,
          runwayNumber: null,
          runwayDesignator: null
        }
      ],
      stands: []
    }
    // What the tracer is given: the position, name and hold-short flags, not the stored-only fields.
    const TRACED = FETCHED_TAXI.segments.map((s) => ({
      startLat: s.startLat,
      startLon: s.startLon,
      endLat: s.endLat,
      endLon: s.endLon,
      name: s.name,
      startHoldShort: s.startHoldShort,
      endHoldShort: s.endHoldShort
    }))

    it('opens a connection, fetches, caches the result, and closes the connection', async () => {
      const { fetchTaxiNetwork } = await import('./sim-facilities-fetch')
      vi.mocked(fetchTaxiNetwork).mockResolvedValue(FETCHED_TAXI)

      const provider = new SimFacilitiesProvider(db, openSimConnect)
      await provider.refreshTaxiNetwork('EGKB')

      expect(openSimConnect).toHaveBeenCalledTimes(1)
      expect(fetchTaxiNetwork).toHaveBeenCalledWith({ close }, 'EGKB')
      expect(close).toHaveBeenCalledTimes(1)
      expect(hasCachedTaxiNetwork(db, 'EGKB')).toBe(true)
      expect(listCachedTaxiSegments(db, 'EGKB')).toHaveLength(1)
    })

    it('still closes the connection when the fetch throws', async () => {
      const { fetchTaxiNetwork } = await import('./sim-facilities-fetch')
      vi.mocked(fetchTaxiNetwork).mockRejectedValue(new Error('sim not running'))

      const provider = new SimFacilitiesProvider(db, openSimConnect)
      await expect(provider.refreshTaxiNetwork('EGKB')).rejects.toThrow('sim not running')
      expect(close).toHaveBeenCalledTimes(1)
      expect(hasCachedTaxiNetwork(db, 'EGKB')).toBe(false)
    })

    it('keeps the cached network when a refresh comes back with no segments', async () => {
      const { fetchTaxiNetwork } = await import('./sim-facilities-fetch')
      const provider = new SimFacilitiesProvider(db, openSimConnect)
      vi.mocked(fetchTaxiNetwork).mockResolvedValue(FETCHED_TAXI)
      await provider.refreshTaxiNetwork('EGKB')

      vi.mocked(fetchTaxiNetwork).mockResolvedValue({ ...FETCHED_TAXI, segments: [] })
      await provider.refreshTaxiNetwork('EGKB')

      expect(provider.getTaxiNetwork('EGKB')).toEqual(TRACED)
    })

    it('stores nothing for an airport that has no taxi network and never had one', async () => {
      const { fetchTaxiNetwork } = await import('./sim-facilities-fetch')
      vi.mocked(fetchTaxiNetwork).mockResolvedValue({ ...FETCHED_TAXI, segments: [] })

      const provider = new SimFacilitiesProvider(db, openSimConnect)
      await provider.refreshTaxiNetwork('EGKB')

      expect(provider.hasTaxiNetwork('EGKB')).toBe(false)
    })

    it('reports no cached taxi network before any refresh', () => {
      const provider = new SimFacilitiesProvider(db, openSimConnect)
      expect(provider.hasTaxiNetwork('EGKB')).toBe(false)
      expect(provider.getTaxiNetwork('EGKB')).toEqual([])
    })

    it('reads back cached data through the provider interface after a refresh', async () => {
      const { fetchTaxiNetwork } = await import('./sim-facilities-fetch')
      vi.mocked(fetchTaxiNetwork).mockResolvedValue(FETCHED_TAXI)

      const provider = new SimFacilitiesProvider(db, openSimConnect)
      await provider.refreshTaxiNetwork('EGKB')

      expect(provider.hasTaxiNetwork('EGKB')).toBe(true)
      expect(provider.getTaxiNetwork('EGKB')).toEqual(TRACED)
    })
  })
})
