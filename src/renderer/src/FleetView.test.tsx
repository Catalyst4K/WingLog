import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Aircraft, AircraftLanding, Flight, FleetStats, LogbookFlight, WingLogApi } from '@shared/ipc'
import i18n from './i18n'
import { FleetView } from './FleetView'
import { FlightTimesContext } from './app/flight-times-context'

// sonner's real toast has nothing to render into in these tests (no <Toaster/> mounted)
// and isn't a spy — mock it so `toast.error`/`toast.success` assertions work, matching the
// one IPC-adjacent seam (window.winglog) this batch's other tests mock.
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

afterEach(() => {
  vi.clearAllMocks()
})

// Radix Select renders a visually-hidden native <option> (for form autofill) alongside the
// real, visible listbox item in its portal — both carry the same text, so a bare
// `getByText`/`findByText` matches two elements. Scoping to `[data-slot="select-item"]`
// picks out only the real, clickable one.
async function pickSelectOption(user: ReturnType<typeof userEvent.setup>, label: string): Promise<void> {
  await user.click(screen.getByRole('combobox'))
  const item = await waitFor(() => {
    const found = Array.from(document.querySelectorAll('[data-slot="select-item"]')).find(
      (el) => el.textContent === label
    )
    if (!found) throw new Error(`No select item found with label "${label}"`)
    return found
  })
  await user.click(item)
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

function makeStats(overrides: Partial<FleetStats> = {}): FleetStats {
  return {
    aircraftId: 1,
    registration: 'G-ONE',
    totalHours: 12.5,
    totalCycles: 4,
    lastArrIcao: 'EGLL',
    lastFlightInUtc: '2026-02-01T12:00:00.000Z',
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
    actualInUtc: null,
    blockMinutes: 65,
    airMinutes: null,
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

function makeLanding(overrides: Partial<AircraftLanding> = {}): AircraftLanding {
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
    flightNumber: 'TA100',
    depIcao: 'EGLL',
    arrIcao: 'EGKK',
    score: 95,
    severity: 'none',
    ...overrides
  }
}

function buildWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  return {
    fleetAirlines: vi.fn().mockResolvedValue([]),
    aircraftList: vi.fn().mockResolvedValue([]),
    fleetListLastParked: vi.fn().mockResolvedValue([]),
    logbookFleetStats: vi.fn().mockResolvedValue([]),
    aircraftCreate: vi.fn(),
    aircraftUpdate: vi.fn(),
    aircraftDelete: vi.fn().mockResolvedValue(undefined),
    aircraftReplace: vi.fn().mockResolvedValue(undefined),
    aircraftRetire: vi.fn().mockResolvedValue(undefined),
    aircraftUnretire: vi.fn().mockResolvedValue(undefined),
    fleetListLandings: vi.fn().mockResolvedValue([]),
    fleetListFlights: vi.fn().mockResolvedValue([]),
    flightList: vi.fn().mockResolvedValue([]),
    dispatchOpenSimBriefAirframes: vi.fn().mockResolvedValue(undefined),
    // AircraftForm's own dependencies, needed whenever the new/edit view mounts.
    simbriefAirframesForType: vi.fn().mockResolvedValue([]),
    simbriefCreateCustomAirframe: vi.fn().mockResolvedValue(null),
    aircraftLookupByRegistration: vi.fn().mockResolvedValue(null),
    airlineFindByIcao: vi.fn().mockResolvedValue(undefined),
    aircraftTypeSearch: vi.fn().mockResolvedValue([]),
    airlineSearch: vi.fn().mockResolvedValue([]),
    airportSearch: vi.fn().mockResolvedValue([]),
    airportPositions: vi.fn().mockResolvedValue([]),
    ...overrides
  } as WingLogApi
}

/** The wide table's copy of a list row's figure (the narrow row has its own, with words; RowFigure). */
function wideFigure(text: string): HTMLElement {
  const found = screen.getAllByText(text).find((el) => el.dataset.layout === 'wide')
  if (!found) throw new Error(`No wide figure "${text}"`)
  return found
}

function setWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  const api = buildWinglog(overrides)
  window.winglog = api
  return api
}

describe('FleetView', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  const airline = { id: 42, name: 'Atlantic', iata: 'K3', icao: 'KSX' }

  it('allows shared codes and recovers from an unreadable logo', async () => {
    const user = userEvent.setup()
    const api = setWinglog({
      fleetAirlineCodes: vi.fn(async (icao: string) => (icao === 'SIA' ? ['SIA'] : [])),
      fleetAirlineLogo: vi
        .fn()
        .mockRejectedValueOnce(new Error('Unreadable picture'))
        .mockResolvedValue('data:image/png;base64,AA=='),
      fleetAirlineSave: vi.fn().mockResolvedValue(airline)
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByRole('button', { name: /New airline/ }))
    await user.type(screen.getByLabelText('Name'), 'Atlantic')
    await user.type(screen.getByLabelText('ICAO'), 'sia')
    expect(await screen.findByText(/SIA is also/)).toBeInTheDocument()
    await user.click(screen.getByText('Choose a picture…'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Unreadable picture')
    await user.click(screen.getByText('Choose a picture…'))
    expect(await screen.findByText('Use IATA code')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.fleetAirlineSave).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Atlantic', icao: 'SIA', logo: 'data:image/png;base64,AA==' }),
      undefined
    )
  })
  it('picks a named colour from the keyboard, previews the mark, and saves it', async () => {
    const user = userEvent.setup()
    const api = setWinglog({
      fleetAirlineCodes: vi.fn().mockResolvedValue([]),
      fleetAirlineSave: vi.fn().mockResolvedValue(airline)
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByRole('button', { name: /New airline/ }))
    // The mark beside the title is decoration: the sheet's name stays the same while the pilot types.
    const sheet = within(screen.getByRole('dialog', { name: 'New airline' }))
    expect(sheet.getAllByRole('radio')).toHaveLength(8)
    expect(sheet.getByRole('radio', { name: 'Teal' })).toBeChecked()
    await user.type(sheet.getByLabelText('Name'), 'Atlantic')
    await user.type(sheet.getByLabelText('IATA'), 'k3')
    await user.click(sheet.getByRole('radio', { name: 'Teal' }))
    await user.keyboard('{ArrowRight}')
    expect(sheet.getByRole('radio', { name: 'Navy' })).toBeChecked()
    for (const mark of sheet.getAllByTitle('Atlantic')) {
      expect(mark).toHaveTextContent('K3')
      expect(mark).toHaveStyle({ backgroundColor: '#1a3a6d', color: 'rgb(255, 255, 255)' })
    }
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    expect(api.fleetAirlineSave).toHaveBeenCalledWith(
      expect.objectContaining({ iata: 'K3', colour: '#1a3a6d' }),
      undefined
    )
  })

  it('keeps a saved colour outside the eight, and drops a cancelled change', async () => {
    const user = userEvent.setup()
    setWinglog({
      fleetAirlines: vi.fn().mockResolvedValue([{ ...airline, colour: '#F0E68C', logo: null }]),
      fleetAirlineCodes: vi.fn().mockResolvedValue([])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByRole('button', { name: /Atlantic/ }))
    await user.click(screen.getByText('Edit airline'))
    expect(screen.getByLabelText('Custom colour')).toHaveValue('#f0e68c')
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked()
    await user.click(screen.getByRole('radio', { name: 'Crimson' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByText('Edit airline'))
    expect(screen.getByLabelText('Custom colour')).toHaveValue('#f0e68c')
    expect(screen.getByRole('radio', { name: 'Crimson' })).not.toBeChecked()
  })

  it.each([false, true])('filters the aircraft and confirms deletion with keep active = %s', async (keep) => {
    const user = userEvent.setup()
    const api = setWinglog({
      fleetAirlines: vi.fn().mockResolvedValue([airline]),
      fleetAirlineCodes: vi.fn().mockResolvedValue([]),
      fleetAirlineDelete: vi.fn().mockResolvedValue(undefined),
      aircraftList: vi
        .fn()
        .mockResolvedValue([
          makeAircraft({ id: 1, registration: 'G-ONE', airlineId: 42 }),
          makeAircraft({ id: 2, registration: 'G-TWO', airlineId: null })
        ])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByRole('button', { name: /Atlantic/ }))
    expect(screen.getByText('G-ONE')).toBeInTheDocument()
    expect(screen.queryByText('G-TWO')).toBeNull()
    await user.click(screen.getByText('Edit airline'))
    await user.click(screen.getByRole('button', { name: 'Delete airline' }))
    const box = screen.getByRole('checkbox')
    expect(box).not.toBeChecked()
    if (keep) await user.click(box)
    await user.click(screen.getByRole('button', { name: 'Delete airline' }))
    expect(api.fleetAirlineDelete).toHaveBeenCalledWith(42, keep)
  })

  it('moves only the fleet assignment and explains what happens to past flights', async () => {
    const user = userEvent.setup()
    const api = setWinglog({
      fleetAirlines: vi.fn().mockResolvedValue([airline]),
      aircraftList: vi.fn().mockResolvedValue([makeAircraft({ id: 4, airlineId: null })]),
      aircraftUpdate: vi.fn().mockResolvedValue({})
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByRole('button', { name: /Atlantic/ }))
    await user.click(screen.getByText('Move aircraft here…'))
    expect(screen.getByText(/Flights already flown/)).toBeInTheDocument()
    const move = screen.getAllByRole('button', { name: /Move aircraft here/ }).at(-1)!
    // No aircraft is ticked for the pilot, so nothing moves by accident.
    const choice = within(screen.getByRole('dialog')).getByRole('checkbox')
    expect(choice).not.toBeChecked()
    expect(move).toBeDisabled()
    await user.click(choice)
    await user.click(move)
    expect(api.aircraftUpdate).toHaveBeenCalledWith({ id: 4, airlineId: 42 })
  })

  it('renders its title and empty state in the active i18next language, not a hardcoded English string', async () => {
    await i18n.changeLanguage('de')
    setWinglog()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    expect(await screen.findByText('Flotte')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Keine aktiven Flugzeuge — füge eines hinzu oder importiere eine Flotte über Einstellungen → Import und Export.'
      )
    ).toBeInTheDocument()
  })

  it('shows the empty state when there are no active aircraft', async () => {
    setWinglog()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    expect(
      await screen.findByText(
        'No active aircraft — add one, or import a fleet from Settings → Import and export.'
      )
    ).toBeInTheDocument()
  })

  it('shows only the table when there are active aircraft — no empty-state message, no stray code text', async () => {
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft({ id: 1, registration: 'G-LIVE' })]) })
    const { container } = render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await screen.findByText('G-LIVE')
    expect(screen.queryByText(/No active aircraft/)).not.toBeInTheDocument()
    expect(container.textContent).not.toMatch(/activeAircraft|\?\s*\(/)
  })

  it('does the same inside the Active tab when retired aircraft exist too', async () => {
    setWinglog({
      aircraftList: vi
        .fn()
        .mockResolvedValue([
          makeAircraft({ id: 1, registration: 'G-LIVE' }),
          makeAircraft({ id: 2, registration: 'G-OLD', retiredAt: '2026-09-18T12:00:00.000Z' })
        ])
    })
    const { container } = render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await screen.findByText('G-LIVE')
    expect(screen.queryByText(/No active aircraft/)).not.toBeInTheDocument()
    expect(container.textContent).not.toMatch(/activeAircraft|\?\s*\(/)
  })

  it('lists active aircraft with their stats, defaulting hours/flights to 0.0/0 with no stats row', async () => {
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookFleetStats: vi.fn().mockResolvedValue([])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    expect(await screen.findByText('G-ONE')).toBeInTheDocument()
    expect(wideFigure('0.0')).toBeInTheDocument()
    expect(wideFigure('0')).toBeInTheDocument()
  })

  it('shows real stats when a fleet-stats row exists, falling back to lastArrIcao when currentIcao is unset', async () => {
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft({ currentIcao: null })]),
      logbookFleetStats: vi.fn().mockResolvedValue([makeStats({ lastArrIcao: 'LFPG' })])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    expect(await waitFor(() => wideFigure('12.5'))).toBeInTheDocument()
    expect(wideFigure('4')).toBeInTheDocument()
    expect(screen.getByText('LFPG')).toBeInTheDocument()
  })

  it('shows the airport and the stand in their own columns, the stand only at that airport (stand-positions.md)', async () => {
    setWinglog({
      aircraftList: vi
        .fn()
        .mockResolvedValue([
          makeAircraft({ id: 1, registration: 'B-LRA', currentIcao: 'VHHH' }),
          makeAircraft({ id: 2, registration: 'B-LRB', currentIcao: 'YBBN' })
        ]),
      fleetListLastParked: vi.fn().mockResolvedValue([
        { aircraftId: 1, icao: 'VHHH', stand: 'N32' },
        // Parked at VHHH last time, but has since been moved to YBBN — no stand shown.
        { aircraftId: 2, icao: 'VHHH', stand: 'W122' }
      ])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await screen.findByText('B-LRA')
    // What the wide table shows in each cell (a narrow row's words are in a separate span, RowFigure).
    const cells = (registration: string): string[] =>
      within(screen.getByText(registration).closest('tr')!)
        .getAllByRole('cell')
        .map((cell) => (cell.querySelector('[data-layout="wide"]') ?? cell).textContent ?? '')
    // Columns: registration, type, airline, airport, stand, hours, flights.
    expect(cells('B-LRA').slice(3, 5)).toEqual(['VHHH', 'N32'])
    expect(cells('B-LRB').slice(3, 5)).toEqual(['YBBN', ''])
    expect(screen.queryByText(/W122/)).not.toBeInTheDocument()
  })

  it('says what each figure is on a narrow row, which has no column headings (r7-narrow-fleet-list)', async () => {
    setWinglog({
      aircraftList: vi
        .fn()
        .mockResolvedValue([
          makeAircraft({ id: 1, registration: 'B-LRA', currentIcao: 'VHHH' }),
          makeAircraft({ id: 2, registration: 'B-LRB', currentIcao: 'YBBN' })
        ]),
      logbookFleetStats: vi
        .fn()
        .mockResolvedValue([
          makeStats({ aircraftId: 1, totalHours: 412.8, totalCycles: 29 }),
          makeStats({ aircraftId: 2, totalHours: 1.5, totalCycles: 1 })
        ]),
      fleetListLastParked: vi.fn().mockResolvedValue([{ aircraftId: 1, icao: 'VHHH', stand: 'T4 A3' }])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await screen.findByText('B-LRA')
    const narrow = (registration: string): string[] =>
      Array.from(
        screen.getByText(registration).closest('tr')!.querySelectorAll('[data-layout="narrow"]')
      ).map((span) => span.textContent ?? '')
    expect(narrow('B-LRA')).toEqual(['stand\u00a0T4 A3', '412.8\u00a0h', '29\u00a0flights'])
    // No stand recorded: the narrow row leaves the stand out (its cell shows only in the wide table); one flight is singular.
    expect(narrow('B-LRB')).toEqual(['1.5\u00a0h', '1\u00a0flight'])
    expect(within(screen.getByText('B-LRB').closest('tr')!).getAllByRole('cell')[4]).toHaveClass(
      'hidden',
      '@3xl:table-cell'
    )
  })

  it('sorts by airport then stand, or by stand then airport', async () => {
    setWinglog({
      aircraftList: vi
        .fn()
        .mockResolvedValue([
          makeAircraft({ id: 1, registration: 'A-ONE', currentIcao: 'VHHH' }),
          makeAircraft({ id: 2, registration: 'B-TWO', currentIcao: 'VHHH' }),
          makeAircraft({ id: 3, registration: 'C-THREE', currentIcao: 'EGLL' })
        ]),
      fleetListLastParked: vi.fn().mockResolvedValue([
        { aircraftId: 1, icao: 'VHHH', stand: 'N32' },
        { aircraftId: 2, icao: 'VHHH', stand: 'N5' },
        { aircraftId: 3, icao: 'EGLL', stand: '552' }
      ])
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await screen.findByText('A-ONE')
    const order = (): string[] =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[0].textContent ?? '')
    await user.click(screen.getByText('Airport'))
    // EGLL sorts before VHHH; at VHHH stand N5 comes before N32 because the digits compare as numbers.
    expect(order()).toEqual(['C-THREE', 'B-TWO', 'A-ONE'])
    await user.click(screen.getByText('Stand'))
    expect(order()).toEqual(['C-THREE', 'B-TWO', 'A-ONE'])
    await user.click(screen.getByText('Stand'))
    expect(order()).toEqual(['A-ONE', 'B-TWO', 'C-THREE'])
  })

  it('shows a dash for airline when unset', async () => {
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft({ operator: null, operatorIata: null })])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await screen.findByText('G-ONE')
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('sorts the active fleet table by every column when its header is clicked', async () => {
    const acA = makeAircraft({
      id: 1,
      registration: 'B-MID',
      icaoType: 'B738',
      operator: 'Zed Air',
      currentIcao: 'EGKK'
    })
    const acB = makeAircraft({
      id: 2,
      registration: 'A-LOW',
      icaoType: 'A320',
      operator: 'Alpha Air',
      currentIcao: null
    })
    // Two aircraft with no operator, no currentIcao, and no fleet-stats row at all — a
    // direct C-vs-D comparison exercises every `?? ''`/`?? 0` fallback on *both* sides of
    // each comparator (and the identical fallback in the plain location-cell render) that
    // acA/acB's real values don't reach.
    const acC = makeAircraft({
      id: 3,
      registration: 'C-NULL',
      icaoType: 'C172',
      operator: null,
      currentIcao: null
    })
    const acD = makeAircraft({
      id: 4,
      registration: 'D-ZERO',
      icaoType: 'D172',
      operator: null,
      currentIcao: null
    })
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([acA, acB, acC, acD]),
      logbookFleetStats: vi
        .fn()
        .mockResolvedValue([
          makeStats({ aircraftId: 1, totalHours: 5, totalCycles: 10, lastArrIcao: 'EGKK' }),
          makeStats({ aircraftId: 2, totalHours: 20, totalCycles: 2, lastArrIcao: 'EGLL' })
        ])
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await screen.findByText('B-MID')

    function registrationOrder(): string[] {
      return screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[0].textContent ?? '')
    }
    // Default sort: registration ascending.
    expect(registrationOrder()).toEqual(['A-LOW', 'B-MID', 'C-NULL', 'D-ZERO'])

    await user.click(screen.getByText('Registration'))
    expect(registrationOrder()).toEqual(['D-ZERO', 'C-NULL', 'B-MID', 'A-LOW'])

    await user.click(screen.getByText('Type'))
    expect(registrationOrder()).toEqual(['A-LOW', 'B-MID', 'C-NULL', 'D-ZERO']) // A320 < B738 < C172 < D172

    await user.click(screen.getByText('Operator'))
    // '' ties between C-NULL/D-ZERO (stable sort keeps their original relative order), then
    // Alpha Air, then Zed Air.
    expect(registrationOrder()).toEqual(['C-NULL', 'D-ZERO', 'A-LOW', 'B-MID'])

    await user.click(screen.getByText('Airport'))
    // B-MID's currentIcao is 'EGKK' directly; A-LOW has none, falling back to its stats'
    // lastArrIcao 'EGLL'; C-NULL/D-ZERO have neither, falling all the way back to ''.
    expect(registrationOrder()).toEqual(['C-NULL', 'D-ZERO', 'B-MID', 'A-LOW'])

    await user.click(screen.getByText('Hours'))
    expect(registrationOrder()).toEqual(['C-NULL', 'D-ZERO', 'B-MID', 'A-LOW']) // 0 < 5 < 20

    await user.click(screen.getByText('Flights'))
    expect(registrationOrder()).toEqual(['C-NULL', 'D-ZERO', 'A-LOW', 'B-MID']) // 0 < 2 < 10
  })

  it('lists retired aircraft separately, linking to a still-active replacement', async () => {
    const active = makeAircraft({ id: 1, registration: 'G-NEW' })
    const retired = makeAircraft({ id: 2, registration: 'G-OLD', replacedByAircraftId: 1 })
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([active, retired]) })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    // Retired aircraft sit behind their own folder tab, not in the active list.
    await screen.findByText('G-NEW')
    expect(screen.queryByText('G-OLD')).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Retired (1)' }))
    await screen.findByText('G-OLD')

    // Clicking the replacement link opens that aircraft's detail without following the row's
    // own onClick (stopPropagation) — and shows a "Retired — replaced by" banner.
    await user.click(screen.getByRole('button', { name: 'Replaced by G-NEW' }))
    expect(await screen.findByRole('heading', { name: 'G-NEW A320' })).toBeInTheDocument()
  })

  it('shows a bare id fallback when a retired aircraft’s replacement is not in the fleet', async () => {
    const retired = makeAircraft({ id: 2, registration: 'G-OLD', replacedByAircraftId: 999 })
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([retired]) })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByRole('tab', { name: 'Retired (1)' }))
    expect(await screen.findByText('Replaced by #999')).toBeInTheDocument()
  })

  it('opens a retired aircraft’s own detail page from its row, and its replaced-by link navigates onward', async () => {
    const active = makeAircraft({ id: 1, registration: 'G-NEW' })
    const retired = makeAircraft({ id: 2, registration: 'G-OLD', replacedByAircraftId: 1 })
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([active, retired]) })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByRole('tab', { name: 'Retired (1)' }))
    await screen.findByText('G-OLD')
    // Click the row itself, not the replacement link within it.
    await user.click(screen.getByText('G-OLD'))
    expect(await screen.findByRole('heading', { name: 'G-OLD A320' })).toBeInTheDocument()
    expect(screen.getByText(/Retired — replaced by/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'G-NEW' }))
    expect(await screen.findByRole('heading', { name: 'G-NEW A320' })).toBeInTheDocument()
  })

  describe('plain Retire (docs/plans/fleet-retire.md)', () => {
    it('says how many scheduled flights go with the aircraft', async () => {
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft({ id: 4, registration: 'G-RET' })]),
        scheduleList: vi.fn().mockResolvedValue([{ aircraftId: 4 }, { aircraftId: 4 }, { aircraftId: 9 }])
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
      const user = userEvent.setup()
      await user.click(await screen.findByText('G-RET'))
      await user.click(await screen.findByRole('button', { name: 'Retire' }))
      expect(
        await screen.findByText(/2 scheduled flights for this aircraft will be deleted too\./)
      ).toBeInTheDocument()
    })

    it('retires an aircraft after confirming, saying its history is kept', async () => {
      const winglog = setWinglog({
        aircraftList: vi
          .fn()
          .mockResolvedValueOnce([makeAircraft({ id: 4, registration: 'G-RET' })])
          .mockResolvedValue([
            makeAircraft({ id: 4, registration: 'G-RET', retiredAt: '2026-09-18T12:00:00.000Z' })
          ]),
        aircraftRetire: vi.fn().mockResolvedValue(undefined)
      })
      const user = userEvent.setup()
      render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
      await user.click(await screen.findByText('G-RET'))
      await user.click(await screen.findByRole('button', { name: 'Retire' }))

      expect(await screen.findByText('Retire G-RET?')).toBeInTheDocument()
      expect(screen.getByText(/Its history stays/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Retire aircraft' }))

      await waitFor(() => expect(winglog.aircraftRetire).toHaveBeenCalledWith(4))
      // The detail page now reads as retired, with history kept, and offers Un-retire instead of Retire/Replace.
      expect(await screen.findByText(/Retired on .* its flight history is kept\./)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Un-retire' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Retire' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Replace/ })).not.toBeInTheDocument()
    })

    it('does nothing when the Retire confirmation is cancelled', async () => {
      const winglog = setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft({ id: 4, registration: 'G-RET' })]),
        aircraftRetire: vi.fn().mockResolvedValue(undefined)
      })
      const user = userEvent.setup()
      render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
      await user.click(await screen.findByText('G-RET'))
      await user.click(await screen.findByRole('button', { name: 'Retire' }))
      await screen.findByText('Retire G-RET?')
      await user.click(screen.getByText('Back'))
      expect(winglog.aircraftRetire).not.toHaveBeenCalled()
    })

    it('shows a toast when retiring fails', async () => {
      const { toast } = await import('sonner')
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft({ id: 4, registration: 'G-RET' })]),
        aircraftRetire: vi.fn().mockRejectedValue(new Error('already retired'))
      })
      const user = userEvent.setup()
      render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
      await user.click(await screen.findByText('G-RET'))
      await user.click(await screen.findByRole('button', { name: 'Retire' }))
      await user.click(await screen.findByRole('button', { name: 'Retire aircraft' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('already retired'))
    })

    it('lists a plainly retired aircraft under the Retired tab with its date, and Un-retire brings it back', async () => {
      const winglog = setWinglog({
        aircraftList: vi
          .fn()
          .mockResolvedValueOnce([
            makeAircraft({ id: 1, registration: 'G-LIVE' }),
            makeAircraft({ id: 2, registration: 'G-OLD', retiredAt: '2026-09-18T12:00:00.000Z' })
          ])
          .mockResolvedValue([
            makeAircraft({ id: 1, registration: 'G-LIVE' }),
            makeAircraft({ id: 2, registration: 'G-OLD' })
          ]),
        aircraftUnretire: vi.fn().mockResolvedValue(undefined)
      })
      const user = userEvent.setup()
      render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
      await screen.findByText('G-LIVE')
      expect(screen.getByRole('tab', { name: 'Active (1)' })).toBeInTheDocument()
      await user.click(screen.getByRole('tab', { name: 'Retired (1)' }))
      expect(await screen.findByRole('cell', { name: /^Retired .*18/ })).toBeInTheDocument()

      await user.click(screen.getByText('G-OLD'))
      await user.click(await screen.findByRole('button', { name: 'Un-retire' }))
      await waitFor(() => expect(winglog.aircraftUnretire).toHaveBeenCalledWith(2))
      expect(await screen.findByRole('button', { name: 'Retire' })).toBeInTheDocument()
    })

    it('still offers Show all when the filter leaves no retired aircraft while the Retired tab was open', async () => {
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
          fleetAirlines: vi.fn().mockResolvedValue([airline]),
          aircraftList: vi
            .fn()
            .mockResolvedValue([
              makeAircraft({ id: 99, registration: 'G-OLD', retiredAt: '2026-09-18T12:00:00.000Z' }),
              ...Array.from({ length: 16 }, (_, index) =>
                makeAircraft({ id: index + 1, registration: `G-K${index + 10}`, airlineId: airline.id })
              )
            ])
        })
        const user = userEvent.setup()
        render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
        await user.click(await screen.findByRole('tab', { name: 'Retired (1)' }))
        await user.click(screen.getByRole('button', { name: new RegExp(`${airline.name}.*16`) }))
        expect(screen.getAllByText(/^G-K\d+$/)).toHaveLength(7)
        await user.click(screen.getByRole('button', { name: 'Show all 16' }))
        expect(screen.getAllByText(/^G-K\d+$/)).toHaveLength(16)
      } finally {
        cleanup()
        window.matchMedia = matchMedia
      }
    })

    it('offers no Un-retire on a replaced aircraft, and shows a toast if un-retiring fails', async () => {
      const { toast } = await import('sonner')
      setWinglog({
        aircraftList: vi
          .fn()
          .mockResolvedValue([
            makeAircraft({ id: 1, registration: 'G-NEW' }),
            makeAircraft({ id: 2, registration: 'G-REPL', replacedByAircraftId: 1 }),
            makeAircraft({ id: 3, registration: 'G-PLAIN', retiredAt: '2026-09-18T12:00:00.000Z' })
          ]),
        aircraftUnretire: vi.fn().mockRejectedValue(new Error('nope'))
      })
      const user = userEvent.setup()
      render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
      await user.click(await screen.findByRole('tab', { name: 'Retired (2)' }))
      await user.click(await screen.findByText('G-REPL'))
      await screen.findByText(/Retired — replaced by/)
      expect(screen.queryByRole('button', { name: 'Un-retire' })).not.toBeInTheDocument()

      await user.click(screen.getByText('Back to fleet'))
      await user.click(await screen.findByRole('tab', { name: 'Retired (2)' }))
      await user.click(await screen.findByText('G-PLAIN'))
      await user.click(await screen.findByRole('button', { name: 'Un-retire' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('nope'))
    })
  })

  it('opens an aircraft’s detail page from the active table, and Back returns to the list', async () => {
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookFleetStats: vi.fn().mockResolvedValue([makeStats()])
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByText('G-ONE'))
    expect(await screen.findByRole('heading', { name: 'G-ONE A320' })).toBeInTheDocument()
    expect(screen.getByText('Test Air')).toBeInTheDocument()
    expect(screen.getByText('12.5')).toBeInTheDocument()
    expect(screen.getByText('4')).toBeInTheDocument()

    await user.click(screen.getByText('Back to fleet'))
    expect(await screen.findByText('Fleet')).toBeInTheDocument()
  })

  it('lays the detail page out as on the canvas: the registration large with its type, four figures in the mono face, and the airline beside it', async () => {
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      logbookFleetStats: vi.fn().mockResolvedValue([makeStats()])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
    expect(await screen.findByRole('heading', { name: 'G-ONE A320' })).toBeInTheDocument()
    const strip = screen.getByText('Total hours').closest('dl') as HTMLElement
    expect([...strip.querySelectorAll('dt')].map((label) => label.textContent)).toEqual([
      'Current airport',
      'Total hours',
      'Flights',
      'Last flight'
    ])
    expect(screen.getByText('12.5')).toHaveClass('font-mono', 'text-xl')
    expect(screen.getByText('Test Air')).toBeInTheDocument()
  })

  it('explains the Stand column under the list, and offers New aircraft as the filled button', async () => {
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft()]) })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    expect(
      await screen.findByText('Stand: where it last parked at that airport. Blank if it has moved since.')
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New aircraft' })).toHaveAttribute('data-variant', 'default')
  })

  it('detail page falls back to the stats’ lastArrIcao for current airport when unset', async () => {
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft({ currentIcao: null })]),
      logbookFleetStats: vi.fn().mockResolvedValue([makeStats({ lastArrIcao: 'LFPG' })])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
    expect(await screen.findByText('LFPG')).toBeInTheDocument()
  })

  it('detail page shows a dash for current airport when neither it nor any stats are set', async () => {
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft({ currentIcao: null })]) })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
    await screen.findByRole('heading', { name: 'G-ONE A320' })
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  })

  it('renders a ZZZZ current airport (an unresolved free-flight landing) as Unknown, both in the list and the detail page', async () => {
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft({ currentIcao: 'ZZZZ' })]),
      logbookFleetStats: vi.fn().mockResolvedValue([makeStats()])
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)

    expect(await screen.findByText('Unknown')).toBeInTheDocument()
    expect(screen.queryByText('ZZZZ')).not.toBeInTheDocument()

    await user.click(screen.getByText('G-ONE'))
    expect(await screen.findByRole('heading', { name: 'G-ONE A320' })).toBeInTheDocument()
    expect(screen.getByText('Unknown')).toBeInTheDocument()
    expect(screen.queryByText('ZZZZ')).not.toBeInTheDocument()
  })

  it('shows a "not found" message for an unknown initial aircraft id, and consumes the prop once', async () => {
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([]) })
    const onConsumed = vi.fn()
    render(
      <FleetView
        onOpenFlightInLogbook={vi.fn()}
        initialAircraftId={555}
        onInitialAircraftConsumed={onConsumed}
      />
    )
    expect(await screen.findByText('Aircraft not found.')).toBeInTheDocument()
    expect(onConsumed).toHaveBeenCalledTimes(1)
  })

  it('opens straight to detail for a given initialAircraftId', async () => {
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft({ id: 7, registration: 'G-DIRECT' })])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={7} />)
    expect(await screen.findByRole('heading', { name: 'G-DIRECT A320' })).toBeInTheDocument()
  })

  it('does not reset on the initial mount, but returns to the list when resetSignal is later bumped', async () => {
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft({ id: 7, registration: 'G-DIRECT' })])
    })
    const { rerender } = render(
      <FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={7} resetSignal={1} />
    )
    // Mount-time value of resetSignal must not immediately undo the initialAircraftId drill-down.
    expect(await screen.findByRole('heading', { name: 'G-DIRECT A320' })).toBeInTheDocument()

    rerender(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={7} resetSignal={2} />)
    expect(await screen.findByText('Fleet')).toBeInTheDocument()
  })

  it('creates a new aircraft from the New aircraft form and returns to the list', async () => {
    const created = makeAircraft({ id: 9, registration: 'G-BRANDNEW' })
    const winglog = setWinglog({
      aircraftList: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([created]),
      aircraftCreate: vi.fn().mockResolvedValue(created)
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await screen.findByText(
      'No active aircraft — add one, or import a fleet from Settings → Import and export.'
    )
    await user.click(screen.getByText('New aircraft'))
    expect(await screen.findByText('New aircraft', { selector: 'h1' })).toBeInTheDocument()

    const inputs = document.querySelectorAll('input[type="text"]')
    await user.type(inputs[0], 'G-BRANDNEW')
    await user.type(inputs[1], 'A320')
    await user.click(screen.getByText('Save'))

    await waitFor(() => expect(winglog.aircraftCreate).toHaveBeenCalled())
    expect(await screen.findByText('G-BRANDNEW')).toBeInTheDocument()
  })

  it('cancelling the New aircraft form returns to the list without creating anything', async () => {
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([]) })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await screen.findByText(
      'No active aircraft — add one, or import a fleet from Settings → Import and export.'
    )
    await user.click(screen.getByText('New aircraft'))
    await screen.findByText('New aircraft', { selector: 'h1' })
    await user.click(screen.getByText('Cancel'))
    expect(
      await screen.findByText(
        'No active aircraft — add one, or import a fleet from Settings → Import and export.'
      )
    ).toBeInTheDocument()
  })

  it('edits an existing aircraft and returns to its detail page', async () => {
    const original = makeAircraft({ id: 3, registration: 'G-EDIT' })
    const updated = { ...original, registration: 'G-EDITED' }
    const winglog = setWinglog({
      aircraftList: vi.fn().mockResolvedValueOnce([original]).mockResolvedValue([updated]),
      aircraftUpdate: vi.fn().mockResolvedValue(updated)
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByText('G-EDIT'))
    await screen.findByRole('heading', { name: 'G-EDIT A320' })
    await user.click(screen.getByText('Edit'))
    expect(await screen.findByText('Edit G-EDIT')).toBeInTheDocument()

    await user.type(screen.getByDisplayValue('G-EDIT'), 'ED')
    await user.click(screen.getByText('Save'))
    // Only what was changed goes to be saved.
    await waitFor(() =>
      expect(winglog.aircraftUpdate).toHaveBeenCalledWith({ id: 3, registration: 'G-EDITED' })
    )
    expect(await screen.findByRole('heading', { name: 'G-EDITED A320' })).toBeInTheDocument()
  })

  it('cancelling an edit returns to the detail page unchanged', async () => {
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft({ id: 3, registration: 'G-EDIT' })]) })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByText('G-EDIT'))
    await user.click(screen.getByText('Edit'))
    await screen.findByText('Edit G-EDIT')
    await user.click(screen.getByText('Cancel'))
    expect(await screen.findByRole('heading', { name: 'G-EDIT A320' })).toBeInTheDocument()
  })

  // No test for the edit view's "Aircraft not found." branch — it's not reachable via any
  // real click path (view.id always refers to an aircraft just found on the detail page a
  // moment earlier), so it's marked with a narrowly-scoped v8 ignore in FleetView.tsx
  // instead of faked here. Same reasoning covers a couple of other defensive-only guards
  // in that file (see its own comments).

  it('deletes an aircraft after confirming, then returns to the list', async () => {
    const winglog = setWinglog({
      aircraftList: vi
        .fn()
        .mockResolvedValueOnce([makeAircraft({ id: 4, registration: 'G-DEL' })])
        .mockResolvedValue([])
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByText('G-DEL'))
    await screen.findByRole('heading', { name: 'G-DEL A320' })
    await user.click(screen.getByText('Delete'))
    expect(await screen.findByText('Delete G-DEL?')).toBeInTheDocument()

    await user.click(screen.getByText('Back'))
    expect(screen.queryByText('Delete G-DEL?')).not.toBeInTheDocument()

    await user.click(screen.getByText('Delete'))
    await user.click(screen.getByText('Delete aircraft'))
    await waitFor(() => expect(winglog.aircraftDelete).toHaveBeenCalledWith(4))
    expect(
      await screen.findByText(
        'No active aircraft — add one, or import a fleet from Settings → Import and export.'
      )
    ).toBeInTheDocument()
  })

  it('shows a toast and stays put when deleting fails', async () => {
    const { toast } = await import('sonner')
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft({ id: 4, registration: 'G-DEL' })]),
      aircraftDelete: vi.fn().mockRejectedValue(new Error('cannot delete: has flights'))
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByText('G-DEL'))
    await user.click(screen.getByText('Delete'))
    await user.click(screen.getByText('Delete aircraft'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('cannot delete: has flights'))
  })

  it('shows a stringified toast when deleting fails with a non-Error', async () => {
    const { toast } = await import('sonner')
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft({ id: 4, registration: 'G-DEL' })]),
      aircraftDelete: vi.fn().mockRejectedValue('nope')
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByText('G-DEL'))
    await user.click(screen.getByText('Delete'))
    await user.click(screen.getByText('Delete aircraft'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('nope'))
  })

  it('does not show a Replace button on a retired aircraft’s detail page', async () => {
    setWinglog({
      aircraftList: vi
        .fn()
        .mockResolvedValue([makeAircraft({ id: 5, registration: 'G-RET', replacedByAircraftId: 1 })])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={5} />)
    await screen.findByRole('heading', { name: 'G-RET A320' })
    expect(screen.queryByText('Replace…')).not.toBeInTheDocument()
  })

  it('replaces an aircraft after choosing a target and confirming', async () => {
    const source = makeAircraft({ id: 1, registration: 'G-OLDTAIL' })
    const target = makeAircraft({ id: 2, registration: 'G-NEWTAIL' })
    const winglog = setWinglog({
      aircraftList: vi.fn().mockResolvedValue([source, target]),
      flightList: vi
        .fn()
        .mockResolvedValue([makeFlight({ aircraftId: 1 }), makeFlight({ id: 2, aircraftId: 1 })])
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
    await screen.findByRole('heading', { name: 'G-OLDTAIL A320' })
    await user.click(screen.getByText('Replace…'))
    expect(await screen.findByText('Replace G-OLDTAIL')).toBeInTheDocument()

    await pickSelectOption(user, 'G-NEWTAIL — A320')
    expect(await screen.findByText(/2 flights will move/)).toBeInTheDocument()

    // Replace moves every flight and can't be undone: red, and set apart on the left with Cancel on the right.
    const buttons = within(screen.getByRole('dialog')).getAllByRole('button', {
      name: /^(Replace aircraft|Cancel)$/
    })
    expect(buttons.map((b) => b.textContent)).toEqual(['Replace aircraft', 'Cancel'])
    expect(buttons[0]).toHaveClass('text-destructive')

    await user.click(screen.getByText('Replace aircraft'))
    await waitFor(() => expect(winglog.aircraftReplace).toHaveBeenCalledWith(1, 2))
  })

  it('shows "Checking flight history…" until the flight count resolves', async () => {
    const source = makeAircraft({ id: 1, registration: 'G-OLDTAIL' })
    const target = makeAircraft({ id: 2, registration: 'G-NEWTAIL' })
    let resolveFlights: (flights: LogbookFlight[]) => void = () => {}
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([source, target]),
      flightList: vi.fn(() => new Promise<LogbookFlight[]>((resolve) => (resolveFlights = resolve)))
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
    await screen.findByRole('heading', { name: 'G-OLDTAIL A320' })
    await user.click(screen.getByText('Replace…'))
    await pickSelectOption(user, 'G-NEWTAIL — A320')
    expect(await screen.findByText(/Checking flight history…/)).toBeInTheDocument()

    resolveFlights([{ ...makeFlight({ aircraftId: 1 }), hasOfp: false }])
    expect(await screen.findByText(/1 flight will move/)).toBeInTheDocument()
  })

  it('cancelling the replace dialog leaves the aircraft untouched', async () => {
    const source = makeAircraft({ id: 1, registration: 'G-OLDTAIL' })
    const target = makeAircraft({ id: 2, registration: 'G-NEWTAIL' })
    const winglog = setWinglog({ aircraftList: vi.fn().mockResolvedValue([source, target]) })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
    await screen.findByRole('heading', { name: 'G-OLDTAIL A320' })
    await user.click(screen.getByText('Replace…'))
    await screen.findByText('Replace G-OLDTAIL')
    await user.click(screen.getByText('Cancel'))
    expect(screen.queryByText('Replace G-OLDTAIL')).not.toBeInTheDocument()
    expect(winglog.aircraftReplace).not.toHaveBeenCalled()
  })

  it('shows a toast and keeps the dialog open when replace fails', async () => {
    const { toast } = await import('sonner')
    const source = makeAircraft({ id: 1, registration: 'G-OLDTAIL' })
    const target = makeAircraft({ id: 2, registration: 'G-NEWTAIL' })
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([source, target]),
      aircraftReplace: vi.fn().mockRejectedValue(new Error('same aircraft'))
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
    await screen.findByRole('heading', { name: 'G-OLDTAIL A320' })
    await user.click(screen.getByText('Replace…'))
    await screen.findByText('Replace G-OLDTAIL')
    await pickSelectOption(user, 'G-NEWTAIL — A320')

    await user.click(screen.getByText('Replace aircraft'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('same aircraft'))
    expect(screen.getByText('Replace G-OLDTAIL')).toBeInTheDocument()
  })

  it('shows a stringified toast when replace fails with a non-Error', async () => {
    const { toast } = await import('sonner')
    const source = makeAircraft({ id: 1, registration: 'G-OLDTAIL' })
    const target = makeAircraft({ id: 2, registration: 'G-NEWTAIL' })
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([source, target]),
      aircraftReplace: vi.fn().mockRejectedValue('nope')
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
    await screen.findByRole('heading', { name: 'G-OLDTAIL A320' })
    await user.click(screen.getByText('Replace…'))
    await screen.findByText('Replace G-OLDTAIL')
    await pickSelectOption(user, 'G-NEWTAIL — A320')

    await user.click(screen.getByText('Replace aircraft'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('nope'))
  })

  it('excludes the aircraft being replaced from its own candidate list', async () => {
    const source = makeAircraft({ id: 1, registration: 'G-OLDTAIL' })
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([source]) })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
    await screen.findByRole('heading', { name: 'G-OLDTAIL A320' })
    await user.click(screen.getByText('Replace…'))
    await user.click(screen.getByRole('combobox'))
    // Only one aircraft exists (the one being replaced) — it must not offer itself as its
    // own replacement, so the dropdown ends up with no candidates at all.
    await waitFor(() => expect(document.querySelectorAll('[data-slot="select-item"]')).toHaveLength(0))
  })

  describe('SimBriefProfileCard', () => {
    it('shows a custom profile by its cached registration/engines', async () => {
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([
          makeAircraft({
            simbriefAirframeId: '123_456',
            simbriefAirframeRegistration: 'G-XWBS',
            simbriefAirframeEngines: 'Trent XWB'
          })
        ])
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      expect(await screen.findByText(/Custom —/)).toBeInTheDocument()
      expect(screen.getByText(/G-XWBS \(Trent XWB\)/)).toBeInTheDocument()
      expect(screen.getByText('Open in SimBrief')).toBeInTheDocument()
    })

    it('falls back to the raw airframe id when no cached registration is set', async () => {
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft({ simbriefAirframeId: '123_456' })])
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      expect(await screen.findByText('123_456')).toBeInTheDocument()
    })

    it('shows a custom profile’s registration alone when no engines label is cached', async () => {
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([
          makeAircraft({
            simbriefAirframeId: '123_456',
            simbriefAirframeRegistration: 'G-XWBS',
            simbriefAirframeEngines: null
          })
        ])
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      expect(await screen.findByText('Custom — G-XWBS')).toBeInTheDocument()
    })

    it('opens the airframes page for a custom profile', async () => {
      const winglog = setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft({ simbriefAirframeId: '123_456' })])
      })
      const user = userEvent.setup()
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      await user.click(await screen.findByText('Open in SimBrief'))
      expect(winglog.dispatchOpenSimBriefAirframes).toHaveBeenCalledWith('123_456')
    })

    it('shows a cached developer/engine label for a chosen SimBrief default type', async () => {
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([
          makeAircraft({
            simbriefType: 'A20N',
            simbriefAirframeDeveloper: 'FlyByWire',
            simbriefAirframeEngines: 'CFM'
          })
        ])
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      expect(await screen.findByText('FlyByWire — CFM')).toBeInTheDocument()
    })

    it('shows just the developer when no engines label is cached for a chosen default type', async () => {
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([
          makeAircraft({
            simbriefType: 'A20N',
            simbriefAirframeDeveloper: 'FlyByWire',
            simbriefAirframeEngines: null
          })
        ])
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      expect(await screen.findByText('FlyByWire')).toBeInTheDocument()
    })

    it('shows the plain type code when a default type has no cached label', async () => {
      setWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft({ simbriefType: 'A20N' })]) })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      expect(await screen.findByText(/Using SimBrief default:/)).toBeInTheDocument()
      expect(screen.getByText('A20N')).toBeInTheDocument()
    })

    it('shows the no-profile fallback message when nothing is set', async () => {
      setWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft({ icaoType: 'C172' })]) })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      // "C172" also appears in the page's own "G-ONE — C172" header, so match the
      // fallback paragraph specifically rather than a bare /C172/ (ambiguous).
      expect(
        await screen.findByText(/No profile set: SimBrief plans with its own default for C172/)
      ).toBeInTheDocument()
    })
  })

  describe('LandingHistoryCard', () => {
    it('shows the empty state with no recorded landings', async () => {
      setWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft()]) })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      expect(await screen.findByText('No landings recorded yet.')).toBeInTheDocument()
    })

    it('lists landings with fpm, runway, crosswind and a score badge', async () => {
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        fleetListLandings: vi.fn().mockResolvedValue([makeLanding({ verticalSpeedMs: -1.5, score: 91 })])
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      expect(await screen.findByText(/27L/)).toBeInTheDocument()
      expect(screen.getByText(/kt xwind/)).toBeInTheDocument()
      expect(screen.getByText('91')).toBeInTheDocument()
    })

    it('shows a dash for crosswind and no runway ident when either is missing', async () => {
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        fleetListLandings: vi.fn().mockResolvedValue([makeLanding({ crosswindMs: null, runwayIdent: null })])
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      await screen.findByText('EGKK', { exact: false })
      expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    })

    it('shows a landing by its score alone, with no light beside it for a hard one', async () => {
      // Severity is resolved server-side against the aircraft's own wake category
      // the client renders whatever fleetListLandings
      // returns rather than re-classifying verticalSpeedMs itself.
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        fleetListLandings: vi.fn().mockResolvedValue([makeLanding({ severity: 'hard', score: 15 })])
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      expect(await screen.findByText('15')).toBeInTheDocument()
      expect(screen.queryByText('Hard')).not.toBeInTheDocument()
    })
  })

  describe('LandingHistoryCard and kept scores', () => {
    it('shows a dash for a landing not scored yet, and its score once data changes', async () => {
      const listeners: (() => void)[] = []
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        fleetListLandings: vi
          .fn()
          .mockResolvedValueOnce([makeLanding({ score: null, severity: null })])
          .mockResolvedValue([makeLanding({ score: 73 })]),
        onDataChanged: vi.fn((listener: () => void) => (listeners.push(listener), () => {}))
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      const row = await screen.findByRole('button', { name: /27L/ })
      expect(within(row).getByText('—')).toBeInTheDocument()

      act(() => listeners.forEach((listener) => listener()))

      expect(await screen.findByText('73')).toBeInTheDocument()
    })
  })

  describe('AircraftFlightsCard', () => {
    it('shows the empty state with no completed flights', async () => {
      setWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft()]) })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      expect(await screen.findByText('No completed flights yet.')).toBeInTheDocument()
    })

    it('lists completed flights and navigates to Logbook on click', async () => {
      const onOpenFlightInLogbook = vi.fn()
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        fleetListFlights: vi.fn().mockResolvedValue([makeFlight()])
      })
      const user = userEvent.setup()
      render(<FleetView onOpenFlightInLogbook={onOpenFlightInLogbook} initialAircraftId={1} />)
      await user.click(await screen.findByText('TA100'))
      expect(onOpenFlightInLogbook).toHaveBeenCalledWith(1, 1)
    })

    it('shows a dash for a flight with no flight number and formats block time', async () => {
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        fleetListFlights: vi.fn().mockResolvedValue([makeFlight({ flightNumber: null, blockMinutes: null })])
      })
      render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
      await screen.findByText('EGLL → EGKK')
      expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    })
  })

  describe('dates and flight lengths on the aircraft page', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    })

    it.each([
      ['utc', /17\. Dez\. 2026|17\. Dez 2026/],
      ['local', /18\. Dez\. 2026|18\. Dez 2026/]
    ] as const)('writes both cards in German, on the %s day', async (times, day) => {
      // 23:30 UTC on 17 December: already the 18th in Hong Kong.
      const late = '2026-12-17T23:30:00.000Z'
      vi.stubGlobal('navigator', { languages: ['de-DE'] })
      vi.stubEnv('TZ', 'Asia/Hong_Kong')
      await i18n.changeLanguage('de')
      setWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        fleetListLandings: vi.fn().mockResolvedValue([makeLanding({ touchdownTsUtc: late })]),
        fleetListFlights: vi.fn().mockResolvedValue([makeFlight({ actualOutUtc: late, blockMinutes: 91 })])
      })
      render(
        <FlightTimesContext.Provider value={times}>
          <FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />
        </FlightTimesContext.Provider>
      )
      await screen.findByText('TA100')
      expect(await screen.findAllByText(day)).toHaveLength(2)
      expect(screen.getByText('1:31')).toBeInTheDocument()
    })
  })
})

describe('FleetView in glass over the globe (docs glass-lists.md, step 2)', () => {
  const EGLL = { icao: 'EGLL', lat: 51.4706, lon: -0.4619 }
  const VHHH = { icao: 'VHHH', lat: 22.3089, lon: 113.915 }
  const fleet = [
    makeAircraft({ id: 1, registration: 'G-ONE', currentIcao: 'EGLL' }),
    makeAircraft({ id: 2, registration: 'B-TWO', currentIcao: 'VHHH' }),
    makeAircraft({ id: 3, registration: 'G-THREE', currentIcao: 'EGLL' })
  ]

  it('puts the list in the glass column over the globe, with the aircraft and airports counted at the top right', async () => {
    const api = setWinglog({
      aircraftList: vi.fn().mockResolvedValue(fleet),
      airportPositions: vi.fn().mockResolvedValue([EGLL, VHHH])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    const column = await screen.findByRole('region', { name: 'Fleet' })
    expect(column).toHaveClass('glass-panel')
    expect(within(column).getByText('G-ONE')).toBeInTheDocument()
    expect(within(column).getByRole('button', { name: 'New aircraft' })).toBeInTheDocument()
    expect(screen.getByTestId('route-globe')).toBeInTheDocument()
    expect(screen.getByTestId('list-count-card')).toHaveTextContent('3 aircraft')
    expect(screen.getByTestId('list-count-card')).toHaveTextContent('2 airports')
    await waitFor(() => expect(api.airportPositions).toHaveBeenCalledWith(['EGLL', 'VHHH']))
  })

  it('has no globe and no count card with no aircraft, only the column with its empty line', async () => {
    setWinglog()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    const column = await screen.findByRole('region', { name: 'Fleet' })
    expect(within(column).getByText(/No active aircraft/)).toBeInTheDocument()
    expect(screen.queryByTestId('route-globe')).not.toBeInTheDocument()
    expect(screen.queryByTestId('list-count-card')).not.toBeInTheDocument()
  })

  it('marks the row the pointer rests on once the rest is over, and not before; the globe stays there after the pointer leaves', async () => {
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue(fleet),
      airportPositions: vi.fn().mockResolvedValue([EGLL, VHHH])
    })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await screen.findByText('B-TWO')
    // The rows only follow the pointer once the airports' positions are in.
    await waitFor(() =>
      expect(screen.getByText('B-TWO').closest('tr')).toHaveAttribute('data-turns-globe', 'true')
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const row = screen.getByText('B-TWO').closest('tr') as HTMLElement
      // Sweeping across a row moves nothing.
      fireEvent.pointerEnter(screen.getByText('G-ONE').closest('tr') as HTMLElement)
      act(() => vi.advanceTimersByTime(60))
      fireEvent.pointerLeave(screen.getByText('G-ONE').closest('tr') as HTMLElement)
      fireEvent.pointerEnter(row)
      act(() => vi.advanceTimersByTime(100))
      expect(row).toHaveAttribute('data-pinned', 'false')
      act(() => vi.advanceTimersByTime(60))
      expect(row).toHaveAttribute('data-pinned', 'true')
      expect(screen.getByText('G-ONE').closest('tr')).toHaveAttribute('data-pinned', 'false')
      fireEvent.pointerLeave(row)
      act(() => vi.advanceTimersByTime(500))
      expect(row).toHaveAttribute('data-pinned', 'true')
    } finally {
      vi.useRealTimers()
    }
  })

  it('still opens the aircraft from the whole row, by a click or by Enter from the keyboard', async () => {
    setWinglog({ aircraftList: vi.fn().mockResolvedValue(fleet) })
    const user = userEvent.setup()
    const { unmount } = render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByText('B-TWO'))
    expect(await screen.findByRole('heading', { name: 'B-TWO A320' })).toBeInTheDocument()
    unmount()

    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    const row = (await screen.findByText('G-ONE')).closest('tr') as HTMLElement
    row.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('heading', { name: 'G-ONE A320' })).toBeInTheDocument()
  })

  it('sets Delete apart from the other actions on the aircraft page, in red', async () => {
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft()]) })
    render(<FleetView onOpenFlightInLogbook={vi.fn()} initialAircraftId={1} />)
    const del = await screen.findByRole('button', { name: 'Delete' })
    const apart = screen.getByTestId('delete-apart')
    expect(apart).toContainElement(del)
    expect(apart).toHaveClass('border-l')
    expect(within(apart).getAllByRole('button')).toHaveLength(1)
    expect(del).toHaveAttribute('data-variant', 'destructive')
    expect(screen.getByRole('button', { name: 'Edit' })).not.toHaveAttribute('data-variant', 'destructive')
  })

  it('opens a landing’s flight from the aircraft’s landing history', async () => {
    const onOpenFlightInLogbook = vi.fn()
    setWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
      fleetListLandings: vi.fn().mockResolvedValue([makeLanding({ flightId: 42 })])
    })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={onOpenFlightInLogbook} initialAircraftId={1} />)
    await user.click(await screen.findByText(/27L/))
    expect(onOpenFlightInLogbook).toHaveBeenCalledWith(42, 1)
  })

  it('draws the form as one glass panel: its title under the rule, Cancel then Save at the bottom', async () => {
    setWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft()]) })
    const user = userEvent.setup()
    render(<FleetView onOpenFlightInLogbook={vi.fn()} />)
    await user.click(await screen.findByRole('button', { name: 'New aircraft' }))
    const title = await screen.findByRole('heading', { name: 'New aircraft' })
    const form = title.closest('form') as HTMLElement
    expect(form).toHaveClass('glass-panel')
    const buttons = within(form)
      .getAllByRole('button')
      .map((b) => b.textContent)
    expect(buttons.slice(-2)).toEqual(['Cancel', 'Save'])
  })
})
