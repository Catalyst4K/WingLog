import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { formatFlightLength } from './track-times'
import { formatClock } from './format-day'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import type {
  Aircraft,
  AirportOption,
  Flight,
  Landing,
  LandingListRow,
  LandingScoreCategory,
  LandingScoreCategoryKey,
  LandingScoreResult,
  LandingScoreSummary,
  LandingWithDetails,
  TrackPoint,
  WingLogApi
} from '@shared/ipc'
import i18n from './i18n'
import { LandingCard } from './logbook/LandingCard'
import { LandingsTable } from './logbook/LandingsTable'
import { LogbookView } from './LogbookView'
import { EMPTY_HOME_STATS } from './home/test-home-data'
import { landingLabels } from './landing-labels'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

// FlightDetail renders a real FlightMap, which constructs a real maplibre-gl map needing a
// canvas/WebGL context jsdom doesn't provide — same reason FlightMap.test.tsx/App.test.tsx
// mock this module. Deliberately minimal: nothing here asserts against the map itself.
vi.mock('maplibre-gl', () => {
  class FakeHandler {
    enable = vi.fn()
    disable = vi.fn()
    disableRotation = vi.fn()
  }
  class FakeMap {
    container: HTMLElement
    dragPan = new FakeHandler()
    keyboard = new FakeHandler()
    scrollZoom = new FakeHandler()
    touchZoomRotate = new FakeHandler()
    doubleClickZoom = new FakeHandler()
    fitBounds = vi.fn()
    jumpTo = vi.fn()
    once = vi.fn()
    easeTo = vi.fn()
    zoomIn = vi.fn()
    zoomOut = vi.fn()
    remove = vi.fn()
    setLayoutProperty = vi.fn()
    constructor(options: { container: HTMLElement }) {
      this.container = options.container
    }
    on(event: string, cb: () => void): void {
      if (event === 'style.load') queueMicrotask(cb)
    }
    off(): void {}
    addSource(): void {}
    addLayer(): void {}
    getLayer(): undefined {
      return undefined
    }
    hasImage(): boolean {
      return false
    }
    addImage(): void {}
    getSource(): { setData: () => Promise<void> } {
      return { setData: vi.fn().mockResolvedValue(undefined) }
    }
    getCenter(): { toArray: () => [number, number] } {
      return { toArray: () => [0, 0] }
    }
    getZoom(): number {
      return 1
    }
  }
  class FakeMarker {
    private el: HTMLElement
    constructor(opts: { element: HTMLElement }) {
      this.el = opts.element
    }
    setLngLat(): void {}
    setRotation(): void {}
    getElement(): HTMLElement {
      return this.el
    }
    addTo(map: FakeMap): this {
      map.container.appendChild(this.el)
      return this
    }
    remove(): this {
      this.el.remove()
      return this
    }
  }
  return {
    Map: FakeMap,
    Marker: FakeMarker,
    LngLatBounds: class {
      extend(): this {
        return this
      }
    },
    GeoJSONSource: class {},
    setWorkerUrl: vi.fn()
  }
})

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ blob: () => Promise.resolve(new Blob()) }))
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = vi.fn(() => 'blob:mock')
    }
  )
  // recharts' ResponsiveContainer measures via ResizeObserver, which jsdom doesn't
  // implement — a no-op stub is enough for the chart cards themselves (title, mode toggle)
  // to render; the actual chart canvas staying unmeasured/empty doesn't affect anything
  // these tests assert on.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  )
})

afterEach(() => {
  vi.clearAllMocks()
})

function makeTrackPoint(overrides: Partial<TrackPoint> = {}): TrackPoint {
  return {
    id: 1,
    flightId: 1,
    tsUtc: '2026-02-01T10:00:00.000Z',
    latitude: 51.4775,
    longitude: -0.4614,
    altitudeM: 1000,
    pressureAltitudeM: null,
    altitudeAglM: 1000,
    indicatedAirspeedMs: 100,
    machSpeed: 0.3,
    groundSpeedMs: 100,
    verticalSpeedMs: 0,
    headingTrueDeg: 270,
    pitchDeg: 0,
    bankDeg: 0,
    phase: 'cruise',
    onGround: false,
    fuelKg: 5000,
    gForce: 1,
    windSpeedMs: 0,
    windDirectionDeg: 0,
    resumeSegment: 0,
    simRate: 1,
    excludedReason: null,
    ...overrides
  }
}

function makeAircraft(overrides: Partial<Aircraft> = {}): Aircraft {
  return {
    id: 1,
    registration: 'G-ONE',
    icaoType: 'A320',
    operator: 'Test Air',
    operatorIata: 'TA',
    operatorIcao: 'TST',
    simbriefAirframeId: null,
    simbriefType: null,
    simbriefAirframeDeveloper: null,
    simbriefAirframeEngines: null,
    simbriefAirframeRegistration: null,
    currentIcao: 'EGLL',
    createdAt: '2026-01-01T00:00:00.000Z',
    replacedByAircraftId: null,
    retiredAt: null,
    photoThumbnailUrl: null,
    photoUrl: null,
    customPhoto: null,
    planespottersPhotoUrl: null,
    planespottersPhotographer: null,
    planespottersPageUrl: null,
    airlineId: null,
    ...overrides
  }
}

function makeFlight(overrides: Partial<Flight> = {}): Flight {
  return {
    id: 1,
    aircraftId: 1,
    simRegistration: null,
    simIcaoType: null,
    simTitle: null,
    status: 'completed',
    flightNumber: 'TA100',
    depIcao: 'EGLL',
    arrIcao: 'EGKK',
    altnIcao: null,
    routeString: null,
    cruiseAltM: null,
    schedOutUtc: null,
    schedInUtc: null,
    actualOutUtc: '2026-02-01T10:00:00.000Z',
    actualOffUtc: null,
    actualOnUtc: null,
    actualInUtc: '2026-02-01T12:00:00.000Z',
    blockMinutes: 120,
    airMinutes: 100,
    fuelPlannedKg: null,
    fuelOutKg: null,
    fuelInKg: null,
    fuelBurnKg: 4000,
    pax: null,
    cargoKg: null,
    zfwKg: null,
    towKg: null,
    ldwKg: null,
    ofpId: null,
    ofpJson: null,
    simVersion: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    selectedDepartureRunway: null,
    selectedSidIdent: null,
    selectedSidTransition: null,
    selectedStarIdent: null,
    selectedStarTransition: null,
    selectedApproachIdent: null,
    selectedApproachTransition: null,
    selectedArrivalIcao: null,
    onlineNetwork: null,
    onlineCallsign: null,
    goAroundsJson: null,
    airlineId: null,
    ...overrides
  }
}

function makeLanding(overrides: Partial<Landing> = {}): Landing {
  return {
    id: 1,
    flightId: 1,
    seq: 1,
    icao: 'EGKK',
    touchdownTsUtc: '2026-02-01T12:00:00.000Z',
    verticalSpeedMs: -1.5,
    gForce: 1.2,
    pitchDeg: 3,
    bankDeg: 0,
    headingTrueDeg: 270,
    indicatedAirspeedMs: 70,
    groundSpeedMs: 70,
    windSpeedMs: 5,
    windDirectionDeg: 260,
    headwindMs: 4,
    crosswindMs: 2,
    crabDeg: 1,
    runwayIdent: '27L',
    distanceFromThresholdM: 300,
    centrelineOffsetM: 1,
    flapSetting: 3,
    touchdownSource: 'derived',
    runwaySource: null,
    ...overrides
  }
}

function makeLandingWithDetails(overrides: Partial<LandingWithDetails> = {}): LandingWithDetails {
  return {
    ...makeLanding(),
    runway: null,
    score: null,
    ...overrides
  }
}

function makeLandingListRow(overrides: Partial<LandingListRow> = {}): LandingListRow {
  return {
    ...makeLanding(),
    flightNumber: 'TA100',
    aircraftRegistration: 'G-ONE',
    depIcao: 'EGLL',
    arrIcao: 'EGKK',
    score: null,
    severity: null,
    ...overrides
  }
}

function makeCategories(
  overrides: Partial<Record<LandingScoreCategoryKey, number | null>> = {}
): LandingScoreCategory[] {
  const scores: Record<LandingScoreCategoryKey, number | null> = {
    verticalSpeed: 90,
    gForce: 95,
    pitch: 90,
    bank: 95,
    crab: 90,
    distanceFromAimingPoint: 85,
    centrelineOffset: 90,
    ...overrides
  }
  return (Object.keys(scores) as LandingScoreCategoryKey[]).map((key) => ({
    key,
    score: scores[key],
    ideal: scores[key] === null ? null : 0,
    tolerance: scores[key] === null ? null : 10,
    toleranceShort: null,
    toleranceLong: null,
    dangerousPenalty: 0
  }))
}

/** Behaves like the real IPC: tests hand the list mock full `Flight`s (makeFlight), and the
 *  page sees what main actually sends — list rows without the OFP text (LogbookFlight,
 *  `hasOfp` instead) — while the detail view fetches the full flight via logbookGetFlight. */
function buildWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  const api = buildRawWinglog(overrides)
  const fullFlights = api.logbookListCompletedFlights as unknown as () => Promise<Flight[]>
  // Every flight the list has ever returned, by id — a test whose list mock empties after
  // the first call (e.g. after a delete) can still open the flight it just listed.
  const listed = new Map<number, Flight>()
  api.logbookListCompletedFlights = vi.fn(async () => {
    const flights = await fullFlights()
    for (const f of flights) listed.set(f.id, f)
    return flights.map(({ ofpJson, ...row }) => ({ ...row, hasOfp: ofpJson != null }))
  })
  if (!overrides.logbookGetFlight) {
    api.logbookGetFlight = vi.fn(async (id: number) => listed.get(id) ?? null)
  }
  return api
}

function buildRawWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  return {
    logbookListCompletedFlights: vi.fn().mockResolvedValue([]),
    aircraftList: vi.fn().mockResolvedValue([]),
    logbookGetStats: vi.fn().mockResolvedValue({ totalFlights: 0, totalBlockMinutes: 0, totalNm: 0 }),
    logbookListFlightScores: vi.fn().mockResolvedValue([]),
    logbookGetRouteMap: vi.fn().mockResolvedValue({ routes: [], skippedRoutes: 0 }),
    airportPositions: vi.fn().mockResolvedValue([]),
    // FlightDetail (opened from the list)
    airportSearch: vi.fn().mockResolvedValue([]),
    trackPointList: vi.fn().mockResolvedValue([]),
    trackEstimateGet: vi.fn().mockResolvedValue([]),
    logbookListLandings: vi.fn().mockResolvedValue([]),
    logbookListAllLandings: vi.fn().mockResolvedValue([]),
    logbookGreatCircleRoute: vi.fn().mockResolvedValue(null),
    logbookOpenOfpPdf: vi.fn().mockResolvedValue(true),
    flightDelete: vi.fn().mockResolvedValue(undefined),
    flightDeleteLocationImpact: vi.fn().mockResolvedValue(null),
    trackPointCleanup: vi.fn().mockResolvedValue({ excludedCount: 0, resegmentedCount: 0 }),
    // GsxInvoicesCard, mounted unconditionally inside FlightDetail
    logbookListInvoices: vi.fn().mockResolvedValue([]),
    settingsGetGsx: vi.fn().mockResolvedValue({ enabled: false, folderPath: null, displayCurrency: 'USD' }),
    fxGetRate: vi.fn().mockResolvedValue(null),
    gsxRescanFlight: vi.fn().mockResolvedValue({ invoices: [], notailCandidates: [] }),
    gsxAttachNotailReceipt: vi.fn().mockResolvedValue([]),
    gsxOpenReceipt: vi.fn().mockResolvedValue(undefined),
    ...overrides
  } as WingLogApi
}

function setWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  const api = buildWinglog(overrides)
  window.winglog = api
  return api
}

describe('LogbookView list', () => {
  it.each([0, 1, 10, 11, 214])('previews and expands a stacked Logbook with %i flights', async (count) => {
    const matchMedia = window.matchMedia
    window.matchMedia = (query) =>
      Object.assign(new EventTarget(), {
        media: query,
        matches: query.includes('1079px'),
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn()
      })
    try {
      setWinglog({
        logbookListCompletedFlights: vi
          .fn()
          .mockResolvedValue(
            Array.from({ length: count }, (_, index) =>
              makeFlight({ id: index + 1, flightNumber: `TA${index + 100}` })
            )
          )
      })
      const { container } = render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      const visibleRows = (): NodeListOf<Element> => container.querySelectorAll('tbody tr')
      if (count > 0) await screen.findByText('TA100')
      else await screen.findByText(/No completed flights/)
      expect(visibleRows()).toHaveLength(Math.min(count, 7))

      const show = screen.queryByRole('button', { name: `Show all ${count}` })
      if (count <= 7) {
        expect(show).not.toBeInTheDocument()
        return
      }
      expect(show).toHaveAttribute('aria-expanded', 'false')
      const user = userEvent.setup()
      await user.click(show!)
      expect(visibleRows()).toHaveLength(count)
      await user.click(screen.getByRole('button', { name: 'Collapse' }))
      expect(visibleRows()).toHaveLength(7)
    } finally {
      cleanup()
      window.matchMedia = matchMedia
    }
  })

  it('lets a diversion landing focus its own airport, outside the flight route map', async () => {
    const airportPositions = vi.fn().mockResolvedValue([{ icao: 'EGCC', lon: -2.27, lat: 53.35 }])
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 1 })]),
      logbookListAllLandings: vi
        .fn()
        .mockResolvedValue([makeLandingListRow({ id: 1, flightId: 1, icao: 'EGCC', flightNumber: 'TA100' })]),
      airportPositions
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('tab', { name: 'Landings' }))
    const row = await screen.findByRole('row', { name: /TA100.*EGCC/ })
    await user.click(await within(row).findByRole('button', { name: 'Show on globe' }))
    expect(airportPositions).toHaveBeenCalledWith(['EGCC'])
    expect(row).toHaveAttribute('data-pinned', 'true')
    expect(screen.getByRole('heading', { name: 'Logbook' })).toBeInTheDocument()
  })

  it('filters the flight list and summaries by its original airline', async () => {
    const user = userEvent.setup()
    const airline = { id: 9, name: 'Kestrel Atlantic', iata: 'K3', createdAt: '2026-01-02T00:00:00.000Z' }
    const api = setWinglog({
      fleetAirlines: vi.fn().mockResolvedValue([airline]),
      logbookListCompletedFlights: vi
        .fn()
        .mockResolvedValue([
          makeFlight({ id: 1, airlineId: 9, flightNumber: 'K301' }),
          makeFlight({ id: 2, flightNumber: 'WL123' })
        ])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    expect(await screen.findByText('WL123')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /Kestrel Atlantic/ }))
    expect(screen.getByText(/Since Jan 2, 2026/)).toBeInTheDocument()
    expect(screen.getByText('K301')).toBeInTheDocument()
    expect(screen.queryByText('WL123')).not.toBeInTheDocument()
    expect(api.logbookGetStats).toHaveBeenCalledWith(9)
    await user.click(screen.getByRole('button', { name: /^Personal/ }))
    expect(screen.getByText('WL123')).toBeInTheDocument()
    expect(screen.queryByText('K301')).not.toBeInTheDocument()
  })
  it('sorts only the chosen airline’s landings on the Landings tab', async () => {
    const user = userEvent.setup()
    setWinglog({
      fleetAirlines: vi
        .fn()
        .mockResolvedValue([
          { id: 9, name: 'Kestrel Atlantic', iata: 'K3', createdAt: '2026-01-02T00:00:00.000Z' }
        ]),
      logbookListCompletedFlights: vi
        .fn()
        .mockResolvedValue([
          makeFlight({ id: 1, airlineId: 9 }),
          makeFlight({ id: 2 }),
          makeFlight({ id: 3, airlineId: 9 })
        ]),
      logbookListAllLandings: vi.fn().mockResolvedValue([
        makeLandingListRow({
          id: 1,
          flightId: 1,
          flightNumber: 'K301',
          touchdownTsUtc: '2026-03-01T10:00:00.000Z'
        }),
        makeLandingListRow({
          id: 2,
          flightId: 2,
          flightNumber: 'WL123',
          touchdownTsUtc: '2026-03-02T10:00:00.000Z'
        }),
        makeLandingListRow({
          id: 3,
          flightId: 3,
          flightNumber: 'K302',
          touchdownTsUtc: '2026-03-03T10:00:00.000Z'
        })
      ])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByRole('button', { name: /Kestrel Atlantic/ }))
    await user.click(screen.getByRole('tab', { name: 'Landings' }))
    expect(await screen.findByText('K301')).toBeInTheDocument()
    expect(screen.queryByText('WL123')).not.toBeInTheDocument()
    const numbers = (): string[] => screen.getAllByText(/^K30\d$/).map((cell) => cell.textContent)
    const before = numbers()
    expect(before).toHaveLength(2)
    await user.click(screen.getByRole('columnheader', { name: /Date/ }))
    expect(numbers()).toEqual([...before].reverse())
    expect(screen.queryByText('WL123')).not.toBeInTheDocument()
  })

  it('shows a Score column instead of Air, with the value from logbookListFlightScores', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 1 })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookListFlightScores: vi
        .fn()
        .mockResolvedValue([{ flightId: 1, score: 87, landingCount: 1 } satisfies LandingScoreSummary])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)

    expect(await screen.findByText('87')).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Air' })).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Landing Score' })).toBeInTheDocument()
  })

  it('shows a dash for a completed flight with no landing row', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 1 })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookListFlightScores: vi.fn().mockResolvedValue([])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)

    await screen.findByText('EGLL', { exact: false })
    const row = screen.getByText('TA100').closest('tr')!
    expect(within(row).getByText('—')).toBeInTheDocument()
  })

  it('sorts by score, treating a missing score the same as zero', async () => {
    setWinglog({
      logbookListCompletedFlights: vi
        .fn()
        .mockResolvedValue([
          makeFlight({ id: 1, flightNumber: 'HIGH', actualOutUtc: '2026-02-01T10:00:00.000Z' }),
          makeFlight({ id: 2, flightNumber: 'LOW', actualOutUtc: '2026-02-02T10:00:00.000Z' }),
          makeFlight({ id: 3, flightNumber: 'NONE', actualOutUtc: '2026-02-03T10:00:00.000Z' })
        ]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookListFlightScores: vi.fn().mockResolvedValue([
        { flightId: 1, score: 95, landingCount: 1 },
        { flightId: 2, score: 10, landingCount: 1 }
      ] satisfies LandingScoreSummary[])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await screen.findByText('HIGH')

    await user.click(screen.getByRole('columnheader', { name: 'Landing Score' }))
    const rowsAsc = screen.getAllByRole('row').slice(1) // drop the header row
    // Ascending by score, missing (NONE) treated as 0: NONE(0), LOW(10), HIGH(95).
    expect(within(rowsAsc[0]).getByText('NONE')).toBeInTheDocument()
    expect(within(rowsAsc[1]).getByText('LOW')).toBeInTheDocument()
    expect(within(rowsAsc[2]).getByText('HIGH')).toBeInTheDocument()

    await user.click(screen.getByRole('columnheader', { name: 'Landing Score' }))
    const rowsDesc = screen.getAllByRole('row').slice(1)
    expect(within(rowsDesc[0]).getByText('HIGH')).toBeInTheDocument()
  })

  it('shows a ×N badge next to the score for a flight with more than one landing, and none for exactly one', async () => {
    setWinglog({
      logbookListCompletedFlights: vi
        .fn()
        .mockResolvedValue([
          makeFlight({ id: 1, flightNumber: 'CIRCUITS' }),
          makeFlight({ id: 2, flightNumber: 'SINGLE' })
        ]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookListFlightScores: vi.fn().mockResolvedValue([
        { flightId: 1, score: 80, landingCount: 3 },
        { flightId: 2, score: 90, landingCount: 1 }
      ] satisfies LandingScoreSummary[])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)

    const circuitsRow = (await screen.findByText('CIRCUITS')).closest('tr')!
    expect(within(circuitsRow).getByText('×3')).toBeInTheDocument()
    const singleRow = screen.getByText('SINGLE').closest('tr')!
    expect(within(singleRow).queryByText(/×/)).not.toBeInTheDocument()
  })

  it('shows a Free flight badge for a flight tracked with no OFP and a real liftoff, not for a dispatched one', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([
        makeFlight({
          id: 1,
          flightNumber: 'FREE1',
          ofpJson: null,
          actualOffUtc: '2026-02-01T10:05:00.000Z'
        }),
        makeFlight({ id: 2, flightNumber: 'DISPATCHED', ofpJson: '{}' })
      ]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookListFlightScores: vi.fn().mockResolvedValue([])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)

    const freeRow = (await screen.findByText('FREE1')).closest('tr')!
    expect(within(freeRow).getByText('Free flight')).toBeInTheDocument()
    const dispatchedRow = screen.getByText('DISPATCHED').closest('tr')!
    expect(within(dispatchedRow).queryByText('Free flight')).not.toBeInTheDocument()
  })

  describe('flights flown online', () => {
    function setupOnline(): void {
      setWinglog({
        logbookListCompletedFlights: vi
          .fn()
          .mockResolvedValue([
            makeFlight({ id: 1, flightNumber: 'OFFLINE1' }),
            makeFlight({ id: 2, flightNumber: 'VAT1', onlineNetwork: 'vatsim', onlineCallsign: 'BAW123' }),
            makeFlight({ id: 3, flightNumber: 'IVAO1', onlineNetwork: 'ivao', onlineCallsign: 'BAW456' })
          ]),
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        logbookListFlightScores: vi.fn().mockResolvedValue([])
      })
    }

    it('badges a flight with its network, naming the callsign on hover, and badges none of the offline ones', async () => {
      setupOnline()
      render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      const vatsimRow = (await screen.findByText('VAT1')).closest('tr')!
      const badge = within(vatsimRow).getByText('VATSIM')
      expect(badge).toHaveAttribute('title', 'BAW123')
      expect(within(screen.getByText('IVAO1').closest('tr')!).getByText('IVAO')).toBeInTheDocument()
      const offlineRow = screen.getByText('OFFLINE1').closest('tr')!
      expect(within(offlineRow).queryByText('VATSIM')).not.toBeInTheDocument()
      expect(within(offlineRow).queryByText('IVAO')).not.toBeInTheDocument()
    })

    it('filters by All, Online, VATSIM and IVAO', async () => {
      setupOnline()
      const user = userEvent.setup()
      render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      await screen.findByText('OFFLINE1')
      const group = screen.getByRole('group', { name: 'Show' })

      await user.click(within(group).getByRole('button', { name: 'Online' }))
      expect(screen.queryByText('OFFLINE1')).not.toBeInTheDocument()
      expect(screen.getByText('VAT1')).toBeInTheDocument()
      expect(screen.getByText('IVAO1')).toBeInTheDocument()

      await user.click(within(group).getByRole('button', { name: 'IVAO' }))
      expect(screen.queryByText('VAT1')).not.toBeInTheDocument()
      expect(screen.getByText('IVAO1')).toBeInTheDocument()

      await user.click(within(group).getByRole('button', { name: 'VATSIM' }))
      expect(screen.getByText('VAT1')).toBeInTheDocument()
      expect(screen.queryByText('IVAO1')).not.toBeInTheDocument()

      await user.click(within(group).getByRole('button', { name: 'All' }))
      expect(screen.getByText('OFFLINE1')).toBeInTheDocument()
    })

    it('shows the network and callsign on the detail of a flight, and no Online line for an offline flight', async () => {
      setupOnline()
      const user = userEvent.setup()
      render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      await user.click((await screen.findByText('VAT1')).closest('tr')!)
      expect(await screen.findByText('VATSIM · BAW123')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /Back/ }))
      await user.click((await screen.findByText('OFFLINE1')).closest('tr')!)
      await screen.findByText('Block time')
      // An offline flight says so in the same cell: Online, No.
      expect(screen.getByText('Online').nextElementSibling).toHaveTextContent('No')
    })

    it('shows a flight summary strip with the planned fuel quietly under the burn', async () => {
      setWinglog({
        logbookListCompletedFlights: vi
          .fn()
          .mockResolvedValue([
            makeFlight({ id: 1, flightNumber: 'PLAN1', fuelBurnKg: 4000, fuelPlannedKg: 4200 })
          ])
      })
      const user = userEvent.setup()
      render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      await user.click((await screen.findByText('PLAN1')).closest('tr')!)
      const burn = (await screen.findByText('Fuel burn')).nextElementSibling as HTMLElement
      expect(burn).toHaveTextContent('4,000 kg')
      expect(burn.nextElementSibling).toHaveTextContent('planned 4,200 kg')
      // The planned figure is quiet text: the plan's colour is for what is drawn, never for text.
      expect(burn.nextElementSibling).toHaveClass('text-muted-foreground')
      expect(burn.nextElementSibling).not.toHaveClass('text-plan')
    })

    it('shows no filter while no flight was flown online', async () => {
      setWinglog({
        logbookListCompletedFlights: vi
          .fn()
          .mockResolvedValue([makeFlight({ id: 1, flightNumber: 'OFFLINE1' })]),
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        logbookListFlightScores: vi.fn().mockResolvedValue([])
      })
      render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      await screen.findByText('OFFLINE1')
      expect(screen.queryByRole('group', { name: 'Show' })).not.toBeInTheDocument()
    })
  })

  it("shows the flight's own sim-reported registration for a free flight tracked with no fleet aircraft — not mandatory to add one", async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([
        makeFlight({
          id: 1,
          flightNumber: 'FREE1',
          aircraftId: null,
          simRegistration: 'G-TEST',
          simIcaoType: 'C172',
          ofpJson: null,
          actualOffUtc: '2026-02-01T10:05:00.000Z'
        })
      ]),
      aircraftList: vi.fn().mockResolvedValue([]),
      logbookListFlightScores: vi.fn().mockResolvedValue([])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)

    const row = (await screen.findByText('FREE1')).closest('tr')!
    expect(within(row).getByText('G-TEST')).toBeInTheDocument()

    await userEvent.click(row)
    expect(await screen.findByText(/G-TEST · C172/)).toBeInTheDocument()
  })

  it('does not badge a CSV-imported flight (no OFP, but also never actually flown live) as a free flight', async () => {
    setWinglog({
      logbookListCompletedFlights: vi
        .fn()
        .mockResolvedValue([
          makeFlight({ id: 1, flightNumber: 'IMPORTED', ofpJson: null, actualOffUtc: null })
        ]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookListFlightScores: vi.fn().mockResolvedValue([])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)

    const row = (await screen.findByText('IMPORTED')).closest('tr')!
    expect(within(row).queryByText('Free flight')).not.toBeInTheDocument()
  })

  it('renders a ZZZZ dep/arr as Unknown, never the raw placeholder code', async () => {
    setWinglog({
      logbookListCompletedFlights: vi
        .fn()
        .mockResolvedValue([makeFlight({ id: 1, flightNumber: 'UNKN', depIcao: 'VHHH', arrIcao: 'ZZZZ' })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookListFlightScores: vi.fn().mockResolvedValue([])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)

    expect(await screen.findByText('VHHH → Unknown')).toBeInTheDocument()
    expect(screen.queryByText(/ZZZZ/)).not.toBeInTheDocument()
  })

  it('lists the flights flat: the figures in the mono face, the date quiet, compact rows, quiet column headings', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 1, flightNumber: 'FLAT1' })])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    const row = (await screen.findByText('FLAT1')).closest('tr') as HTMLElement
    const cells = within(row).getAllByRole('cell')
    // The date is quiet in the body face (board 12); the block and fuel figures are in the mono face.
    expect(cells[0]).not.toHaveClass('font-mono')
    expect(cells[0]).toHaveClass('text-muted-foreground')
    expect(cells[4]).toHaveClass('font-mono')
    expect(cells[5]).toHaveClass('font-mono')
    expect(row.closest('table')?.parentElement?.parentElement?.className).toContain('[&_tbody_tr]:h-11')
  })

  it('says "block" after the block time on a narrow row, and leaves the wide table its bare figure (r7-narrow-logbook)', async () => {
    setWinglog({
      logbookListCompletedFlights: vi
        .fn()
        .mockResolvedValue([makeFlight({ id: 1, flightNumber: 'NARROW1', blockMinutes: 97 })])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    const row = (await screen.findByText('NARROW1')).closest('tr') as HTMLElement
    const blockCell = within(row).getAllByRole('cell')[4]
    expect(blockCell.querySelector('[data-layout="narrow"]')?.textContent).toBe(
      `${formatFlightLength(97)}\u00a0block`
    )
    expect(blockCell.querySelector('[data-layout="wide"]')?.textContent).toBe(formatFlightLength(97))
  })

  it('marks a landing in the list by its tinted score alone: no light beside it, even for a firm or hard touchdown', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 2, flightNumber: 'FIRM1' })]),
      logbookListAllLandings: vi
        .fn()
        .mockResolvedValue([makeLandingListRow({ id: 2, flightId: 2, severity: 'hard' })])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    const row = (await screen.findByText('FIRM1')).closest('tr')!
    expect(row.querySelector('[data-slot="status-light"]')).toBeNull()
  })

  it('offers a Flights | Landings tab switcher, and the Landings tab shows logbookListAllLandings data', async () => {
    const user = userEvent.setup()
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 1 })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookListFlightScores: vi.fn().mockResolvedValue([]),
      logbookListAllLandings: vi
        .fn()
        .mockResolvedValue([makeLandingListRow({ id: 1, flightId: 1, flightNumber: 'TA100' })])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await screen.findByText('TA100')

    await user.click(screen.getByRole('tab', { name: 'Landings' }))
    // "Touchdown rate" is a column unique to the Landings sub-tab's own table (the flights
    // table has no such column) — its appearance proves logbookListAllLandings' data made
    // it onto the page, not just that "TA100" happens to also be the flight number.
    expect(await screen.findByRole('columnheader', { name: /Touchdown rate/ })).toBeInTheDocument()
  })

  it('puts the totals in the count card at the top right, the tabs above the table, and keeps arrow-key navigation', async () => {
    const user = userEvent.setup()
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 1 })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookGetStats: vi
        .fn()
        .mockResolvedValue({ totalFlights: 1, totalBlockMinutes: 125, totalNm: 1234.4 }),
      logbookListAllLandings: vi.fn().mockResolvedValue([makeLandingListRow({ id: 1, flightId: 1 })])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await screen.findByText('TA100')

    // The figures stack in the count card, each with its word (board 12).
    const card = await screen.findByTestId('list-count-card')
    expect(card).toHaveTextContent('1 flight')
    expect(card).toHaveTextContent('2 block hours')
    expect(card).toHaveTextContent('1,234 nm')
    const flightsTab = screen.getByRole('tab', { name: 'Flights' })
    const table = screen.getByRole('table')
    expect(flightsTab.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // Radix's roving focus survives the restyle: arrow right moves to and activates Landings.
    flightsTab.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Landings' })).toHaveAttribute('data-state', 'active')
    expect(await screen.findByRole('columnheader', { name: /Touchdown rate/ })).toBeInTheDocument()
    expect(screen.getByTestId('list-count-card')).toBeInTheDocument()
  })

  it('fetches landings up front so switching to the Landings tab is instant — no skeleton, no second fetch', async () => {
    const user = userEvent.setup()
    const logbookListAllLandings = vi
      .fn()
      .mockResolvedValue([makeLandingListRow({ id: 1, flightId: 1, flightNumber: 'TA100' })])
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 1 })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookListFlightScores: vi.fn().mockResolvedValue([]),
      logbookListAllLandings
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await screen.findByText('TA100')
    expect(logbookListAllLandings).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('tab', { name: 'Landings' }))

    // Synchronous getBy*, not findBy*: the Landings rows and headers are there on the very
    // first render after the click, with no loading state in between.
    expect(screen.getByRole('columnheader', { name: /Touchdown rate/ })).toBeInTheDocument()
    expect(document.querySelector('[data-slot="skeleton"]')).toBeNull()
    expect(logbookListAllLandings).toHaveBeenCalledTimes(1)
  })

  it("opens a flight's detail when a row is clicked from the Landings sub-tab", async () => {
    const user = userEvent.setup()
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 1 })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookListFlightScores: vi.fn().mockResolvedValue([]),
      logbookListAllLandings: vi
        .fn()
        .mockResolvedValue([makeLandingListRow({ id: 1, flightId: 1, flightNumber: 'TA100' })])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await screen.findByText('TA100')

    await user.click(screen.getByRole('tab', { name: 'Landings' }))
    const row = (await screen.findByRole('columnheader', { name: /Touchdown rate/ })).closest('table')!
    await user.click(within(row).getByText('TA100'))

    expect(await screen.findByRole('heading', { name: 'TA100' })).toBeInTheDocument()
  })
})

describe('LandingCard', () => {
  it('renders the fetched score and severity', async () => {
    setWinglog({
      logbookListLandings: vi.fn().mockResolvedValue([
        makeLandingWithDetails({
          score: {
            score: 78,
            severity: 'firm',
            categories: makeCategories()
          } satisfies LandingScoreResult
        })
      ])
    })
    render(<LandingCard flightId={1} landingDistanceUnit="ft" />)

    expect(await screen.findByText('78')).toBeInTheDocument()
    expect(screen.getAllByText('Firm').length).toBeGreaterThan(0)
  })

  it('no longer says whose runway data the landing was measured against (v2: Callum, 2026-11-04: no need to show it)', async () => {
    const score = { score: 78, severity: 'firm', categories: makeCategories() } satisfies LandingScoreResult
    setWinglog({
      logbookListLandings: vi
        .fn()
        .mockResolvedValue([makeLandingWithDetails({ runwayIdent: '20R', runwaySource: 'sim', score })])
    })
    render(<LandingCard flightId={1} landingDistanceUnit="ft" />)
    // The runway is in the heading now, not a row of its own.
    expect(await screen.findByRole('heading', { name: /20R/ })).toBeInTheDocument()
    expect(screen.queryByText('Runway data')).not.toBeInTheDocument()
    expect(screen.queryByText('Simulator')).not.toBeInTheDocument()
    expect(screen.queryByText('Airport database')).not.toBeInTheDocument()
  })

  it('lets long labels and values shrink and wrap instead of overlapping when the card narrows', async () => {
    setWinglog({
      logbookListLandings: vi.fn().mockResolvedValue([
        makeLandingWithDetails({
          score: {
            score: 78,
            severity: 'firm',
            categories: makeCategories()
          } satisfies LandingScoreResult
        })
      ])
    })
    const { container } = render(<LandingCard flightId={1} landingDistanceUnit="ft" />)

    const label = await screen.findByText('Airspeed / Ground speed')
    expect(label).toHaveClass('min-w-0', 'break-words')
    expect(label.nextElementSibling).toHaveClass('min-w-0', 'break-words')
    // Shrinkable grid tracks (a bare `1fr` can't go below its content's width) and a
    // container query, since the card's width depends on the layout around it.
    expect(container.querySelector('dl')).toHaveClass('grid-cols-[minmax(0,1fr)_minmax(0,1fr)]')
    expect(container.querySelector('section')).toHaveClass('@container')
  })

  it('renders nothing extra when the flight has no landing row', async () => {
    setWinglog({
      logbookListLandings: vi.fn().mockResolvedValue([])
    })
    const { container } = render(<LandingCard flightId={1} landingDistanceUnit="ft" />)

    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  // Only the sim PC works a score out, so a landing can be here before its score is (a client, or an older sim PC).
  it('says a landing is not scored yet, with no badge, breakdown or runway drawing', async () => {
    setWinglog({
      logbookListLandings: vi.fn().mockResolvedValue([makeLandingWithDetails()])
    })
    render(<LandingCard flightId={1} landingDistanceUnit="ft" />)

    expect(await screen.findByText('Not scored yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Score breakdown' })).not.toBeInTheDocument()
    expect(screen.queryByText('of 100')).not.toBeInTheDocument()
    expect(screen.queryByText('Firm')).not.toBeInTheDocument()
    expect(screen.queryByText('Hard')).not.toBeInTheDocument()
  })

  it('reads the landings again when data changes, staying on the landing picked', async () => {
    const listeners: (() => void)[] = []
    const landings = (first: number | null): LandingWithDetails[] => [
      makeLandingWithDetails({
        id: 1,
        seq: 1,
        verticalSpeedMs: -0.5,
        score: first === null ? null : { score: first, severity: 'none', categories: makeCategories() }
      }),
      makeLandingWithDetails({ id: 2, seq: 2, verticalSpeedMs: -3.5 })
    ]
    const list = vi.fn().mockResolvedValueOnce(landings(null)).mockResolvedValue(landings(64))
    setWinglog({
      logbookListLandings: list,
      onDataChanged: vi.fn((listener: () => void) => (listeners.push(listener), () => {}))
    })
    const user = userEvent.setup()
    render(<LandingCard flightId={1} landingDistanceUnit="ft" />)
    await user.click(await screen.findByRole('tab', { name: 'EGKK 1' }))

    act(() => listeners.forEach((listener) => listener()))

    expect(await screen.findByText('64')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'EGKK 1' })).toHaveAttribute('aria-selected', 'true')
  })

  it('shows a warning icon next to a field whose own category scored badly, not next to a good one', async () => {
    setWinglog({
      logbookListLandings: vi.fn().mockResolvedValue([
        makeLandingWithDetails({
          score: {
            score: 55,
            severity: 'none',
            categories: makeCategories({ crab: 10, pitch: 95 })
          } satisfies LandingScoreResult
        })
      ])
    })
    render(<LandingCard flightId={1} landingDistanceUnit="ft" />)

    // Pitch, bank and crab share a row: it is marked when any of them scored badly. A row of good figures is not.
    const attitudeRow = await screen.findByText('Pitch · bank · crab')
    const gForceRow = screen.getByText('G-force')
    expect(attitudeRow.closest('dt')!.querySelector('svg')).not.toBeNull()
    expect(gForceRow.closest('dt')!.querySelector('svg')).toBeNull()
  })

  it('opens the score breakdown dialog from the card header button', async () => {
    const user = userEvent.setup()
    setWinglog({
      logbookListLandings: vi.fn().mockResolvedValue([
        makeLandingWithDetails({
          score: {
            score: 55,
            severity: 'none',
            categories: makeCategories({ crab: 10 })
          } satisfies LandingScoreResult
        })
      ])
    })
    render(<LandingCard flightId={1} landingDistanceUnit="ft" />)

    const trigger = await screen.findByRole('button', { name: 'Score breakdown' })
    expect(screen.queryByText(/Landing score breakdown —/)).not.toBeInTheDocument()

    await user.click(trigger)
    expect(screen.getByText('Landing score breakdown — 55/100')).toBeInTheDocument()
  })

  it('defaults to the final touchdown when a flight has more than one', async () => {
    setWinglog({
      logbookListLandings: vi
        .fn()
        .mockResolvedValue([
          makeLandingWithDetails({ seq: 1, verticalSpeedMs: -1.5 }),
          makeLandingWithDetails({ seq: 2, verticalSpeedMs: -3.2 })
        ])
    })
    render(<LandingCard flightId={1} landingDistanceUnit="ft" />)

    // -3.2 m/s -> ~630 fpm, -1.5 m/s -> ~295 fpm — asserting the final landing's own
    // figure is shown, not the first one's.
    expect(await screen.findByText(/630 fpm/)).toBeInTheDocument()
  })

  it('shows no switcher at all for a flight with only one landing', async () => {
    setWinglog({
      logbookListLandings: vi.fn().mockResolvedValue([makeLandingWithDetails({ id: 1, seq: 1 })])
    })
    render(<LandingCard flightId={1} landingDistanceUnit="ft" />)

    await screen.findByText('Touchdown rate')
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('offers tabs (not a select) for up to 4 landings, labelled by airfield and attempt, and switches the shown figures on click', async () => {
    const user = userEvent.setup()
    setWinglog({
      logbookListLandings: vi.fn().mockResolvedValue([
        // Callum's real loop: touch-and-go at Kai Tak, then two at Hong Kong International.
        makeLandingWithDetails({ id: 1, seq: 1, icao: 'VHHX', runwayIdent: null, verticalSpeedMs: -0.5 }),
        makeLandingWithDetails({ id: 2, seq: 2, icao: 'VHHH', runwayIdent: '25L', verticalSpeedMs: -1.5 }),
        makeLandingWithDetails({ id: 3, seq: 3, icao: 'VHHH', runwayIdent: '25L', verticalSpeedMs: -3.5 })
      ])
    })
    render(<LandingCard flightId={1} landingDistanceUnit="ft" />)

    expect(await screen.findByRole('tablist')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['VHHX 1', 'VHHH 1', 'VHHH 2'])
    // Defaults to the final landing: -3.5 m/s -> ~689 fpm.
    expect(await screen.findByText(/689 fpm/)).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'VHHX 1' }))
    // -0.5 m/s -> ~98 fpm, the first landing's own figure.
    expect(await screen.findByText(/98 fpm/)).toBeInTheDocument()
  })

  it('offers a select instead of tabs beyond the tab threshold', async () => {
    setWinglog({
      logbookListLandings: vi
        .fn()
        .mockResolvedValue([
          makeLandingWithDetails({ id: 1, seq: 1, runwayIdent: '01' }),
          makeLandingWithDetails({ id: 2, seq: 2, runwayIdent: '02' }),
          makeLandingWithDetails({ id: 3, seq: 3, runwayIdent: '03' }),
          makeLandingWithDetails({ id: 4, seq: 4, runwayIdent: '04' }),
          makeLandingWithDetails({ id: 5, seq: 5, runwayIdent: '05' })
        ])
    })
    render(<LandingCard flightId={1} landingDistanceUnit="ft" />)

    expect(await screen.findByRole('combobox')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  })
})

describe('landingLabels', () => {
  it('numbers attempts per airfield, in touchdown order', () => {
    expect(landingLabels([{ icao: 'VHHX' }, { icao: 'VHHH' }, { icao: 'VHHH' }])).toEqual([
      'VHHX 1',
      'VHHH 1',
      'VHHH 2'
    ])
    // A return to an earlier field continues that field's own count.
    expect(landingLabels([{ icao: 'EGLL' }, { icao: 'EGCC' }, { icao: 'EGLL' }])).toEqual([
      'EGLL 1',
      'EGCC 1',
      'EGLL 2'
    ])
  })

  it('falls back to the position in the sequence when no airfield resolved, and never shows the ZZZZ placeholder', () => {
    expect(landingLabels([{ icao: null }, { icao: 'VHHH' }, { icao: null }])).toEqual([
      'Landing 1',
      'VHHH 1',
      'Landing 3'
    ])
    expect(landingLabels([{ icao: 'ZZZZ' }])).toEqual(['Unknown 1'])
  })
})

describe('LandingsTable', () => {
  it('renders one row per landing, across different flights and aircraft', async () => {
    setWinglog({
      logbookListAllLandings: vi
        .fn()
        .mockResolvedValue([
          makeLandingListRow({ id: 1, flightId: 1, aircraftRegistration: 'G-ONE', flightNumber: 'TA100' }),
          makeLandingListRow({ id: 2, flightId: 2, aircraftRegistration: 'G-TWO', flightNumber: 'TA200' })
        ])
    })
    render(<LandingsTable onOpenFlight={vi.fn()} />)

    expect(await screen.findByText('G-ONE')).toBeInTheDocument()
    expect(screen.getByText('G-TWO')).toBeInTheDocument()
    expect(screen.getByText('TA100')).toBeInTheDocument()
    expect(screen.getByText('TA200')).toBeInTheDocument()
  })

  it("renders a landing's ZZZZ icao as Unknown, never the raw placeholder", async () => {
    setWinglog({
      logbookListAllLandings: vi
        .fn()
        .mockResolvedValue([makeLandingListRow({ id: 1, flightId: 1, icao: 'ZZZZ' })])
    })
    render(<LandingsTable onOpenFlight={vi.fn()} />)

    expect(await screen.findByText(/^Unknown/)).toBeInTheDocument()
    expect(screen.queryByText(/ZZZZ/)).not.toBeInTheDocument()
  })

  it('lines its columns up with the Flights table so switching tabs does not shuffle the headers', async () => {
    setWinglog({
      logbookListAllLandings: vi.fn().mockResolvedValue([makeLandingListRow({ id: 1, flightId: 1 })])
    })
    render(<LandingsTable onOpenFlight={vi.fn()} />)
    await screen.findByText('TA100')
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    // Flights: Date, Flight, Route, Aircraft, ... Landing Score
    expect(headers.slice(0, 4)).toEqual(['Date', 'Flight', 'Airport / Runway', 'Aircraft'])
  })

  it('renders from prefetched rows without fetching or showing a skeleton', () => {
    const logbookListAllLandings = vi.fn()
    setWinglog({ logbookListAllLandings })
    render(<LandingsTable onOpenFlight={vi.fn()} landings={[makeLandingListRow({ id: 1, flightId: 1 })]} />)
    expect(screen.getByText('TA100')).toBeInTheDocument()
    expect(logbookListAllLandings).not.toHaveBeenCalled()
  })

  it('shows a placeholder message when nothing has landed yet', async () => {
    setWinglog({ logbookListAllLandings: vi.fn().mockResolvedValue([]) })
    render(<LandingsTable onOpenFlight={vi.fn()} />)

    expect(await screen.findByText('No landings recorded yet.')).toBeInTheDocument()
  })

  it("calls onOpenFlight with the row's own flightId when clicked", async () => {
    const user = userEvent.setup()
    const onOpenFlight = vi.fn()
    setWinglog({
      logbookListAllLandings: vi.fn().mockResolvedValue([makeLandingListRow({ id: 1, flightId: 42 })])
    })
    render(<LandingsTable onOpenFlight={onOpenFlight} />)

    const row = (await screen.findByText('TA100')).closest('tr')!
    await user.click(row)
    expect(onOpenFlight).toHaveBeenCalledWith(42)
  })

  it('sorts by touchdown rate, worst first, on header click', async () => {
    const user = userEvent.setup()
    setWinglog({
      logbookListAllLandings: vi
        .fn()
        .mockResolvedValue([
          makeLandingListRow({ id: 1, flightId: 1, flightNumber: 'SOFT', verticalSpeedMs: -0.5 }),
          makeLandingListRow({ id: 2, flightId: 2, flightNumber: 'FIRM', verticalSpeedMs: -3.5 })
        ])
    })
    render(<LandingsTable onOpenFlight={vi.fn()} />)
    await screen.findByText('SOFT')

    await user.click(screen.getByRole('columnheader', { name: /Touchdown rate/ }))
    const rowsAsc = screen.getAllByRole('row').slice(1)
    expect(within(rowsAsc[0]).getByText('FIRM')).toBeInTheDocument()

    await user.click(screen.getByRole('columnheader', { name: /Touchdown rate/ }))
    const rowsDesc = screen.getAllByRole('row').slice(1)
    expect(within(rowsDesc[0]).getByText('SOFT')).toBeInTheDocument()
  })

  it('sorts by score, treating a missing score the same as zero', async () => {
    const user = userEvent.setup()
    setWinglog({
      logbookListAllLandings: vi
        .fn()
        .mockResolvedValue([
          makeLandingListRow({ id: 1, flightId: 1, flightNumber: 'HIGH', score: 90, severity: 'none' }),
          makeLandingListRow({ id: 2, flightId: 2, flightNumber: 'NONE', score: null, severity: null })
        ])
    })
    render(<LandingsTable onOpenFlight={vi.fn()} />)
    await screen.findByText('HIGH')

    await user.click(screen.getByRole('columnheader', { name: 'Score' }))
    const rowsAsc = screen.getAllByRole('row').slice(1)
    expect(within(rowsAsc[0]).getByText('NONE')).toBeInTheDocument()
  })

  it('sorts by aircraft, airport/runway, and flight number', async () => {
    const user = userEvent.setup()
    setWinglog({
      logbookListAllLandings: vi.fn().mockResolvedValue([
        makeLandingListRow({
          id: 1,
          flightId: 1,
          flightNumber: 'ZULU',
          aircraftRegistration: 'G-ZULU',
          icao: 'ZZZZ',
          runwayIdent: '09'
        }),
        makeLandingListRow({
          id: 2,
          flightId: 2,
          flightNumber: 'ALPHA',
          aircraftRegistration: 'G-ALPHA',
          icao: 'AAAA',
          runwayIdent: '27'
        })
      ])
    })
    render(<LandingsTable onOpenFlight={vi.fn()} />)
    await screen.findByText('ZULU')

    // Each click sets that column as the new sort key ascending (useSortable's own
    // behaviour) — 'G-ALPHA'/'AAAA'/'ALPHA' all sort before their 'Z...' counterparts.
    await user.click(screen.getByRole('columnheader', { name: 'Aircraft' }))
    expect(within(screen.getAllByRole('row')[1]).getByText('ALPHA')).toBeInTheDocument()

    await user.click(screen.getByRole('columnheader', { name: 'Airport / Runway' }))
    expect(within(screen.getAllByRole('row')[1]).getByText('ALPHA')).toBeInTheDocument()

    await user.click(screen.getByRole('columnheader', { name: 'Flight' }))
    expect(within(screen.getAllByRole('row')[1]).getByText('ALPHA')).toBeInTheDocument()
  })
})

describe('FlightDetail', () => {
  it('opens a flight from the list and shows its summary', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))

    expect(await screen.findByRole('heading', { name: 'TA100' })).toBeInTheDocument()
    expect(screen.getByText(/G-ONE · A320/)).toBeInTheDocument()
    expect(screen.getByText('2:00')).toBeInTheDocument() // block minutes: 120
    expect(screen.getByText('1:40')).toBeInTheDocument() // air minutes: 100
  })

  describe('go-arounds (approach-phase.md, decision D1)', () => {
    const FIRST = '2026-02-01T10:40:00.000Z'
    const SECOND = '2026-02-01T11:05:00.000Z'
    const clock = (iso: string): string => formatClock(iso, 'utc')

    async function openFlight(goAroundsJson: string | null): Promise<void> {
      setWinglog({
        logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ goAroundsJson })]),
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
      })
      const user = userEvent.setup()
      render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      await user.click(await screen.findByText('TA100'))
      await screen.findByRole('heading', { name: 'TA100' })
    }

    it('adds a Go-arounds cell to the summary strip with the count, and each one’s time, kind and airport under it', async () => {
      await openFlight(
        JSON.stringify([
          { atUtc: SECOND, kind: 'afterTouchdown', icao: null },
          { atUtc: FIRST, kind: 'approach', icao: 'EGCC' }
        ])
      )
      const label = screen.getByText('Go-arounds')
      const cell = label.closest('div') as HTMLElement
      expect(within(cell).getByText('2')).toBeInTheDocument()
      const items = within(cell).getAllByRole('listitem')
      // Oldest first, however the column was written.
      expect(items[0]).toHaveTextContent(`${clock(FIRST)} · From the approach · EGCC`)
      expect(items[1]).toHaveTextContent(`${clock(SECOND)} · After touchdown`)
      expect(items[1]).not.toHaveTextContent('EGCC')
    })

    it('shows no cell for a flight without go-arounds', async () => {
      await openFlight(null)
      expect(screen.queryByText('Go-arounds')).not.toBeInTheDocument()
    })

    it('shows no cell, and does not fall over, for a malformed saved value', async () => {
      await openFlight('{broken')
      expect(screen.queryByText('Go-arounds')).not.toBeInTheDocument()
      cleanup()
      await openFlight(JSON.stringify([{ atUtc: 'not a time', kind: 'approach', icao: null }]))
      expect(screen.queryByText('Go-arounds')).not.toBeInTheDocument()
    })
  })

  it('shows Unknown for a ZZZZ arrival and a Free flight badge on the detail header', async () => {
    setWinglog({
      logbookListCompletedFlights: vi
        .fn()
        .mockResolvedValue([
          makeFlight({ arrIcao: 'ZZZZ', ofpJson: null, actualOffUtc: '2026-02-01T10:05:00.000Z' })
        ]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))

    expect(await screen.findByText('EGLL → Unknown')).toBeInTheDocument()
    expect(screen.getByText('Free flight')).toBeInTheDocument()
  })

  describe('"Add to fleet" (free-flight-tracking.md follow-up)', () => {
    function freeFlightNoAircraft(overrides: Partial<Flight> = {}): Flight {
      return makeFlight({
        aircraftId: null,
        simRegistration: 'G-TEST',
        simIcaoType: 'C172',
        ofpJson: null,
        actualOffUtc: '2026-02-01T10:05:00.000Z',
        ...overrides
      })
    }

    it('shows "Add to fleet" only for a free flight with no linked aircraft', async () => {
      setWinglog({
        logbookListCompletedFlights: vi.fn().mockResolvedValue([freeFlightNoAircraft()]),
        aircraftList: vi.fn().mockResolvedValue([])
      })
      const user = userEvent.setup()
      render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      await user.click(await screen.findByText('TA100'))

      expect(await screen.findByRole('button', { name: 'Add to fleet' })).toBeInTheDocument()
    })

    it('hides "Add to fleet" for an ordinary dispatched flight with a linked aircraft', async () => {
      setWinglog({
        logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
      })
      const user = userEvent.setup()
      render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      await user.click(await screen.findByText('TA100'))
      await screen.findByRole('heading', { name: 'TA100' })

      expect(screen.queryByRole('button', { name: 'Add to fleet' })).not.toBeInTheDocument()
    })

    it('creates a new fleet aircraft from the sim-reported identity and links it, then reloads', async () => {
      const aircraftCreate = vi
        .fn()
        .mockResolvedValue(makeAircraft({ id: 42, registration: 'G-TEST', icaoType: 'C172' }))
      const flightLinkAircraft = vi
        .fn()
        .mockResolvedValue(freeFlightNoAircraft({ aircraftId: 42, simRegistration: null, simIcaoType: null }))
      const aircraftList = vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValue([makeAircraft({ id: 42, registration: 'G-TEST', icaoType: 'C172' })])
      setWinglog({
        logbookListCompletedFlights: vi.fn().mockResolvedValue([freeFlightNoAircraft()]),
        aircraftList,
        aircraftTypeSearch: vi.fn().mockResolvedValue([]),
        aircraftCreate,
        flightLinkAircraft
      })
      const user = userEvent.setup()
      render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      await user.click(await screen.findByText('TA100'))
      await user.click(await screen.findByRole('button', { name: 'Add to fleet' }))

      expect(await screen.findByLabelText('Registration')).toHaveValue('G-TEST')
      // Two buttons now say "Add to fleet" — the trigger (still in the page behind the
      // dialog) and the dialog's own submit button, which is always the later one in
      // document order.
      const buttons = screen.getAllByRole('button', { name: 'Add to fleet' })
      await user.click(buttons[buttons.length - 1])

      await waitFor(() =>
        expect(aircraftCreate).toHaveBeenCalledWith({ registration: 'G-TEST', icaoType: 'C172' })
      )
      await waitFor(() => expect(flightLinkAircraft).toHaveBeenCalledWith(1, 42))
      await waitFor(() => expect(aircraftList).toHaveBeenCalledTimes(2))
    })

    it('re-fetches the open flight after linking, so the detail drops "Add to fleet" (regression, 2026-10-01)', async () => {
      // The detail view fetches its own full copy (logbookGetFlight) — it must follow the
      // list's reload, or it keeps showing the pre-link flight. Caught by free-flight.spec.ts.
      const linked = makeAircraft({ id: 42, registration: 'G-TEST', icaoType: 'C172' })
      setWinglog({
        logbookListCompletedFlights: vi
          .fn()
          .mockResolvedValueOnce([freeFlightNoAircraft()])
          .mockResolvedValue([
            freeFlightNoAircraft({ aircraftId: 42, simRegistration: null, simIcaoType: null })
          ]),
        aircraftList: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([linked]),
        aircraftTypeSearch: vi.fn().mockResolvedValue([]),
        aircraftCreate: vi.fn().mockResolvedValue(linked),
        flightLinkAircraft: vi.fn().mockResolvedValue(freeFlightNoAircraft({ aircraftId: 42 }))
      })
      const user = userEvent.setup()
      render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
      await user.click(await screen.findByText('TA100'))
      await user.click(await screen.findByRole('button', { name: 'Add to fleet' }))
      const buttons = await screen.findAllByRole('button', { name: 'Add to fleet' })
      await user.click(buttons[buttons.length - 1])

      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Add to fleet' })).not.toBeInTheDocument()
      )
      expect(window.winglog.logbookGetFlight).toHaveBeenCalledTimes(2)
    })
  })

  it('returns to the list via "Back to logbook"', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })

    await user.click(screen.getByRole('button', { name: 'Back to logbook' }))
    expect(await screen.findByText('Logbook', { selector: 'h1' })).toBeInTheDocument()
    expect(screen.getByText('TA100')).toBeInTheDocument()
  })

  it('opens directly via initialFlightId with a "Back to aircraft" button that calls back', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 3 })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const onBackToAircraft = vi.fn()
    render(
      <LogbookView
        weightUnit="kg"
        landingDistanceUnit="ft"
        initialFlightId={3}
        initialFlightOriginAircraftId={7}
        onBackToAircraft={onBackToAircraft}
      />
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Back to aircraft' }))
    expect(onBackToAircraft).toHaveBeenCalledWith(7)
  })

  it('fetches the opened flight in full by id — the list rows carry no OFP text', async () => {
    const ofpJson = JSON.stringify({ general: { route: 'DCT' } })
    const winglog = setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 4, ofpJson })])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)

    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })
    expect(winglog.logbookGetFlight).toHaveBeenCalledWith(4)
    // The OFP-only "View OFP" action proves the detail got the full flight, not the list row.
    expect(screen.getByRole('button', { name: /OFP/ })).toBeInTheDocument()
  })

  it('reads an airline page’s totals again after one of its flights is deleted', async () => {
    const winglog = setWinglog({
      fleetAirlines: vi
        .fn()
        .mockResolvedValue([{ id: 9, name: 'Kestrel Atlantic', createdAt: '2026-01-02T00:00:00.000Z' }]),
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ airlineId: 9 })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      trackPointList: vi.fn().mockResolvedValue([makeTrackPoint()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByRole('button', { name: /Kestrel Atlantic/ }))
    await waitFor(() => expect(winglog.logbookGetStats).toHaveBeenCalledWith(9))
    vi.mocked(winglog.logbookGetStats).mockClear()
    await user.click(await screen.findByText('TA100'))
    await user.click(await screen.findByRole('button', { name: 'Delete flight' }))
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete flight' })
    )
    await waitFor(() => expect(winglog.logbookGetStats).toHaveBeenCalledWith(9))
  })

  it('says so, with a way back, when a flight’s page can’t be read', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      logbookGetFlight: vi.fn().mockRejectedValue(new Error('disk'))
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument())
    await user.click(await screen.findByRole('button', { name: 'Back to logbook' }))
    expect(await screen.findByText('TA100')).toBeInTheDocument()
  })

  it('deletes a flight after confirming, and returns to the list', async () => {
    const winglog = setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValueOnce([makeFlight()]).mockResolvedValue([]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      trackPointList: vi.fn().mockResolvedValue([makeTrackPoint()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })

    await user.click(screen.getByRole('button', { name: 'Delete flight' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/1 point/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Delete flight' }))

    expect(winglog.flightDelete).toHaveBeenCalledWith(1, false)
    expect(
      await screen.findByText(
        'No completed flights yet — track one, or import a CSV logbook from Settings → Import and export.'
      )
    ).toBeInTheDocument()
  })

  async function deleteWithLocationImpact(choice: string): Promise<ReturnType<typeof setWinglog>> {
    const winglog = setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      flightDeleteLocationImpact: vi.fn().mockResolvedValue({ currentIcao: 'EGKK', revertIcao: 'EGLL' })
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })

    await user.click(screen.getByRole('button', { name: 'Delete flight' }))
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete flight' })
    )
    const locationDialog = await waitFor(() => {
      const d = screen.getByRole('alertdialog')
      expect(within(d).getByText('Where should the aircraft be parked?')).toBeInTheDocument()
      return d
    })
    await user.click(within(locationDialog).getByRole('button', { name: choice }))
    await waitFor(() => expect(winglog.flightDelete).toHaveBeenCalled())
    return winglog
  }

  it('moves the aircraft back when asked to after deleting its most recent flight', async () => {
    const winglog = await deleteWithLocationImpact('Move back to EGLL')
    expect(winglog.flightDelete).toHaveBeenCalledWith(1, true)
  })

  it('keeps the aircraft where it is when asked to after deleting its most recent flight', async () => {
    const winglog = await deleteWithLocationImpact('Keep at EGKK')
    expect(winglog.flightDelete).toHaveBeenCalledWith(1, false)
  })

  it('leaves the flight alone when the delete confirmation is cancelled', async () => {
    const winglog = setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })

    await user.click(screen.getByRole('button', { name: 'Delete flight' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Back' }))

    expect(winglog.flightDelete).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'TA100' })).toBeInTheDocument()
  })

  it('shows an error toast with the stringified value when delete fails with a non-Error', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      flightDelete: vi.fn().mockRejectedValue('boom')
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })

    await user.click(screen.getByRole('button', { name: 'Delete flight' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete flight' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('boom'))
    // The delete failed, so the detail page is still showing this flight.
    expect(screen.getByRole('heading', { name: 'TA100' })).toBeInTheDocument()
  })

  it('uses the real OFP-derived route and waypoints when the flight has one, skipping the great-circle fallback', async () => {
    const ofpJson = JSON.stringify({
      navlog: {
        fix: [
          { ident: 'EGLL', pos_lat: 51.4775, pos_long: -0.4614, altitude_feet: 0 },
          { ident: 'MID', pos_lat: 51.3, pos_long: -0.3, altitude_feet: 5000 },
          { ident: 'EGKK', pos_lat: 51.1481, pos_long: -0.1903, altitude_feet: 0 }
        ]
      }
    })
    const winglog = setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ ofpJson })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })

    expect(winglog.logbookGreatCircleRoute).not.toHaveBeenCalled()
    expect(
      screen.queryByText('Approximate route — no flight plan on file for this flight')
    ).not.toBeInTheDocument()
  })

  it('sorts the list by every column when its header is clicked', async () => {
    const flightA = makeFlight({
      id: 1,
      flightNumber: 'BBB',
      depIcao: 'EGLL',
      arrIcao: 'EGKK',
      actualOutUtc: '2026-02-02T10:00:00.000Z',
      blockMinutes: 60,
      fuelBurnKg: 1000
    })
    const flightB = makeFlight({
      id: 2,
      flightNumber: 'AAA',
      depIcao: 'EGCC',
      arrIcao: 'EGPH',
      actualOutUtc: '2026-02-01T10:00:00.000Z',
      blockMinutes: 90,
      fuelBurnKg: 2000,
      aircraftId: 2
    })
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([flightA, flightB]),
      aircraftList: vi
        .fn()
        .mockResolvedValue([
          makeAircraft({ id: 1, registration: 'G-BBB' }),
          makeAircraft({ id: 2, registration: 'G-AAA' })
        ])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await screen.findByText('BBB')

    function firstRowFlightNumber(): string {
      return within(screen.getAllByRole('row')[1]).getAllByRole('cell')[1].textContent ?? ''
    }

    await user.click(screen.getByRole('columnheader', { name: 'Date' }))
    expect(firstRowFlightNumber()).toBe('AAA')
    await user.click(screen.getByRole('columnheader', { name: 'Flight' }))
    expect(firstRowFlightNumber()).toBe('AAA')
    await user.click(screen.getByRole('columnheader', { name: 'Route' }))
    expect(firstRowFlightNumber()).toBe('AAA') // EGCC.. sorts before EGLL..
    await user.click(screen.getByRole('columnheader', { name: 'Aircraft' }))
    expect(firstRowFlightNumber()).toBe('AAA') // G-AAA sorts before G-BBB
    await user.click(screen.getByRole('columnheader', { name: 'Block' }))
    expect(firstRowFlightNumber()).toBe('BBB') // 60 < 90
    await user.click(screen.getByRole('columnheader', { name: 'Fuel burn' }))
    expect(firstRowFlightNumber()).toBe('BBB') // 1000 < 2000
  })

  it('shows "View OFP PDF" only for a flight with an OFP, and opens it', async () => {
    const winglog = setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ ofpJson: '{}' })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))

    await user.click(await screen.findByRole('button', { name: 'View OFP PDF' }))
    expect(winglog.logbookOpenOfpPdf).toHaveBeenCalledWith(1)
  })

  it('does not show "View OFP PDF" for a flight with no OFP', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ ofpJson: null })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })
    expect(screen.queryByRole('button', { name: 'View OFP PDF' })).not.toBeInTheDocument()
  })

  it('shows an error toast when the OFP has no PDF to open', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ ofpJson: '{}' })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookOpenOfpPdf: vi.fn().mockResolvedValue(false)
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await user.click(await screen.findByRole('button', { name: 'View OFP PDF' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No OFP PDF available for this flight.'))
  })

  it('renders altitude/speed charts once there are at least two track points, with an IAS/Mach toggle', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      trackPointList: vi
        .fn()
        .mockResolvedValue([
          makeTrackPoint({ id: 1, tsUtc: '2026-02-01T10:00:00.000Z' }),
          makeTrackPoint({ id: 2, tsUtc: '2026-02-01T10:05:00.000Z' })
        ])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))

    expect(await screen.findByText('Speed (IAS)')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mach' }))
    expect(await screen.findByText('Speed (Mach)')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'IAS' }))
    expect(await screen.findByText('Speed (IAS)')).toBeInTheDocument()
  })

  it('does not render the altitude/speed charts for a flight with fewer than two track points', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      trackPointList: vi.fn().mockResolvedValue([makeTrackPoint()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })
    expect(screen.queryByText(/Speed \(/)).not.toBeInTheDocument()
  })

  it('labels the altitude chart "True altitude" when no track point has a recorded pressure altitude', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      trackPointList: vi
        .fn()
        .mockResolvedValue([
          makeTrackPoint({ id: 1, tsUtc: '2026-02-01T10:00:00.000Z', pressureAltitudeM: null }),
          makeTrackPoint({ id: 2, tsUtc: '2026-02-01T10:05:00.000Z', pressureAltitudeM: null })
        ])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    expect(await screen.findByText('True altitude')).toBeInTheDocument()
  })

  it('labels the altitude chart plainly "Altitude" once pressure altitude was recorded', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      trackPointList: vi
        .fn()
        .mockResolvedValue([
          makeTrackPoint({ id: 1, tsUtc: '2026-02-01T10:00:00.000Z', pressureAltitudeM: 950 }),
          makeTrackPoint({ id: 2, tsUtc: '2026-02-01T10:05:00.000Z', pressureAltitudeM: 960 })
        ])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    expect(await screen.findByText('Altitude')).toBeInTheDocument()
    expect(screen.queryByText('True altitude')).not.toBeInTheDocument()
  })

  it('shows the fuel planned-vs-actual chart only when the flight has a planned fuel figure', async () => {
    setWinglog({
      logbookListCompletedFlights: vi
        .fn()
        .mockResolvedValue([makeFlight({ fuelPlannedKg: 5000, fuelBurnKg: 4200 })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    expect(await screen.findByText('Fuel planned vs actual')).toBeInTheDocument()
  })

  it('does not show the fuel chart for an ad hoc flight with no planned fuel figure', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ fuelPlannedKg: null })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })
    expect(screen.queryByText('Fuel planned vs actual')).not.toBeInTheDocument()
  })

  it('falls back to a great-circle route and shows the approximate-route caption for a flight with no OFP', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ ofpJson: null })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookGreatCircleRoute: vi.fn().mockResolvedValue([
        [-0.4614, 51.4775],
        [-0.1903, 51.1481]
      ])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA100'))
    expect(
      await screen.findByText('Approximate route — no flight plan on file for this flight')
    ).toBeInTheDocument()
  })

  it('resetSignal returns to the list without disturbing sort, but not on the initial mount', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    const { rerender } = render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" resetSignal={1} />)
    await user.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })

    rerender(<LogbookView weightUnit="kg" landingDistanceUnit="ft" resetSignal={2} />)
    expect(await screen.findByText('TA100')).toBeInTheDocument()
  })
})

describe('A flight as a map page (glass-map-pages.md step 2, board 14)', () => {
  async function openFlight(overrides: Partial<Flight> = {}): Promise<void> {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight(overrides)]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await userEvent.click(await screen.findByText('TA100'))
    await screen.findByRole('heading', { name: 'TA100' })
  }

  // v2-polish step 4: a name arriving after the page made the headline grow, and the map frame the flight a second time.
  it("waits for the airports' names, so the headline is whole when it first shows", async () => {
    const answers: (() => void)[] = []
    const names: Record<string, string> = { EGLL: 'London Heathrow', EGKK: 'London Gatwick' }
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      airportSearch: vi.fn(
        (icao: string) =>
          new Promise<AirportOption[]>((resolve) =>
            answers.push(() => resolve([{ icao, name: names[icao] } as AirportOption]))
          )
      )
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await userEvent.click(await screen.findByText('TA100'))
    await waitFor(() => expect(answers).toHaveLength(2))
    expect(screen.queryByTestId('flight-headline')).not.toBeInTheDocument()
    await act(async () => answers.forEach((answer) => answer()))
    expect(screen.getByTestId('flight-headline')).toHaveTextContent('London Heathrow to London Gatwick')
  })

  it('shows the page without the names when they cannot be looked up', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      airportSearch: vi.fn().mockRejectedValue(new Error('no database'))
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await userEvent.click(await screen.findByText('TA100'))
    const headline = await screen.findByTestId('flight-headline')
    expect(within(headline).getByRole('heading', { name: 'TA100' })).toBeInTheDocument()
    expect(headline).not.toHaveTextContent('London')
  })

  it('puts Back, the flight and its actions in the headline card, the network beside the route', async () => {
    await openFlight({ ofpJson: '{}', onlineNetwork: 'vatsim', onlineCallsign: 'BAW23' })
    const headline = screen.getByTestId('flight-headline')
    expect(within(headline).getByRole('heading', { name: 'TA100' })).toBeInTheDocument()
    expect(within(headline).getByText('VATSIM')).toBeInTheDocument()
    for (const name of ['Back to logbook', 'View OFP PDF', 'Track tools', 'Delete flight']) {
      expect(within(headline).getByRole('button', { name })).toBeInTheDocument()
    }
  })

  it('scrolls the sheet over the map: the map is not in the scroller, and the headline and the sheet come before it', async () => {
    await openFlight()
    const scroller = screen.getByTestId('flight-page-scroll')
    const sheet = screen.getByTestId('flight-sheet')
    const controls = screen.getByTestId('map-controls')
    expect(scroller).toContainElement(sheet)
    expect(scroller).toContainElement(screen.getByTestId('flight-headline'))
    expect(scroller).not.toContainElement(controls)
    // Reading order: the headline, then the sheet, then the map's buttons.
    expect(
      screen.getByTestId('flight-headline').compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(sheet.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The sheet holds the summary strip; the map is out of it.
    expect(within(sheet).getByText('2:00')).toBeInTheDocument()
  })

  it('heads the map buttons with Key, under the sheet with nothing at the bottom right', async () => {
    await openFlight()
    const controls = screen.getByTestId('map-controls')
    const key = within(controls).getByRole('button', { name: 'Key' })
    expect(key).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(key)
    expect(within(controls).getByRole('region', { name: 'Map key' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Key' })).toHaveLength(1)
  })

  it('shows the legend above the sheet: Planned and Flown, or the approximate route in place of Planned', async () => {
    await openFlight({ ofpJson: '{}' })
    const legend = screen.getByTestId('route-legend')
    expect(legend).toHaveTextContent('Planned')
    expect(legend).toHaveTextContent('Flown')
    expect(legend).not.toHaveTextContent('Estimated')
  })

  it("loads the taxi chart of the flight's airports, its loading message above the sheet, not under it", async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight()]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      navdataHasTaxiNetwork: vi.fn(() => new Promise<boolean>(() => {}))
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await userEvent.click(await screen.findByText('TA100'))
    const controls = await screen.findByTestId('map-controls')
    await userEvent.click(within(controls).getByRole('button', { name: 'Layers' }))
    await userEvent.click(screen.getByRole('switch', { name: 'Taxi chart' }))
    // No live taxi line on a past flight: the window here has no onTaxiRoute, and nothing asks for it.
    const pill = await screen.findByLabelText(/^Loading taxi chart for EG(LL|KK)/)
    expect(window.winglog.navdataHasTaxiNetwork).toHaveBeenCalledWith('EGLL')
    expect(window.winglog.navdataHasTaxiNetwork).toHaveBeenCalledWith('EGKK')
    // The page's sheet lifts it: the bottom is measured from the top of the sheet (--map-bottom-inset).
    expect(pill.className).toContain('var(--map-bottom-inset')
    expect(screen.getByTestId('flight-page-scroll')).not.toContainElement(pill)
  })
})

describe('LogbookView translations', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('renders the list and flight-detail views in the active i18next language, not hardcoded English strings', async () => {
    await i18n.changeLanguage('de')
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeFlight({ id: 1 })]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()])
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)

    expect(await screen.findByText('Logbuch', { selector: 'h1' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Flüge' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Landungen' })).toBeInTheDocument()

    await user.click(screen.getByText('TA100'))
    expect(await screen.findByRole('button', { name: /Zurück zum Logbuch/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Flug löschen/ })).toBeInTheDocument()
    // The date is part of the quiet line under the flight's number now, not a field of its own: check a field that remains.
    expect(screen.getByText('Blockzeit')).toBeInTheDocument()
  })
})

describe('LogbookView in glass over the globe (docs glass-lists.md, step 3)', () => {
  const EGLL = { icao: 'EGLL', lat: 51.4706, lon: -0.4619 }
  const EGKK = { icao: 'EGKK', lat: 51.1481, lon: -0.1903 }
  const routeMap = {
    routes: [{ a: EGKK, b: EGLL, flights: 2, lastFlownUtc: '2026-02-01T12:00:00.000Z' }],
    skippedRoutes: 0
  }
  const flights = [makeFlight({ id: 1, flightNumber: 'TA100' }), makeFlight({ id: 2, flightNumber: 'TA200' })]

  it('puts the list in the glass column over the globe with every route flown', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue(flights),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookGetRouteMap: vi.fn().mockResolvedValue(routeMap)
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    const column = await screen.findByRole('region', { name: 'Logbook' })
    expect(column).toHaveClass('glass-panel')
    expect(within(column).getByText('TA100')).toBeInTheDocument()
    expect(within(column).getByRole('tab', { name: 'Flights' })).toBeInTheDocument()
    expect(await screen.findByTestId('route-globe')).toBeInTheDocument()
    expect(screen.getByTestId('list-count-card')).toBeInTheDocument()
  })

  it('has no globe and no count card with nothing flown', async () => {
    setWinglog()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await screen.findByRole('region', { name: 'Logbook' })
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Flights' })).toBeInTheDocument())
    expect(screen.queryByTestId('route-globe')).not.toBeInTheDocument()
    expect(screen.queryByTestId('list-count-card')).not.toBeInTheDocument()
  })

  it('still lists the flights, with no globe, when the routes cannot be read', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue(flights),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookGetRouteMap: vi.fn().mockRejectedValue(new Error('disk'))
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    expect(await screen.findByText('TA100')).toBeInTheDocument()
    expect(screen.queryByTestId('route-globe')).not.toBeInTheDocument()
  })

  it('widens the column to the page on Stats and drops the count card', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue(flights),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookGetRouteMap: vi.fn().mockResolvedValue(routeMap),
      logbookGetHomeStats: vi.fn().mockResolvedValue(EMPTY_HOME_STATS)
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await screen.findByText('TA100')
    const column = screen.getByTestId('list-column')
    expect(column).not.toHaveClass('right-4')
    await user.click(screen.getByRole('tab', { name: 'Stats' }))
    expect(screen.getByTestId('list-column')).toHaveClass('right-4')
    expect(screen.queryByTestId('list-count-card')).not.toBeInTheDocument()
  })

  it('marks the flight the pointer rests on once the rest is over, and not before', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue(flights),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookGetRouteMap: vi.fn().mockResolvedValue(routeMap)
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await screen.findByText('TA200')
    // The rows only follow the pointer once the route map is in.
    await waitFor(() =>
      expect(screen.getByText('TA200').closest('tr')).toHaveAttribute('data-turns-globe', 'true')
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const row = screen.getByText('TA200').closest('tr') as HTMLElement
      fireEvent.pointerEnter(row)
      act(() => vi.advanceTimersByTime(100))
      expect(row).toHaveAttribute('data-pinned', 'false')
      act(() => vi.advanceTimersByTime(60))
      expect(row).toHaveAttribute('data-pinned', 'true')
      expect(screen.getByText('TA100').closest('tr')).toHaveAttribute('data-pinned', 'false')
    } finally {
      vi.useRealTimers()
    }
  })

  it('draws the pinned flight bold only while its row is on screen: not on another tab', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue(flights),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookGetRouteMap: vi.fn().mockResolvedValue(routeMap)
    })
    const user = userEvent.setup()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await screen.findByText('TA200')
    await waitFor(() =>
      expect(screen.getByText('TA200').closest('tr')).toHaveAttribute('data-turns-globe', 'true')
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      fireEvent.pointerEnter(screen.getByText('TA200').closest('tr') as HTMLElement)
      act(() => vi.advanceTimersByTime(200))
    } finally {
      vi.useRealTimers()
    }
    expect(screen.getByTestId('route-globe')).toHaveAttribute('data-highlight', 'true')
    await user.click(screen.getByRole('tab', { name: 'Landings' }))
    expect(screen.getByTestId('route-globe')).toHaveAttribute('data-highlight', 'false')
    await user.click(screen.getByRole('tab', { name: 'Flights' }))
    expect(screen.getByTestId('route-globe')).toHaveAttribute('data-highlight', 'true')
  })

  it('opens a flight from the whole row, by a click or by Enter', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue(flights),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookGetRouteMap: vi.fn().mockResolvedValue(routeMap)
    })
    const user = userEvent.setup()
    const { unmount } = render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    await user.click(await screen.findByText('TA200'))
    expect(await screen.findByRole('button', { name: /Back/ })).toBeInTheDocument()
    unmount()

    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    const row = (await screen.findByText('TA100')).closest('tr') as HTMLElement
    row.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('button', { name: /Back/ })).toBeInTheDocument()
  })
})
