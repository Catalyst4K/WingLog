import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyProcedureSelection } from '@shared/procedure-selection'
import { EMPTY_BEYONDATC_STATE } from '@shared/beyondatc-state'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import i18n from './i18n'
import type {
  Aircraft,
  BeyondAtcState,
  DispatchOfp,
  Flight,
  FleetStats,
  GsxFirstLaunchResult,
  GsxRemoteMenuState,
  OnlineStatus,
  SimConnectionStatus,
  SimTelemetry,
  SyncStatus,
  TrackPoint,
  WingLogApi
} from '@shared/ipc'
import App from './App'
import { EMPTY_HOME_STATS, EMPTY_ROUTE_MAP } from './home/test-home-data'

// Unlike other renderer test files (which never render <Toaster>), App.tsx mounts the real
// one — it re-exports sonner's own Toaster component, so this mock must keep that intact
// (importOriginal) rather than replacing the whole module, or Toaster's own render throws.
vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('sonner')>()),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))

// Track and Logbook's flight-detail map both mount a real FlightMap, which constructs a
// real maplibre-gl map needing a canvas/WebGL context jsdom doesn't provide — same reason
// FlightMap.test.tsx mocks this module. App.test.tsx only needs the map to construct and
// tear down without throwing; it never asserts against the map itself (that's
// FlightMap.test.tsx's job), so this fake is deliberately minimal.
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

// Radix Select/Tabs reach for pointer-capture/scroll APIs jsdom doesn't implement — see
// every other renderer test file's identical setup.
beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
  // FlightMap's worker setup fetches a blob: URL — never actually reached in these tests
  // (mocked maplibre-gl has no worker of its own), but the module-level ensureWorkerReady()
  // promise still runs and awaits fetch(), so it must resolve rather than reject/hang.
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ blob: () => Promise.resolve(new Blob()) }))
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = vi.fn(() => 'blob:mock')
    }
  )
})

function makeAircraft(overrides: Partial<Aircraft> = {}): Aircraft {
  return {
    id: 1,
    registration: 'G-ABCD',
    icaoType: 'A320',
    operator: 'Test Air',
    operatorIata: 'TA',
    operatorIcao: 'TAX',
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
    arrIcao: 'EDDF',
    altnIcao: null,
    routeString: null,
    cruiseAltM: null,
    schedOutUtc: null,
    schedInUtc: null,
    actualOutUtc: '2026-01-01T10:00:00.000Z',
    actualOffUtc: null,
    actualOnUtc: null,
    actualInUtc: null,
    blockMinutes: 90,
    airMinutes: 80,
    fuelPlannedKg: null,
    fuelOutKg: null,
    fuelInKg: null,
    fuelBurnKg: null,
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

function makeStats(overrides: Partial<FleetStats> = {}): FleetStats {
  return {
    aircraftId: 1,
    registration: 'G-ABCD',
    totalHours: 12.5,
    totalCycles: 4,
    lastArrIcao: 'EGLL',
    lastFlightInUtc: '2026-01-01T12:00:00.000Z',
    ...overrides
  }
}

function makeOfp(overrides: Partial<DispatchOfp> = {}): DispatchOfp {
  return {
    ofpId: 'ofp-1',
    airac: null,
    aircraftIcaoType: 'A320',
    aircraftRegistration: 'G-ABCD',
    flightNumber: 'TA100',
    depIcao: 'EGLL',
    arrIcao: 'EDDF',
    altnIcao: 'EDDL',
    routeString: 'DCT',
    cruiseAltM: 10668,
    schedOutUtc: '2026-01-01T10:00:00.000Z',
    schedInUtc: '2026-01-01T12:00:00.000Z',
    fuelPlannedKg: 5000,
    pax: 150,
    cargoKg: 1000,
    zfwKg: 60000,
    towKg: 65000,
    ldwKg: 62000,
    costIndex: 25,
    waypoints: [],
    stepClimbs: [],
    ofpJson: '{}',
    matchedAircraftId: 1,
    simbriefIsCustom: false,
    simbriefInternalId: null,
    ...overrides
  }
}

function makeTrackPoint(overrides: Partial<TrackPoint> = {}): TrackPoint {
  return {
    id: 1,
    flightId: 1,
    tsUtc: '2026-01-01T00:00:00.000Z',
    latitude: 51.47,
    longitude: -0.45,
    altitudeM: 1000,
    pressureAltitudeM: null,
    altitudeAglM: 900,
    indicatedAirspeedMs: 100,
    machSpeed: 0.3,
    groundSpeedMs: 100,
    verticalSpeedMs: 0,
    headingTrueDeg: 270,
    pitchDeg: 2,
    bankDeg: 0,
    phase: 'cruise',
    onGround: false,
    fuelKg: 1000,
    gForce: 1,
    windSpeedMs: 5,
    windDirectionDeg: 270,
    resumeSegment: 0,
    simRate: 1,
    excludedReason: null,
    ...overrides
  }
}

function makeSyncStatus(overrides: Partial<SyncStatus> = {}): SyncStatus {
  return { loggedIn: false, email: null, syncing: false, lastSyncedAt: null, lastError: null, ...overrides }
}

/** Union of every channel any real child view calls on/near mount — App.tsx renders Fleet
 *  eagerly and every other tab is a real child too (per this app's own testing rule: mock
 *  only window.winglog, never a child component), so this has to satisfy whichever tab a
 *  given test navigates to, not just App.tsx's own direct calls. */
function createWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  return {
    // App.tsx itself
    settingsGetWeightUnit: vi.fn().mockResolvedValue('lb'),
    settingsGetAltitudeUnit: vi.fn().mockResolvedValue('ft'),
    settingsGetWindSpeedUnit: vi.fn().mockResolvedValue('kt'),
    settingsGetMapLanguage: vi.fn().mockResolvedValue('en'),
    settingsSetMapLanguage: vi.fn().mockResolvedValue(undefined),
    settingsGetAppLanguage: vi.fn().mockResolvedValue('system'),
    settingsSetAppLanguage: vi.fn().mockResolvedValue(undefined),
    settingsGetSystemLocale: vi.fn().mockResolvedValue('en-US'),
    settingsGetLandingDistanceUnit: vi.fn().mockResolvedValue('ft'),
    settingsGetFlightTimes: vi.fn().mockResolvedValue('utc'),
    settingsGetTheme: vi.fn().mockResolvedValue('system'),
    settingsSetTheme: vi.fn().mockResolvedValue(undefined),
    settingsGetBackground: vi.fn().mockResolvedValue('timeOfDay'),
    settingsSetBackground: vi.fn().mockResolvedValue(undefined),
    settingsSetWeightUnit: vi.fn().mockResolvedValue(undefined),
    settingsSetAltitudeUnit: vi.fn().mockResolvedValue(undefined),
    settingsSetWindSpeedUnit: vi.fn().mockResolvedValue(undefined),
    settingsSetLandingDistanceUnit: vi.fn().mockResolvedValue(undefined),
    settingsCheckGsxFirstLaunch: vi.fn().mockResolvedValue(null),
    trackingGetOrphanedFlight: vi.fn().mockResolvedValue(null),
    trackingResumeOrphaned: vi.fn().mockResolvedValue(undefined),
    trackingDiscardOrphaned: vi.fn().mockResolvedValue(undefined),
    dispatchGetInProgressFlight: vi.fn().mockResolvedValue(null),
    getSimConnectionStatus: vi
      .fn()
      .mockResolvedValue({ state: 'disconnected' } satisfies SimConnectionStatus),
    onSimConnectionStatus: vi.fn(() => () => {}),
    onSimTelemetry: vi.fn(() => () => {}),
    // FleetView (eager)
    fleetAirlines: vi.fn().mockResolvedValue([]),
    aircraftList: vi.fn().mockResolvedValue([]),
    fleetListLastParked: vi.fn().mockResolvedValue([]),
    logbookFleetStats: vi.fn().mockResolvedValue([]),
    aircraftCreate: vi.fn(),
    aircraftUpdate: vi.fn(),
    aircraftDelete: vi.fn().mockResolvedValue(undefined),
    aircraftReplace: vi.fn().mockResolvedValue(undefined),
    fleetListLandings: vi.fn().mockResolvedValue([]),
    fleetListFlights: vi.fn().mockResolvedValue([]),
    dispatchOpenSimBriefAirframes: vi.fn().mockResolvedValue(undefined),
    simbriefAirframesForType: vi.fn().mockResolvedValue([]),
    simbriefCreateCustomAirframe: vi.fn().mockResolvedValue(null),
    aircraftLookupByRegistration: vi.fn().mockResolvedValue(null),
    airlineFindByIcao: vi.fn().mockResolvedValue(undefined),
    aircraftTypeSearch: vi.fn().mockResolvedValue([]),
    airlineSearch: vi.fn().mockResolvedValue([]),
    airportSearch: vi.fn().mockResolvedValue([]),
    airportPositions: vi.fn().mockResolvedValue([]),
    // DispatchView (lazy)
    dispatchGenerationAvailable: vi.fn().mockResolvedValue(true),
    flightList: vi.fn().mockResolvedValue([]),
    dispatchOpenSimBrief: vi.fn().mockResolvedValue(undefined),
    dispatchGenerateOfp: vi.fn().mockResolvedValue(makeOfp()),
    dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()),
    trackingGetActive: vi.fn().mockResolvedValue(null),
    dispatchOpenOfpPdf: vi.fn().mockResolvedValue(true),
    flightCreate: vi.fn().mockResolvedValue(makeFlight()),
    weatherGetMetars: vi.fn().mockResolvedValue([]),
    navdataGetStatus: vi.fn().mockResolvedValue({
      source: 'default',
      cycle: null,
      revision: null,
      validTo: null,
      calendarCycle: '2611',
      state: 'default'
    }),
    navdataRefreshAirport: vi.fn().mockResolvedValue(undefined),
    navdataHasAirport: vi.fn().mockResolvedValue(false),
    navdataListRunways: vi.fn().mockResolvedValue([]),
    navdataListSids: vi.fn().mockResolvedValue([]),
    navdataListStars: vi.fn().mockResolvedValue([]),
    navdataListApproaches: vi.fn().mockResolvedValue([]),
    navdataGetProcedureWaypoints: vi.fn().mockResolvedValue([]),
    navdataRefreshTaxiNetwork: vi.fn().mockResolvedValue(undefined),
    navdataHasTaxiNetwork: vi.fn().mockResolvedValue(false),
    navdataGetTaxiNetwork: vi.fn().mockResolvedValue([]),
    // TrackView (lazy)
    trackPointList: vi.fn().mockResolvedValue([]),
    trackEstimateGet: vi.fn().mockResolvedValue([]),
    onTrackingPoint: vi.fn(() => () => {}),
    onProcedureSelection: vi.fn(() => () => {}),
    getPlannedRoute: vi.fn().mockResolvedValue(null),
    onPlannedRoute: vi.fn(() => () => {}),
    trackingGetProcedureSelection: vi.fn().mockResolvedValue(null),
    onTrackingPointsUpdated: vi.fn(() => () => {}),
    trackingStart: vi.fn().mockResolvedValue(undefined),
    trackingStop: vi.fn().mockResolvedValue(undefined),
    trackingFinish: vi.fn().mockResolvedValue(undefined),
    flightCancel: vi.fn().mockResolvedValue(undefined),
    trackingSetDestination: vi.fn().mockResolvedValue(undefined),
    trackingSetDeparture: vi.fn().mockResolvedValue(undefined),
    trackingSetProcedureSelection: vi.fn().mockResolvedValue(undefined),
    // LogbookView (lazy)
    logbookListCompletedFlights: vi.fn().mockResolvedValue([]),
    logbookGetFlight: vi.fn().mockResolvedValue(null),
    logbookGetStats: vi.fn().mockResolvedValue({ totalFlights: 0, totalBlockMinutes: 0, totalNm: 0 }),
    logbookListFlightScores: vi.fn().mockResolvedValue([]),
    logbookListLandings: vi.fn().mockResolvedValue([]),
    logbookListAllLandings: vi.fn().mockResolvedValue([]),
    logbookGreatCircleRoute: vi.fn().mockResolvedValue(null),
    logbookListInvoices: vi.fn().mockResolvedValue([]),
    // SettingsView (lazy)
    settingsGetSimbriefUsername: vi.fn().mockResolvedValue(null),
    dispatchSimbriefLoginStatus: vi.fn().mockResolvedValue(false),
    dispatchLoginSimbrief: vi.fn().mockResolvedValue(undefined),
    dispatchFetchSimbriefUsername: vi.fn().mockResolvedValue(null),
    dispatchLogoutSimbrief: vi.fn().mockResolvedValue(undefined),
    settingsGetGsx: vi.fn().mockResolvedValue({ enabled: false, folderPath: null, displayCurrency: 'USD' }),
    settingsGetTracking: vi.fn().mockResolvedValue({ autoStart: true, autoFinish: true }),
    settingsSetTracking: vi.fn().mockResolvedValue(undefined),
    settingsSetGsx: vi.fn().mockResolvedValue(undefined),
    gsxBrowseFolder: vi.fn().mockResolvedValue(null),
    settingsGetGsxRemote: vi.fn().mockResolvedValue({ enabled: false, host: 'localhost', port: null }),
    settingsSetGsxRemote: vi.fn().mockResolvedValue(undefined),
    gsxRemoteGetStatus: vi.fn().mockResolvedValue({ state: 'disconnected', lastError: null }),
    onGsxRemoteStatus: vi.fn(() => () => {}),
    gsxRemoteGetServices: vi.fn().mockResolvedValue([]),
    onGsxRemoteServices: vi.fn(() => () => {}),
    gsxRemoteGetGateInfo: vi.fn().mockResolvedValue(null),
    onGsxRemoteGate: vi.fn(() => () => {}),
    gsxRemoteGetMenu: vi.fn().mockResolvedValue({
      menuShown: false,
      title: '',
      header: '',
      subtitle: '',
      entries: [],
      icons: [],
      disabled: [],
      layout: ''
    }),
    onGsxRemoteMenu: vi.fn(() => () => {}),
    gsxRemoteGetPrompt: vi.fn().mockResolvedValue(null),
    onGsxRemotePrompt: vi.fn(() => () => {}),
    gsxRemoteGetCommandBar: vi
      .fn()
      .mockResolvedValue({ commands: [], simbrief: null, simbriefIconUri: null }),
    onGsxRemoteCommandBar: vi.fn(() => () => {}),
    gsxRoutineGet: vi.fn().mockResolvedValue(null),
    onGsxRoutine: vi.fn(() => () => {}),
    gsxRoutinesList: vi.fn().mockResolvedValue([]),
    gsxRemotePickMenu: vi.fn().mockResolvedValue(undefined),
    gsxRemoteToggleMenu: vi.fn().mockResolvedValue(undefined),
    gsxRemoteSubmitPrompt: vi.fn().mockResolvedValue(undefined),
    gsxRemoteCancelPrompt: vi.fn().mockResolvedValue(undefined),
    gsxRemoteRunCommand: vi.fn().mockResolvedValue(undefined),
    settingsGetBeyondAtc: vi.fn().mockResolvedValue({ enabled: false, host: 'localhost' }),
    settingsGetOnlineNetwork: vi.fn().mockResolvedValue({
      network: null,
      vatsimCid: null,
      ivaoVid: null,
      keepBeyondAtcOnline: false,
      simTrafficButton: true
    }),
    settingsSetBeyondAtc: vi.fn().mockResolvedValue(undefined),
    beyondAtcGetStatus: vi.fn().mockResolvedValue({ state: 'disconnected', lastError: null }),
    onBeyondAtcStatus: vi.fn(() => () => {}),
    beyondAtcGetState: vi.fn().mockResolvedValue(EMPTY_BEYONDATC_STATE),
    onBeyondAtcState: vi.fn(() => () => {}),
    beyondAtcGetStepClimb: vi.fn().mockResolvedValue({
      enabled: false,
      nextStep: null,
      pendingAltitudeFt: null,
      waitingForClimbFt: null,
      pastTopOfDescent: false,
      last: null
    }),
    onBeyondAtcStepClimb: vi.fn(() => () => {}),
    beyondAtcGetArrival: vi.fn().mockResolvedValue(null),
    onBeyondAtcArrival: vi.fn(() => () => {}),
    beyondAtcSetStepClimb: vi.fn().mockResolvedValue(undefined),
    beyondAtcGetTranscript: vi.fn().mockResolvedValue([]),
    onBeyondAtcTranscript: vi.fn(() => () => {}),
    beyondAtcSetAction: vi.fn().mockResolvedValue(undefined),
    beyondAtcSetFrequency: vi.fn().mockResolvedValue(undefined),
    beyondAtcSetFrequencyCom2: vi.fn().mockResolvedValue(undefined),
    syncStatus: vi.fn().mockResolvedValue(makeSyncStatus()),
    authLogin: vi.fn().mockResolvedValue(makeSyncStatus()),
    authSignup: vi.fn().mockResolvedValue(makeSyncStatus()),
    authLogout: vi.fn().mockResolvedValue(makeSyncStatus()),
    syncNow: vi.fn().mockResolvedValue(makeSyncStatus()),
    logbookImportCsv: vi.fn().mockResolvedValue(null),
    aircraftImport: vi.fn().mockResolvedValue(null),
    aircraftExport: vi.fn().mockResolvedValue(false),
    appGetVersion: vi.fn().mockResolvedValue({ version: '1.0.0', commit: null }),
    appGetCapabilities: vi.fn().mockResolvedValue({ runMode: 'host', canHostSim: true, multiDevice: false }),
    appTakeOpenConnectOnStart: vi.fn().mockResolvedValue(false),
    appGetStartPage: vi.fn().mockResolvedValue('home'),
    logbookGetRouteMap: vi.fn().mockResolvedValue(EMPTY_ROUTE_MAP),
    logbookGetHomeStats: vi.fn().mockResolvedValue(EMPTY_HOME_STATS),
    logbookGetSuggestions: vi.fn().mockResolvedValue({ from: null, fromPosition: null, suggestions: [] }),
    settingsGetUpdates: vi.fn().mockResolvedValue({ checkEnabled: true }),
    settingsSetUpdates: vi.fn().mockResolvedValue(undefined),
    settingsGetWindow: vi.fn().mockResolvedValue({ minimizeToTray: false, trayAvailable: true }),
    settingsSetWindow: vi.fn().mockResolvedValue(undefined),
    updatesGetStatus: vi.fn().mockResolvedValue({
      state: 'idle',
      currentVersion: '1.0.0',
      latest: null,
      checkedAt: null,
      skippedVersion: null
    }),
    onUpdateStatus: vi.fn().mockReturnValue(() => {}),
    lanGetStatus: vi.fn().mockResolvedValue({
      settings: { enabled: false, port: 8765 },
      listening: false,
      url: null,
      problem: null,
      connections: 0,
      pairing: null,
      devices: []
    }),
    onCloseConfirmRequested: vi.fn().mockReturnValue(() => {}),
    closeConfirmAnswer: vi.fn().mockResolvedValue(undefined),
    getStorageStatus: vi.fn().mockResolvedValue({ freeBytes: null, level: 'ok', saveFailing: false }),
    onStorageStatus: vi.fn().mockReturnValue(() => {}),
    updatesCheckNow: vi.fn().mockResolvedValue({
      state: 'upToDate',
      currentVersion: '1.0.0',
      latest: null,
      checkedAt: null,
      skippedVersion: null
    }),
    updatesSkipVersion: vi.fn().mockResolvedValue(undefined),
    updatesOpenRelease: vi.fn().mockResolvedValue(undefined),
    setupGetState: vi.fn().mockResolvedValue({ show: false, whatsNew: false }),
    setupGetContext: vi
      .fn()
      .mockResolvedValue({ gsxFolderFound: false, gsxFolderPath: null, beyondAtcRunning: false }),
    setupComplete: vi.fn().mockResolvedValue(undefined),
    appOpenManual: vi.fn().mockResolvedValue(true),
    appOpenGithub: vi.fn().mockResolvedValue(undefined),
    ...overrides
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any
}

function setWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  const api = createWinglog(overrides)
  window.winglog = api
  return api
}

beforeEach(() => {
  setWinglog()
  document.documentElement.classList.remove('dark')
  // jsdom has no real matchMedia — App.tsx's theme-resolution effect calls it unconditionally
  // on every mount, regardless of which theme test actually cares about.
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  )
})

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  // Re-stub the globals beforeAll set once (afterEach's unstubAllGlobals above clears them
  // for every test after the first) — cheaper than moving them into a per-test beforeEach.
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ blob: () => Promise.resolve(new Blob()) }))
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = vi.fn(() => 'blob:mock')
    }
  )
})

async function clickTab(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(screen.getByRole('tab', { name }))
}

describe('App', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('renders its tabs and connection badge in the active i18next language, not a hardcoded English string', async () => {
    // FleetView (the default tab) isn't itself translated yet — this only asserts App.tsx's
    // own strings, not the still-English view it renders alongside them. The persisted
    // language must be mocked as 'de' explicitly too, or App.tsx's own mount effect
    // resolves 'system' back to English (the default mock) and clobbers this.
    setWinglog({
      settingsGetAppLanguage: vi.fn().mockResolvedValue('de'),
      settingsGetGsxRemote: vi.fn().mockResolvedValue({ enabled: true, host: 'localhost', port: 8744 }),
      settingsGetBeyondAtc: vi.fn().mockResolvedValue({ enabled: true, host: 'localhost' })
    })
    await i18n.changeLanguage('de')
    render(<App />)
    for (const name of [
      'Flotte',
      'Flugplanung',
      'Flugverfolgung',
      'Bodendienste',
      'BeyondATC',
      'Logbuch',
      'Einstellungen'
    ]) {
      expect(await screen.findByRole('tab', { name })).toBeInTheDocument()
    }
    expect(screen.getByText('SimConnect: getrennt')).toBeInTheDocument()
  })

  it('opens on Home, first of every enabled tab, with the SimConnect badge', async () => {
    setWinglog({
      settingsGetGsxRemote: vi.fn().mockResolvedValue({ enabled: true, host: 'localhost', port: 8744 }),
      settingsGetBeyondAtc: vi.fn().mockResolvedValue({ enabled: true, host: 'localhost' })
    })
    render(<App />)
    expect(await screen.findByText('Home', { selector: 'h1' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Home',
      'Fleet',
      'Schedule',
      'Dispatch',
      'Track',
      'Ground services',
      'BeyondATC',
      'Logbook',
      'Settings'
    ])
    for (const name of [
      'Fleet',
      'Dispatch',
      'Track',
      'Ground services',
      'BeyondATC',
      'Logbook',
      'Settings'
    ]) {
      expect(screen.getByRole('tab', { name })).toBeInTheDocument()
    }
    expect(screen.getByText('Sim: disconnected')).toBeInTheDocument()
  })

  it('shows the update banner under the header, clear of the window’s buttons', async () => {
    setWinglog({
      updatesGetStatus: vi.fn().mockResolvedValue({
        state: 'available',
        currentVersion: '1.0.0',
        latest: { version: '99.0.0', notes: '', url: 'https://example.com', publishedAt: null },
        checkedAt: null,
        skippedVersion: null,
        install: { supported: false }
      })
    })
    render(<App />)
    const banner = await screen.findByText('WingLog 99.0.0 is available.')
    const header = screen.getByRole('tablist').closest('header')!
    expect(header.compareDocumentPosition(banner)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it("opens the Logbook's Stats tab from Home's totals", async () => {
    setWinglog()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    await userEvent.click(await screen.findByRole('button', { name: /flights/ }))
    expect(
      await screen.findByRole('tab', { name: 'Stats', selected: true }, { timeout: 10_000 })
    ).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Logbook' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('Records and charts start with your first flight.')).toBeInTheDocument()
  })

  it('opens Settings → Devices at start when the last run chose to use another PC’s sim', async () => {
    setWinglog({ appTakeOpenConnectOnStart: vi.fn().mockResolvedValue(true) })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Devices' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true')
  })

  it('opens on Track while a flight is planned or in progress', async () => {
    setWinglog({ appGetStartPage: vi.fn().mockResolvedValue('track') })
    render(<App />)
    expect(await screen.findByText('Track', { selector: 'h1' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Track' })).toHaveAttribute('aria-selected', 'true')
  })

  it('does not pull the user back to Track from a page they have already gone to', async () => {
    let answer: (page: 'home' | 'track') => void = () => {}
    setWinglog({
      appGetStartPage: vi.fn(() => new Promise<'home' | 'track'>((resolve) => (answer = resolve)))
    })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    await clickTab(user, 'Logbook')
    await act(async () => answer('track'))
    expect(screen.getByRole('tab', { name: 'Logbook' })).toHaveAttribute('aria-selected', 'true')
  })

  it('stays on its first page when the main process cannot say where to open', async () => {
    setWinglog({ appGetStartPage: vi.fn().mockRejectedValue(new Error('no answer')) })
    render(<App />)
    expect(await screen.findByText('Home', { selector: 'h1' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
  })

  it('hides the GSX Remote Control and BeyondATC tabs until their settings are enabled', async () => {
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    expect(screen.queryByRole('tab', { name: 'Ground services' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'BeyondATC' })).not.toBeInTheDocument()
  })

  it('navigates to every other tab, lazily loading its real view', async () => {
    setWinglog({
      settingsGetGsxRemote: vi.fn().mockResolvedValue({ enabled: true, host: 'localhost', port: 8744 }),
      settingsGetBeyondAtc: vi.fn().mockResolvedValue({ enabled: true, host: 'localhost' })
    })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })

    // A generous timeout here, not the default ~1s — each of these is a genuine dynamic
    // `import()` (React.lazy) resolving through Suspense for the first time, which is
    // slow under the full test suite's parallel load even though it's instant alone.
    const lazyTimeout = { timeout: 10000 }

    await clickTab(user, 'Dispatch')
    expect(await screen.findByText('Dispatch', { selector: 'h1' }, lazyTimeout)).toBeInTheDocument()

    await clickTab(user, 'Track')
    expect(await screen.findByText('Track', { selector: 'h1' }, lazyTimeout)).toBeInTheDocument()

    await clickTab(user, 'Ground services')
    const ground = await screen.findByText('Ground services', { selector: 'h1' }, lazyTimeout)
    const apron = ground.closest('[data-full-bleed]')
    expect(apron?.parentElement).toHaveClass('has-[>[data-full-bleed]]:p-0')

    await clickTab(user, 'BeyondATC')
    expect(await screen.findByText('BeyondATC', { selector: 'h1' }, lazyTimeout)).toBeInTheDocument()

    await clickTab(user, 'Logbook')
    expect(await screen.findByText('Logbook', { selector: 'h1' }, lazyTimeout)).toBeInTheDocument()

    await clickTab(user, 'Settings')
    expect(await screen.findByText('Settings', { selector: 'h1' }, lazyTimeout)).toBeInTheDocument()

    await clickTab(user, 'Fleet')
    expect(await screen.findByText('Fleet', { selector: 'h1' }, lazyTimeout)).toBeInTheDocument()
  }, 15000)

  it('shows the online badge in the header on every page while the pilot is online, and drops it when they go offline', async () => {
    const listeners = new Set<(status: OnlineStatus) => void>()
    setWinglog({
      getOnlineStatus: vi.fn().mockResolvedValue({
        network: 'vatsim',
        state: 'online',
        callsign: 'BAW1',
        filedPlan: null,
        hidesBeyondAtc: true
      }),
      // Every screen piece that reads the status subscribes: each one is told.
      onOnlineStatus: vi.fn((listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      })
    })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    expect(await screen.findByText('VATSIM · BAW1')).toBeInTheDocument()

    await clickTab(user, 'Logbook')
    await screen.findByText('Logbook', { selector: 'h1' }, { timeout: 10000 })
    expect(screen.getByText('VATSIM · BAW1')).toBeInTheDocument()

    act(() => {
      for (const listener of listeners) {
        listener({
          network: 'vatsim',
          state: 'offline',
          callsign: null,
          filedPlan: null,
          hidesBeyondAtc: false
        })
      }
    })
    expect(screen.queryByText('VATSIM · BAW1')).not.toBeInTheDocument()
  })

  it('reflects a live SimConnect status push, and clears telemetry once disconnected', async () => {
    let statusListener: ((status: SimConnectionStatus) => void) | undefined
    let telemetryListener: ((t: SimTelemetry) => void) | undefined
    setWinglog({
      onSimConnectionStatus: vi.fn((listener) => {
        statusListener = listener
        return () => {}
      }),
      onSimTelemetry: vi.fn((listener) => {
        telemetryListener = listener
        return () => {}
      }),
      // The map overlay only reads live telemetry once tracking has started
      // (docs/plans/beta-ui-polish.md item 1), so this needs an active flight.
      trackingGetActive: vi.fn().mockResolvedValue({ flightId: 1, phase: 'cruise' })
    })
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })

    statusListener?.({ state: 'connecting' })
    expect(await screen.findByText('Sim: connecting')).toBeInTheDocument()

    statusListener?.({ state: 'connected', simConnectVersion: '12.2' })
    expect(await screen.findByText('Sim: connected')).toBeInTheDocument()
    expect(screen.getByTitle('Sim connected')).toBeInTheDocument()

    // Telemetry only matters visibly once Track is open (its map overlay reads it) — confirm
    // it clears there rather than staying frozen once the sim disconnects.
    telemetryListener?.({ indicatedAirspeedMs: 100 } as SimTelemetry)
    const user = userEvent.setup()
    await clickTab(user, 'Track')
    await screen.findByText(/Speed: 194 kt/)

    statusListener?.({ state: 'disconnected' })
    expect(await screen.findByText('Sim: disconnected')).toBeInTheDocument()
    expect(await screen.findByText(/Speed: N\/A/)).toBeInTheDocument()
  })

  it('loads persisted unit and theme settings once on mount', async () => {
    setWinglog({ settingsGetTheme: vi.fn().mockResolvedValue('dark') })
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    await waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(true))
  })

  it('reads the units again when a sync has changed the data, as a second computer’s first sync after pairing does', async () => {
    const listeners: (() => void)[] = []
    const weightUnit = vi.fn().mockResolvedValue('lb')
    setWinglog({
      settingsGetWeightUnit: weightUnit,
      onDataChanged: vi.fn((listener: () => void) => {
        listeners.push(listener)
        return () => {}
      })
    })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    await clickTab(user, 'Settings')
    await screen.findByText('Units')
    expect(screen.getByRole('button', { name: 'lb' })).toHaveAttribute('aria-pressed', 'true')
    weightUnit.mockResolvedValue('kg')
    act(() => listeners.forEach((listener) => listener()))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'kg' })).toHaveAttribute('aria-pressed', 'true')
    )
  })

  it('persists every unit change from Settings, and threads the new value back to every view', async () => {
    const winglog = setWinglog()
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })

    await clickTab(user, 'Settings')
    await screen.findByText('Units')

    await user.click(screen.getByRole('button', { name: 'lb' }))
    expect(winglog.settingsSetWeightUnit).toHaveBeenCalledWith('lb')

    const altitudeRow = screen.getByRole('group', { name: 'OFP altitudes' })
    await user.click(within(altitudeRow).getByRole('button', { name: 'Meters' }))
    expect(winglog.settingsSetAltitudeUnit).toHaveBeenCalledWith('m')

    await user.click(screen.getByRole('button', { name: 'm/s' }))
    expect(winglog.settingsSetWindSpeedUnit).toHaveBeenCalledWith('mps')

    const landingRow = screen.getByRole('group', { name: 'Landing distances' })
    await user.click(within(landingRow).getByRole('button', { name: 'Meters' }))
    expect(winglog.settingsSetLandingDistanceUnit).toHaveBeenCalledWith('m')

    await user.click(screen.getByRole('button', { name: 'Dark' }))
    expect(winglog.settingsSetTheme).toHaveBeenCalledWith('dark')
    await waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(true))
  })

  it('puts the sky under the page, and the Background setting in Settings saves and changes it', async () => {
    const winglog = setWinglog({ settingsGetBackground: vi.fn().mockResolvedValue('timeOfDay') })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    const sky = screen.getByTestId('sky-ground')
    expect(sky).toHaveAttribute('aria-hidden', 'true')
    expect(winglog.settingsGetBackground).toHaveBeenCalled()

    await clickTab(user, 'Settings')
    const group = await screen.findByRole('group', { name: 'Background' })
    expect(within(group).getByRole('button', { name: 'Time of day', pressed: true })).toBeInTheDocument()
    await user.click(within(group).getByRole('button', { name: 'Plain' }))
    expect(winglog.settingsSetBackground).toHaveBeenCalledWith('plain')
    expect(within(group).getByRole('button', { name: 'Plain', pressed: true })).toBeInTheDocument()
  })

  it('reads a stored Plain background on start', async () => {
    setWinglog({ settingsGetBackground: vi.fn().mockResolvedValue('plain') })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    await clickTab(user, 'Settings')
    const group = await screen.findByRole('group', { name: 'Background' })
    expect(within(group).getByRole('button', { name: 'Plain', pressed: true })).toBeInTheDocument()
  })

  it('gives the sky the dark palette once the theme is dark', async () => {
    setWinglog({
      settingsGetTheme: vi.fn().mockResolvedValue('dark'),
      settingsGetBackground: vi.fn().mockResolvedValue('plain')
    })
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    // Plain in dark is the 22:00 dark sky: top #070C16.
    await waitFor(() => expect(screen.getByTestId('sky-ground').style.background).toContain('rgb(7, 12, 22)'))
  })

  it('follows an OS scheme change while the theme is "system"', async () => {
    let changeListener: (() => void) | undefined
    let matches = false
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        get matches() {
          return matches
        },
        addEventListener: (_event: string, cb: () => void) => {
          changeListener = cb
        },
        removeEventListener: vi.fn()
      })
    )
    setWinglog({ settingsGetTheme: vi.fn().mockResolvedValue('system') })
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    expect(document.documentElement.classList.contains('dark')).toBe(false)

    matches = true
    changeListener?.()
    await waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(true))
  })

  it('shows the resume-tracking prompt for a genuinely active orphaned flight, and resumes it', async () => {
    const orphan = makeFlight({ id: 5, status: 'active', flightNumber: 'BAW31' })
    const winglog = setWinglog({ trackingGetOrphanedFlight: vi.fn().mockResolvedValue(orphan) })
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByText('Resume tracking?')).toBeInTheDocument()
    expect(screen.getByText(/WingLog closed while BAW31 was being tracked/)).toBeInTheDocument()
    // Discard deletes the flight: it is red and on the left, and Resume (not Discard) has focus, so Enter can't delete it.
    const buttons = within(screen.getByRole('alertdialog')).getAllByRole('button')
    expect(buttons[0]).toHaveTextContent('Discard')
    expect(buttons[0]).toHaveClass('text-destructive')
    expect(screen.getByRole('button', { name: 'Resume tracking' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Resume tracking' }))
    expect(winglog.trackingResumeOrphaned).toHaveBeenCalledWith(5)
    expect(await screen.findByText('Track', { selector: 'h1' })).toBeInTheDocument()
    expect(screen.queryByText('Resume tracking?')).not.toBeInTheDocument()
  })

  it('shows the continue-flight prompt for a merely planned orphaned flight, and discards it', async () => {
    const orphan = makeFlight({
      id: 6,
      status: 'planned',
      flightNumber: null,
      depIcao: 'EGLL',
      arrIcao: 'KJFK'
    })
    const winglog = setWinglog({ trackingGetOrphanedFlight: vi.fn().mockResolvedValue(orphan) })
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByText('Continue this flight?')).toBeInTheDocument()
    expect(screen.getByText(/EGLL → KJFK already planned but not yet started/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Discard flight' }))
    expect(winglog.trackingDiscardOrphaned).toHaveBeenCalledWith(6)
    await waitFor(() => expect(screen.queryByText('Continue this flight?')).not.toBeInTheDocument())
  })

  it('opens on Track for a flight left planned, and goes back to Home when it is discarded', async () => {
    const orphan = makeFlight({ id: 6, status: 'planned' })
    setWinglog({
      trackingGetOrphanedFlight: vi.fn().mockResolvedValue(orphan),
      appGetStartPage: vi.fn().mockResolvedValue('track')
    })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Continue this flight?')
    expect(await screen.findByText('Track', { selector: 'h1' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Discard flight' }))
    expect(await screen.findByText('Home', { selector: 'h1' })).toBeInTheDocument()
  })

  it('clears a matching in-progress Dispatch view when its orphaned flight is discarded', async () => {
    const ofp = makeOfp({ ofpId: 'ofp-42' })
    const orphan = makeFlight({ id: 7, status: 'planned', ofpId: 'ofp-42' })
    const winglog = setWinglog({
      trackingGetOrphanedFlight: vi.fn().mockResolvedValue(orphan),
      dispatchGetInProgressFlight: vi.fn().mockResolvedValue({ flight: orphan, ofp })
    })
    const user = userEvent.setup()
    render(<App />)
    // The orphaned-flight prompt is a real modal — Radix aria-hides the tab bar underneath
    // it while it's open, so the tab bar genuinely can't be interacted with yet, matching
    // real usage (the user must resolve the prompt before doing anything else).
    await screen.findByText('Continue this flight?')

    await user.click(screen.getByRole('button', { name: 'Discard flight' }))
    await waitFor(() => expect(winglog.trackingDiscardOrphaned).toHaveBeenCalledWith(7))
    await waitFor(() => expect(screen.queryByText('Continue this flight?')).not.toBeInTheDocument())

    await clickTab(user, 'Dispatch')
    expect(
      screen.queryByText(`${ofp.flightNumber}: ${ofp.depIcao} → ${ofp.arrIcao} (altn ${ofp.altnIcao})`)
    ).not.toBeInTheDocument()
  })

  it('restores Dispatch’s own view of an in-progress flight after a restart', async () => {
    const ofp = makeOfp()
    const inProgress = makeFlight({ status: 'planned', ofpId: ofp.ofpId })
    setWinglog({ dispatchGetInProgressFlight: vi.fn().mockResolvedValue({ flight: inProgress, ofp }) })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })

    await clickTab(user, 'Dispatch')
    expect(
      await screen.findByRole('heading', { name: `${ofp.flightNumber} · ${ofp.depIcao} → ${ofp.arrIcao}` })
    ).toBeInTheDocument()
  })

  it('clears Dispatch’s OFP/route once tracking auto-completes, even if Track was never opened', async () => {
    // Real bug: a flight auto-completing via shutdown detection only cleared
    // Dispatch's stale OFP/route through TrackView's own onTrackingPoint subscription — which
    // only exists while Track is actually mounted. Staying on Dispatch (or any other tab) the
    // whole flight, as a pilot who isn't watching the map usually would, left it showing the
    // finished flight's info forever. This never visits Track at all.
    const ofp = makeOfp()
    const inProgress = makeFlight({ status: 'active', ofpId: ofp.ofpId })
    let pointListener: ((point: TrackPoint) => void) | undefined
    setWinglog({
      dispatchGetInProgressFlight: vi.fn().mockResolvedValue({ flight: inProgress, ofp }),
      onTrackingPoint: vi.fn((listener) => {
        pointListener = listener
        return () => {}
      })
    })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })

    await clickTab(user, 'Dispatch')
    expect(
      await screen.findByRole('heading', { name: `${ofp.flightNumber} · ${ofp.depIcao} → ${ofp.arrIcao}` })
    ).toBeInTheDocument()

    pointListener?.(makeTrackPoint({ phase: 'shutdown', flightId: inProgress.id }))

    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: `${ofp.flightNumber} · ${ofp.depIcao} → ${ofp.arrIcao}` })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.queryByText(`${ofp.flightNumber}: ${ofp.depIcao} → ${ofp.arrIcao} (altn ${ofp.altnIcao})`)
    ).not.toBeInTheDocument()
  })

  it('keeps a lifted OFP alive across a Dispatch -> Track -> Dispatch round trip', async () => {
    setWinglog({ dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()) })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })

    await clickTab(user, 'Dispatch')
    await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
    await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })

    await clickTab(user, 'Track')
    // Track's own live-route preview draws the same OFP's route — its Procedures button
    // only appears once an OFP/flight is available to preview.
    expect(await screen.findByRole('button', { name: 'Change procedures' })).toBeInTheDocument()

    await clickTab(user, 'Dispatch')
    expect(await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })).toBeInTheDocument()
  })

  it('keeps Track on the flying flight’s procedures when the next leg’s plan is fetched', async () => {
    const flying = makeFlight({ status: 'active', ofpId: 'ofp-1', selectedSidIdent: 'CPT3F' })
    const next = makeOfp({
      ofpId: 'ofp-2',
      flightNumber: 'TA101',
      ofpJson: JSON.stringify({ general: { sid_ident: 'NEXT1A' } })
    })
    setWinglog({
      dispatchGetInProgressFlight: vi.fn().mockResolvedValue({ flight: flying, ofp: makeOfp() }),
      flightList: vi.fn().mockResolvedValue([flying]),
      trackingGetActive: vi.fn().mockResolvedValue({ flightId: flying.id }),
      dispatchFetchOfp: vi.fn().mockResolvedValue(next)
    })
    const user = userEvent.setup()
    render(<App />)
    await clickTab(user, 'Dispatch')
    await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })
    await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
    await screen.findByRole('heading', { name: 'TA101 · EGLL → EDDF' })

    await clickTab(user, 'Track')

    expect(await screen.findByText('CPT3F')).toBeInTheDocument()
    expect(screen.queryByText('NEXT1A')).not.toBeInTheDocument()
  })

  it('shows a success toast when GSX is auto-enabled on first launch, and an info toast when it is not', async () => {
    setWinglog({
      settingsCheckGsxFirstLaunch: vi.fn().mockResolvedValue({ found: true } satisfies GsxFirstLaunchResult)
    })
    render(<App />)
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'GSX ground-service tracking enabled — receipts folder found automatically.'
      )
    )
  })

  it('shows an info toast when GSX is not found on first launch', async () => {
    setWinglog({
      settingsCheckGsxFirstLaunch: vi.fn().mockResolvedValue({ found: false } satisfies GsxFirstLaunchResult)
    })
    render(<App />)
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        'GSX ground-service tracking is off — enable it in Settings if you use GSX.'
      )
    )
  })

  it('does not toast at all on every ordinary launch after the first', async () => {
    setWinglog({ settingsCheckGsxFirstLaunch: vi.fn().mockResolvedValue(null) })
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.info).not.toHaveBeenCalled()
  })

  describe('first-launch setup (first-launch-setup.md)', () => {
    it('opens on a new install, without the separate GSX toast, and closing it marks it done', async () => {
      const setupComplete = vi.fn().mockResolvedValue(undefined)
      setWinglog({
        setupGetState: vi.fn().mockResolvedValue({ show: true, whatsNew: false }),
        setupComplete,
        settingsCheckGsxFirstLaunch: vi.fn().mockResolvedValue({ found: true } satisfies GsxFirstLaunchResult)
      })
      const user = userEvent.setup()
      render(<App />)
      expect(await screen.findByRole('dialog', { name: 'Welcome to WingLog' })).toBeInTheDocument()
      await waitFor(() => expect(window.winglog.settingsCheckGsxFirstLaunch).toHaveBeenCalled())
      expect(toast.success).not.toHaveBeenCalled()

      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(setupComplete).toHaveBeenCalled()
    })

    it("gives an existing user a one-off what's-new note instead", async () => {
      setWinglog({ setupGetState: vi.fn().mockResolvedValue({ show: false, whatsNew: true }) })
      render(<App />)
      await waitFor(() =>
        expect(toast.info).toHaveBeenCalledWith('New in WingLog 2.0', {
          description:
            'Home, your own airlines and the Schedule. The full list is in Settings → About and updates.',
          duration: 15_000
        })
      )
      expect(toast.info).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('reopens from Settings → About → Run setup again', async () => {
      setWinglog()
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await clickTab(user, 'Settings')
      // Settings is lazy-loaded; the first load in a cold test worker can take a while.
      await screen.findByText('Units', undefined, { timeout: 10_000 })
      await user.click(screen.getByRole('tab', { name: 'About and updates' }))
      await user.click(await screen.findByRole('button', { name: 'Run setup again' }))
      expect(await screen.findByRole('dialog', { name: 'Welcome to WingLog' })).toBeInTheDocument()
    })
  })

  it('re-clicking the active Settings tab returns it to the UI category', async () => {
    setWinglog()
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Home', { selector: 'h1' })

    await clickTab(user, 'Settings')
    await screen.findByText('Units')
    await user.click(screen.getByRole('tab', { name: 'About and updates' }))
    await screen.findByText(/WingLog v1\.0\.0/)

    await clickTab(user, 'Settings')
    expect(await screen.findByText('Units')).toBeInTheDocument()
  })

  it('opens a specific flight in Logbook from a Fleet aircraft’s flight list, and returns to that aircraft', async () => {
    const aircraft = makeAircraft()
    const flight = makeFlight({ id: 9, flightNumber: 'BA900', depIcao: 'EGLL', arrIcao: 'KJFK' })
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([aircraft]),
      logbookFleetStats: vi.fn().mockResolvedValue([makeStats({ aircraftId: 1 })]),
      fleetListFlights: vi.fn().mockResolvedValue([flight]),
      logbookListCompletedFlights: vi.fn().mockResolvedValue([flight]),
      logbookGetFlight: vi.fn().mockResolvedValue(flight)
    })
    const user = userEvent.setup()
    render(<App />)
    await clickTab(user, 'Fleet')
    await screen.findByText('G-ABCD', undefined, { timeout: 10000 })

    await user.click(screen.getByText('G-ABCD'))
    await user.click(await screen.findByRole('button', { name: /BA900/ }))

    expect(await screen.findByRole('heading', { name: 'BA900' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Back to aircraft' }))
    expect(await screen.findByRole('heading', { name: 'G-ABCD A320' })).toBeInTheDocument()
  })

  describe('GSX important-menu global prompt', () => {
    function withMenuListener(overrides: Partial<WingLogApi> = {}): {
      push: (menu: GsxRemoteMenuState) => void
      winglog: WingLogApi
    } {
      let listener: ((menu: GsxRemoteMenuState) => void) | undefined
      const winglog = setWinglog({
        onGsxRemoteMenu: vi.fn((l) => {
          listener = l
          return () => {}
        }),
        ...overrides
      })
      return { push: (menu) => listener?.(menu), winglog }
    }

    const FUEL_MENU: GsxRemoteMenuState = {
      menuShown: true,
      searchActive: false,
      searchSession: 0,
      title: 'Select refueling level',
      header: 'Select refueling level',
      subtitle: '',
      entries: [
        ' 76% - BLOCK FUEL from Simbrief - 31949 USGAL / 97095 kg',
        'Custom refueling using default Fuel menu'
      ],
      icons: ['', ''],
      disabled: [false, false],
      layout: 'list'
    }

    it('shows a global dialog for an important menu (fuel amount) while on another tab', async () => {
      const { push } = withMenuListener()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })

      push(FUEL_MENU)

      expect(await screen.findByText('GSX needs your input')).toBeInTheDocument()
      expect(screen.getByText('Select refueling level')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /76% - BLOCK FUEL from Simbrief/ })).toBeInTheDocument()
    })

    it('picking an entry calls gsxRemotePickMenu with its index', async () => {
      const { push, winglog } = withMenuListener()
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      push(FUEL_MENU)
      await screen.findByText('GSX needs your input')

      await user.click(screen.getByRole('button', { name: 'Custom refueling using default Fuel menu' }))

      expect(winglog.gsxRemotePickMenu).toHaveBeenCalledWith(1)
    })

    it('does not show the global dialog for a menu that is not on the important list', async () => {
      const { push } = withMenuListener()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })

      push({
        menuShown: true,
        searchActive: false,
        searchSession: 0,
        title: '',
        header: '',
        subtitle: '',
        entries: ['Request Deboarding', 'Request Catering service'],
        icons: ['', ''],
        disabled: [false, false],
        layout: 't9'
      })

      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByText('GSX needs your input')).not.toBeInTheDocument()
    })

    it('does not show the global dialog for a matching title while menuShown is false (regression: must not passively wait for the in-sim menu)', async () => {
      const { push } = withMenuListener()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })

      push({ ...FUEL_MENU, menuShown: false })

      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByText('GSX needs your input')).not.toBeInTheDocument()
    })

    it('does not show the global dialog while already on the GSX tab', async () => {
      const { push } = withMenuListener({
        settingsGetGsxRemote: vi.fn().mockResolvedValue({ enabled: true, host: 'localhost', port: 8744 })
      })
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await clickTab(user, 'Ground services')
      await screen.findByText('Ground services', { selector: 'h1' }, { timeout: 10000 })

      push(FUEL_MENU)

      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByText('GSX needs your input')).not.toBeInTheDocument()
    })

    it('dismissing the dialog does not immediately reopen it for the same unanswered menu', async () => {
      const { push } = withMenuListener()
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      push(FUEL_MENU)
      await screen.findByText('GSX needs your input')

      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByText('GSX needs your input')).not.toBeInTheDocument())

      // Re-pushing the exact same menu (GSX itself hasn't changed anything) should not
      // reopen it — only a genuinely different menu should.
      push(FUEL_MENU)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByText('GSX needs your input')).not.toBeInTheDocument()
    })
  })

  describe('ATC clearance prompt, from BeyondATC InfoBoxes', () => {
    type Box = { title: string; info: string }

    /** Captures every beyondAtcState listener (the prompt's and the panels'), so a box set can be
     *  pushed the way BeyondAtcService pushes it. */
    function withBoxListener(overrides: Partial<WingLogApi> = {}): {
      pushBoxes: (boxes: Box[], clearanceAnsweredAt?: number | null) => void
      winglog: WingLogApi
    } {
      const listeners: ((state: BeyondAtcState) => void)[] = []
      const winglog = setWinglog({
        // Active tracking is what makes TrackView actually push procedureSelection back to
        // the main process (its own effect gates on it) — this is how the tests below assert
        // "the selection actually changed" without needing a full ProcedureSelector render.
        trackingGetActive: vi.fn().mockResolvedValue({ flightId: 1, phase: 'cruise' }),
        onBeyondAtcState: vi.fn((l: (state: BeyondAtcState) => void) => {
          listeners.push(l)
          return () => listeners.splice(listeners.indexOf(l), 1)
        }),
        ...overrides
      })
      let at = 1000
      const pushBoxes = (infoBoxes: Box[], clearanceAnsweredAt: number | null = null): void => {
        // The same boxes again keep their time, as BeyondAtcService does; new boxes get a later one.
        const sameAsLast = clearanceAnsweredAt !== null
        if (!sameAsLast) at += 1000
        act(() =>
          [...listeners].forEach((l) =>
            l({ ...EMPTY_BEYONDATC_STATE, infoBoxes, infoBoxesAt: at, clearanceAnsweredAt })
          )
        )
      }
      return { pushBoxes, winglog }
    }

    async function openTrackTab(user: ReturnType<typeof userEvent.setup>): Promise<void> {
      await clickTab(user, 'Track')
      await screen.findByText('Track', { selector: 'h1' })
    }

    const PROMPT = 'Update procedure from ATC clearance?'
    const noPrompt = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByText(PROMPT)).not.toBeInTheDocument()
    }

    it('shows the prompt for the real departure clearance boxes and applies it on Update (VHHH, 2026-10-05)', async () => {
      const { pushBoxes, winglog } = withBoxListener()
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await openTrackTab(user)

      pushBoxes([
        { title: 'Taxi to Runway', info: '07R' },
        { title: 'SID', info: 'PECA3A' },
        { title: 'Altitude Clearance', info: 'FL140' },
        { title: 'Squawk', info: '3711' }
      ])

      expect(await screen.findByText(PROMPT)).toBeInTheDocument()
      expect(screen.getByText(/^SID:/)).toBeInTheDocument()
      expect(screen.getByText(/^Departure runway:/)).toBeInTheDocument()
      expect(screen.getByText('PECA3A')).toBeInTheDocument()
      expect(screen.getByText('07R')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Update' }))
      await waitFor(() =>
        expect(winglog.trackingSetProcedureSelection).toHaveBeenLastCalledWith(
          expect.objectContaining({ sidIdent: 'PECA3A', departureRunway: '07R' })
        )
      )
      expect(screen.queryByText(PROMPT)).not.toBeInTheDocument()
    })

    it('gives the clearance to the flight being flown, not to the next leg’s plan drafted over it', async () => {
      const { pushBoxes, winglog } = withBoxListener({
        trackingGetProcedureSelection: vi.fn().mockResolvedValue(emptyProcedureSelection()),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ ofpId: 'ofp-next', flightNumber: 'TA101' }))
      })
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await clickTab(user, 'Dispatch')
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA101 · EGLL → EDDF' })

      pushBoxes([
        { title: 'Taxi to Runway', info: '07R' },
        { title: 'SID', info: 'PECA3A' }
      ])
      await user.click(await screen.findByRole('button', { name: 'Update' }))

      await waitFor(() =>
        expect(winglog.trackingSetProcedureSelection).toHaveBeenLastCalledWith(
          expect.objectContaining({ sidIdent: 'PECA3A', departureRunway: '07R' })
        )
      )
    })

    it("matches BeyondATC's R-NAV approach to the sim's own RNAV name before offering it (WSSS, 2026-10-02)", async () => {
      // Real WSSS navdata: "R-NAV" used to become "R NAV 02L", which matched nothing.
      const { pushBoxes, winglog } = withBoxListener({
        beyondAtcGetState: vi
          .fn()
          .mockResolvedValue({ ...EMPTY_BEYONDATC_STATE, progress: { from: 'ZSPD', to: 'WSSS', pct: 96 } }),
        navdataListApproaches: vi.fn().mockResolvedValue([
          { identifier: 'ILS 02L', transition: 'APIPA' },
          { identifier: 'RNAV 02L', transition: 'SAMKO' },
          { identifier: 'RNAV 02L', transition: 'SANAT' }
        ])
      })
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await openTrackTab(user)

      pushBoxes([
        { title: 'Cleared Approach', info: 'R-NAV approach runway 02L' },
        { title: 'Transition', info: 'SANAT' }
      ])
      expect(await screen.findByText(PROMPT)).toBeInTheDocument()
      expect(winglog.navdataListApproaches).toHaveBeenCalledWith('WSSS', null)
      expect(screen.getByText('RNAV 02L')).toBeInTheDocument()
      expect(screen.getByText('SANAT')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Update' }))
      await waitFor(() =>
        expect(winglog.trackingSetProcedureSelection).toHaveBeenLastCalledWith(
          expect.objectContaining({ approachIdent: 'RNAV 02L', approachTransition: 'SANAT' })
        )
      )
      await waitFor(() => expect(screen.queryByText(PROMPT)).not.toBeInTheDocument())

      // The same approach again without its transition matches what's selected: no prompt, and
      // the accepted transition isn't erased.
      pushBoxes([{ title: 'Cleared Approach', info: 'R-NAV approach runway 02L' }])
      await noPrompt()
      expect(winglog.trackingSetProcedureSelection).toHaveBeenLastCalledWith(
        expect.objectContaining({ approachIdent: 'RNAV 02L', approachTransition: 'SANAT' })
      )
    })

    it('offers the approach for the runway in a STAR clearance when it differs from the planned one (EGLL, 2026-10-05)', async () => {
      // Runway 27R against a planned ILS 27L via LAM, no approach named.
      const { pushBoxes, winglog } = withBoxListener({
        beyondAtcGetState: vi
          .fn()
          .mockResolvedValue({ ...EMPTY_BEYONDATC_STATE, progress: { from: 'RKSI', to: 'EGLL', pct: 97 } }),
        navdataListApproaches: vi.fn().mockResolvedValue([
          { identifier: 'ILS 27L', transition: 'LAM' },
          { identifier: 'ILS 27R', transition: 'LAM' },
          { identifier: 'LOC 27R', transition: 'LAM' },
          { identifier: 'RNAV 27R', transition: null }
        ]),
        navdataGetProcedureWaypoints: vi.fn().mockResolvedValue([{ fixIdent: 'LOGAN' }, { fixIdent: 'LAM' }])
      })
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await openTrackTab(user)

      pushBoxes([
        { title: 'Cleared Approach', info: 'ILS approach runway 27L' },
        { title: 'Transition', info: 'LAM' }
      ])
      await screen.findByText(PROMPT)
      await user.click(screen.getByRole('button', { name: 'Update' }))
      await waitFor(() => expect(screen.queryByText(PROMPT)).not.toBeInTheDocument())

      pushBoxes([
        { title: 'STAR', info: 'LOGA2H' },
        { title: 'Arrival Runway', info: '27R' }
      ])
      expect(await screen.findByText('ILS 27R')).toBeInTheDocument()
      expect(winglog.navdataListApproaches).toHaveBeenLastCalledWith('EGLL', null)

      await user.click(screen.getByRole('button', { name: 'Update' }))
      await waitFor(() =>
        expect(winglog.trackingSetProcedureSelection).toHaveBeenLastCalledWith(
          expect.objectContaining({
            starIdent: 'LOGA2H',
            approachIdent: 'ILS 27R',
            approachTransition: 'LAM'
          })
        )
      )
    })

    it("follows flight 230's real boxes: STAR to the approach it leads into, briefing and clearance asking nothing more (ZJSY, 2026-10-05)", async () => {
      const { pushBoxes, winglog } = withBoxListener({
        beyondAtcGetState: vi
          .fn()
          .mockResolvedValue({ ...EMPTY_BEYONDATC_STATE, progress: { from: 'VHHH', to: 'ZJSY', pct: 80 } }),
        navdataListApproaches: vi.fn().mockResolvedValue([
          { identifier: 'ILS X 08', transition: 'SY462' },
          { identifier: 'ILS X 08', transition: 'SY935' },
          { identifier: 'ILS Z 08', transition: 'SY462' },
          { identifier: 'ILS Z 08', transition: 'SY498' }
        ]),
        navdataGetProcedureWaypoints: vi
          .fn()
          .mockResolvedValue([{ fixIdent: 'UPRIS' }, { fixIdent: 'SY497' }, { fixIdent: 'SY498' }])
      })
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await openTrackTab(user)

      // ILS X 08 selected first, as the old default picked it.
      pushBoxes([{ title: 'Cleared Approach', info: 'ILS-X approach runway 08' }])
      await screen.findByText(PROMPT)
      await user.click(screen.getByRole('button', { name: 'Update' }))
      await waitFor(() => expect(screen.queryByText(PROMPT)).not.toBeInTheDocument())

      pushBoxes([
        { title: 'STAR', info: 'UPRS2C' },
        { title: 'Arrival Runway', info: '08' }
      ])
      expect(await screen.findByText('ILS Z 08')).toBeInTheDocument()
      expect(winglog.navdataGetProcedureWaypoints).toHaveBeenLastCalledWith('ZJSY', 'star', 'UPRS2C', '08')
      await user.click(screen.getByRole('button', { name: 'Update' }))
      await waitFor(() =>
        expect(winglog.trackingSetProcedureSelection).toHaveBeenLastCalledWith(
          expect.objectContaining({
            starIdent: 'UPRS2C',
            approachIdent: 'ILS Z 08',
            approachTransition: 'SY498'
          })
        )
      )
      await waitFor(() => expect(screen.queryByText(PROMPT)).not.toBeInTheDocument())

      pushBoxes([
        { title: 'Landing Runway', info: '08' },
        { title: 'QNH', info: 'QNH 1014' }
      ])
      pushBoxes([
        { title: 'Approach Type', info: 'Procedure' },
        { title: 'Landing Runway', info: '08' },
        { title: 'Transition', info: 'SY498' },
        { title: 'QNH', info: 'QNH 1014' }
      ])
      pushBoxes([
        { title: 'Cross SY498', info: 'At or above 1,200m' },
        { title: 'Cleared Approach', info: 'ILS-Z approach runway 08' }
      ])
      await noPrompt()
    })

    it('still prompts when the briefed transition differs from the one predicted', async () => {
      const { pushBoxes } = withBoxListener({
        beyondAtcGetState: vi
          .fn()
          .mockResolvedValue({ ...EMPTY_BEYONDATC_STATE, progress: { from: 'RKSI', to: 'EGLL', pct: 97 } }),
        navdataListApproaches: vi.fn().mockResolvedValue([
          { identifier: 'ILS 27R', transition: 'LAM' },
          { identifier: 'ILS 27R', transition: 'BIG' }
        ]),
        navdataGetProcedureWaypoints: vi.fn().mockResolvedValue([{ fixIdent: 'LAM' }])
      })
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await openTrackTab(user)

      pushBoxes([
        { title: 'STAR', info: 'LOGA2H' },
        { title: 'Arrival Runway', info: '27R' }
      ])
      expect(await screen.findByText('ILS 27R')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Update' }))
      await waitFor(() => expect(screen.queryByText(PROMPT)).not.toBeInTheDocument())

      pushBoxes([
        { title: 'Landing Runway', info: '27R' },
        { title: 'Transition', info: 'BIG' }
      ])
      expect(await screen.findByText(PROMPT)).toBeInTheDocument()
      expect(screen.getByText('BIG')).toBeInTheDocument()
    })

    it('dismissing the prompt leaves the selection unchanged, and the same boxes pushed again ask nothing', async () => {
      const { pushBoxes, winglog } = withBoxListener({
        beyondAtcAnswerClearance: vi.fn().mockResolvedValue(undefined)
      })
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await openTrackTab(user)
      const callsBefore = vi.mocked(winglog.trackingSetProcedureSelection).mock.calls.length

      const star = [
        { title: 'STAR', info: 'AND1' },
        { title: 'Arrival Runway', info: '17R' }
      ]
      pushBoxes(star)
      await screen.findByText(PROMPT)
      await user.click(screen.getByRole('button', { name: 'Dismiss' }))
      await waitFor(() => expect(screen.queryByText(PROMPT)).not.toBeInTheDocument())
      expect(vi.mocked(winglog.trackingSetProcedureSelection).mock.calls.length).toBe(callsBefore)
      // The host is told, so the phone and the Mac close it too.
      expect(winglog.beyondAtcAnswerClearance).toHaveBeenCalledWith(2000)

      // BeyondATC re-sends its state on every message; the same set mustn't ask again.
      pushBoxes([...star])
      await noPrompt()
    })

    it('closes the prompt when another screen answered that clearance (flight 456: Dismiss on the phone)', async () => {
      const { pushBoxes } = withBoxListener()
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await openTrackTab(user)
      const star = [
        { title: 'STAR', info: 'AND1' },
        { title: 'Arrival Runway', info: '17R' }
      ]
      pushBoxes(star)
      await screen.findByText(PROMPT)
      pushBoxes(star, 2000)
      await waitFor(() => expect(screen.queryByText(PROMPT)).not.toBeInTheDocument())
    })

    it('never prompts for box sets with no procedure, or for anything ATC only says', async () => {
      const { pushBoxes } = withBoxListener({
        onBeyondAtcTranscript: vi.fn((l: (t: { speaker: 'atc'; text: string; ts: number }[]) => void) => {
          l([{ speaker: 'atc', text: 'Test 830, cleared AND1 arrival, runway 17R.', ts: 1000 }])
          return () => {}
        })
      })
      const user = userEvent.setup()
      render(<App />)
      await screen.findByText('Home', { selector: 'h1' })
      await openTrackTab(user)

      pushBoxes([{ title: 'Center Frequency', info: '134.7' }])
      pushBoxes([{ title: 'Reduce Speed', info: '220' }])
      pushBoxes([{ title: 'Cleared for Takeoff', info: '07R' }])
      await noPrompt()
    })
  })
})
