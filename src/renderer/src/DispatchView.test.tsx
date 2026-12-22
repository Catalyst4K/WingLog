import { useState } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import type { Aircraft, DispatchOfp, FleetStats, Flight, ProcedureSelection } from '@shared/ipc'
import i18n from './i18n'
import { DispatchView } from './DispatchView'
import { useFlightPlan } from './app/use-app-state'
import { emptyProcedureSelection } from '@shared/procedure-selection'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

// Radix Select/Dialog/AlertDialog reach for pointer-capture and scroll APIs jsdom doesn't
// implement — without these, opening a dropdown throws inside Radix's own event handlers.
beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
})

function makeAircraft(overrides: Partial<Aircraft> = {}): Aircraft {
  return {
    id: 1,
    registration: 'G-ABCD',
    icaoType: 'A320',
    operator: 'Test Air',
    operatorIata: 'TA',
    operatorIcao: 'TAX',
    simbriefAirframeId: 'SB123',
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
    altnIcao: 'EDDL',
    routeString: 'DCT',
    cruiseAltM: 10668,
    schedOutUtc: null,
    schedInUtc: null,
    actualOutUtc: null,
    actualOffUtc: null,
    actualOnUtc: null,
    actualInUtc: null,
    blockMinutes: null,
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
    stepClimbs: [{ atIdent: 'ABCDE', toAltitudeFt: 37000, native: { unit: 'ft', value: 37000 } }],
    ofpJson: '{}',
    matchedAircraftId: 1,
    simbriefIsCustom: false,
    simbriefInternalId: null,
    ...overrides
  }
}

function createWinglog(overrides: Record<string, unknown> = {}): typeof window.winglog {
  return {
    aircraftList: vi.fn().mockResolvedValue([]),
    fleetListLastParked: vi.fn().mockResolvedValue([]),
    logbookFleetStats: vi.fn().mockResolvedValue([]),
    dispatchGenerationAvailable: vi.fn().mockResolvedValue(true),
    flightList: vi.fn().mockResolvedValue([]),
    dispatchOpenSimBrief: vi.fn().mockResolvedValue(undefined),
    dispatchGenerateOfp: vi.fn().mockResolvedValue(makeOfp()),
    dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()),
    aircraftUpdate: vi.fn().mockImplementation((a) => Promise.resolve(a)),
    trackingGetActive: vi.fn().mockResolvedValue(null),
    dispatchOpenOfpPdf: vi.fn().mockResolvedValue(true),
    settingsGetOnlineNetwork: vi.fn().mockResolvedValue({
      network: null,
      vatsimCid: null,
      ivaoVid: null,
      keepBeyondAtcOnline: false,
      simTrafficButton: true
    }),
    onlinePrefileFromOfp: vi.fn().mockResolvedValue(true),
    flightCreate: vi.fn().mockResolvedValue(makeFlight()),
    weatherGetMetars: vi.fn().mockResolvedValue([]),
    airportSearch: vi.fn().mockResolvedValue([]),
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
    ...overrides
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any
}

beforeEach(() => {
  window.winglog = createWinglog()
})

afterEach(() => {
  vi.clearAllMocks()
})

function Harness(props: {
  scheduled?: import('@shared/ipc').ScheduleDispatch
  draftRoute?: { depIcao: string; arrIcao: string }
  onDraftRouteTaken?: () => void
  aircraft?: Aircraft[]
  weightUnit?: 'kg' | 'lb'
  altitudeUnit?: 'ft' | 'm' | 'hybrid'
  windSpeedUnit?: 'kt' | 'mps'
  initialOfp?: DispatchOfp | null
  initialDispatchedOfpId?: string | null
  onPlanned?: () => void
  onOfpChangeSpy?: (ofp: DispatchOfp | null) => void
  onDispatchedOfpIdChangeSpy?: (id: string | null) => void
}): React.JSX.Element {
  const [ofp, setOfp] = useState<DispatchOfp | null>(props.initialOfp ?? null)
  const [dispatchedOfpId, setDispatchedOfpId] = useState<string | null>(props.initialDispatchedOfpId ?? null)
  const [selection, setSelection] = useState<ProcedureSelection>(emptyProcedureSelection())
  return (
    <DispatchView
      scheduled={props.scheduled}
      draftRoute={props.draftRoute}
      onDraftRouteTaken={props.onDraftRouteTaken}
      weightUnit={props.weightUnit ?? 'kg'}
      altitudeUnit={props.altitudeUnit ?? 'ft'}
      windSpeedUnit={props.windSpeedUnit ?? 'kt'}
      onPlanned={props.onPlanned}
      ofp={ofp}
      onOfpChange={(v) => {
        props.onOfpChangeSpy?.(v)
        setOfp(v)
      }}
      dispatchedOfpId={dispatchedOfpId}
      onDispatchedOfpIdChange={(id) => {
        props.onDispatchedOfpIdChangeSpy?.(id)
        setDispatchedOfpId(id)
      }}
      onDiscardPlan={() => setOfp(null)}
      selection={selection}
      onSelectionChange={setSelection}
    />
  )
}

/** Dispatch on the app's own flight plan hook, for what the two do together. */
function WiredHarness(): React.JSX.Element {
  const plan = useFlightPlan()
  return (
    <DispatchView
      weightUnit="kg"
      altitudeUnit="ft"
      windSpeedUnit="kt"
      ofp={plan.dispatchOfp}
      onOfpChange={plan.onDispatchOfpChange}
      dispatchedOfpId={plan.dispatchedOfpId}
      onDispatchedOfpIdChange={plan.setDispatchedOfpId}
      onDiscardPlan={plan.onDiscardPlan}
      selection={plan.procedureSelection}
      onSelectionChange={plan.setProcedureSelection}
    />
  )
}

/** Scopes to the <Select> sibling of the Label with this exact text — avoids ambiguity
 *  with the several other Selects ProcedureSelector renders once an OFP is loaded. */
function selectTriggerNear(labelText: string): HTMLElement {
  const label = screen.getByText(labelText, { selector: 'label' })
  // The label's own row may hold more than the label (a note beside it), so climb to the block that holds the select.
  let block = label.parentElement as HTMLElement
  while (within(block).queryByRole('combobox') === null) block = block.parentElement as HTMLElement
  return within(block).getByRole('combobox')
}

describe('DispatchView', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('renders its title and placeholder message in the active i18next language, not a hardcoded English string', async () => {
    await i18n.changeLanguage('de')
    render(<Harness />)
    expect(screen.getByText('Flugplanung')).toBeInTheDocument()
    expect(screen.getByText('Flug planen')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Eigener' })).toBeInTheDocument()
  })

  it('loads aircraft (filtering retired ones), fleet stats and past flights on mount', async () => {
    const retired = makeAircraft({ id: 9, registration: 'G-OLD', replacedByAircraftId: 1 })
    // Plainly retired (flights kept, docs/plans/fleet-retire.md) is filtered the same way.
    const plainlyRetired = makeAircraft({
      id: 10,
      registration: 'G-PUT',
      retiredAt: '2026-09-18T12:00:00.000Z'
    })
    const other = makeAircraft({ id: 2, registration: 'G-EFGH', operator: null })
    window.winglog = createWinglog({
      aircraftList: vi.fn().mockResolvedValue([makeAircraft(), retired, plainlyRetired, other])
    })
    const user = userEvent.setup()
    render(<Harness />)

    await user.click(selectTriggerNear('Aircraft'))
    expect(await screen.findByRole('option', { name: /G-ABCD/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /G-EFGH/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /G-OLD/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /G-PUT/ })).not.toBeInTheDocument()
  })

  it('shows no airport for the METAR panel until one is set', () => {
    render(<Harness />)
    expect(screen.getByText('No airport set.')).toBeInTheDocument()
  })

  it('keeps planning and custom weather accessible when no plan is loaded', () => {
    render(<Harness />)
    expect(screen.getByRole('heading', { name: 'Plan a flight' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Custom' })).toBeInTheDocument()
    expect(screen.queryByText('Plan or fetch a flight to see its details here.')).not.toBeInTheDocument()
  })

  describe('selecting an aircraft to plan with', () => {
    it("prefills departure from the aircraft's own currentIcao, and airline from operatorIcao", async () => {
      window.winglog = createWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft()]) })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))

      expect(screen.getByPlaceholderText('e.g. BAW')).toHaveValue('TAX')
      // Departure ICAO field is a Combobox input with no distinguishing placeholder besides
      // the default one; assert via the underlying text input's value instead.
      const depInput = within(
        screen.getByText('Departure', { selector: 'label' }).parentElement as HTMLElement
      ).getByRole('textbox')
      expect(depInput).toHaveValue('EGLL')
    })

    it("falls back to the last completed flight's arrival airport when currentIcao is unset", async () => {
      const noHome = makeAircraft({ id: 2, registration: 'G-EFGH', currentIcao: null, operatorIcao: null })
      const stats: FleetStats[] = [
        {
          aircraftId: 2,
          registration: 'G-EFGH',
          totalHours: 10,
          totalCycles: 5,
          lastArrIcao: 'EGKK',
          lastFlightInUtc: null
        }
      ]
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([noHome]),
        logbookFleetStats: vi.fn().mockResolvedValue(stats)
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-EFGH/ }))

      const depInput = within(
        screen.getByText('Departure', { selector: 'label' }).parentElement as HTMLElement
      ).getByRole('textbox')
      expect(depInput).toHaveValue('EGKK')
      // No operatorIcao on this aircraft -> airline field stays blank.
      expect(screen.getByPlaceholderText('e.g. BAW')).toHaveValue('')
    })

    it('leaves departure blank when the aircraft has neither currentIcao nor flight history', async () => {
      const bare = makeAircraft({ id: 3, registration: 'G-BARE', currentIcao: null })
      window.winglog = createWinglog({ aircraftList: vi.fn().mockResolvedValue([bare]) })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-BARE/ }))

      const depInput = within(
        screen.getByText('Departure', { selector: 'label' }).parentElement as HTMLElement
      ).getByRole('textbox')
      expect(depInput).toHaveValue('')
    })

    it('opens with a suggested route, and keeps its departure for an aircraft in an unknown place', async () => {
      const bare = makeAircraft({ id: 3, registration: 'G-BARE', currentIcao: null })
      window.winglog = createWinglog({ aircraftList: vi.fn().mockResolvedValue([bare]) })
      const taken = vi.fn()
      const user = userEvent.setup()
      render(<Harness draftRoute={{ depIcao: 'VHHH', arrIcao: 'WSSS' }} onDraftRouteTaken={taken} />)
      const field = (label: string): HTMLElement =>
        within(screen.getByText(label, { selector: 'label' }).parentElement as HTMLElement).getByRole(
          'textbox'
        )
      expect(field('Departure')).toHaveValue('VHHH')
      expect(field('Destination')).toHaveValue('WSSS')
      expect(taken).toHaveBeenCalledOnce()
      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-BARE/ }))
      expect(field('Departure')).toHaveValue('VHHH')
      expect(field('Destination')).toHaveValue('WSSS')
    })

    it('sets a non-empty default departure time once an aircraft is chosen', async () => {
      window.winglog = createWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft()]) })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))

      expect(screen.getByLabelText('Departure (UTC/Z)')).not.toHaveValue('')
    })

    it('allows editing the departure date/time directly', async () => {
      window.winglog = createWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft()]) })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))

      const input = screen.getByLabelText('Departure (UTC/Z)')
      await userEvent.clear(input)
      // fireEvent-style change via userEvent.type on a datetime-local input.
      await userEvent.type(input, '2026-03-01T08:30')
      expect(input).toHaveValue('2026-03-01T08:30')
    })

    it('lets airline ICAO and flight number be typed and uppercases the airline field', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft({ operatorIcao: null })])
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))

      await user.type(screen.getByPlaceholderText('e.g. BAW'), 'baw')
      expect(screen.getByPlaceholderText('e.g. BAW')).toHaveValue('BAW')
      await user.type(screen.getByPlaceholderText('e.g. 02'), '042')
      expect(screen.getByPlaceholderText('e.g. 02')).toHaveValue('042')
    })
  })

  describe('generation availability', () => {
    it('shows Generate when generation is available, disabled until aircraft+airports are set', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchGenerationAvailable: vi.fn().mockResolvedValue(true)
      })
      const user = userEvent.setup()
      render(<Harness />)

      expect(await screen.findByRole('button', { name: 'Generate…' })).toBeDisabled()

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))
      // currentIcao/destIcao: dep is prefilled, dest still empty -> still disabled.
      expect(screen.getByRole('button', { name: 'Generate…' })).toBeDisabled()

      const destInput = within(
        screen.getByText('Destination', { selector: 'label' }).parentElement as HTMLElement
      ).getByRole('textbox')
      await user.type(destInput, 'EDDF')
      expect(screen.getByRole('button', { name: 'Generate…' })).toBeEnabled()
    })

    it('falls back to "Plan on SimBrief…" when generation is unavailable', async () => {
      window.winglog = createWinglog({ dispatchGenerationAvailable: vi.fn().mockResolvedValue(false) })
      render(<Harness />)
      expect(await screen.findByRole('button', { name: 'Plan on SimBrief…' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Generate…' })).not.toBeInTheDocument()
    })

    it('opens SimBrief with the current form values when the fallback button is clicked', async () => {
      const dispatchOpenSimBrief = vi.fn().mockResolvedValue(undefined)
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchGenerationAvailable: vi.fn().mockResolvedValue(false),
        dispatchOpenSimBrief
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))
      const destInput = within(
        screen.getByText('Destination', { selector: 'label' }).parentElement as HTMLElement
      ).getByRole('textbox')
      await user.type(destInput, 'EDDF')

      await user.click(screen.getByRole('button', { name: 'Plan on SimBrief…' }))

      expect(dispatchOpenSimBrief).toHaveBeenCalledWith(
        expect.objectContaining({ origIcao: 'EGLL', destIcao: 'EDDF', icaoType: 'A320' })
      )
    })
  })

  describe('fetching a plan', () => {
    it('fetches the latest OFP and shows its details, toggling the button label while pending', async () => {
      let resolveFetch: (v: DispatchOfp) => void = () => {}
      const dispatchFetchOfp = vi.fn(() => new Promise<DispatchOfp>((resolve) => (resolveFetch = resolve)))
      window.winglog = createWinglog({ dispatchFetchOfp })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      expect(screen.getByRole('button', { name: 'Fetching…' })).toBeDisabled()

      resolveFetch(makeOfp({ matchedAircraftId: null }))

      expect(await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Fetch latest OFP' })).toBeEnabled()
    })

    it('shows an error toast when fetching fails with an Error', async () => {
      window.winglog = createWinglog({
        dispatchFetchOfp: vi.fn().mockRejectedValue(new Error('no username set'))
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('no username set'))
    })

    it('shows an error toast with the stringified value when fetching fails with a non-Error', async () => {
      window.winglog = createWinglog({ dispatchFetchOfp: vi.fn().mockRejectedValue('offline') })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('offline'))
    })

    it('offers to save a custom airframe when the OFP used one not matching the fleet aircraft', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi
          .fn()
          .mockResolvedValue(
            makeOfp({ matchedAircraftId: 1, simbriefIsCustom: true, simbriefInternalId: 'CUSTOM99' })
          )
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      expect(
        await screen.findByText(/This plan used a custom SimBrief airframe not saved to G-ABCD\./)
      ).toBeInTheDocument()

      const aircraftUpdate = vi.fn().mockResolvedValue(makeAircraft({ simbriefAirframeId: 'CUSTOM99' }))
      window.winglog.aircraftUpdate = aircraftUpdate
      await user.click(screen.getByRole('button', { name: 'Save this airframe' }))

      await waitFor(() =>
        // Only the airframe, so a value sync brought since the list was read isn't put back.
        expect(aircraftUpdate).toHaveBeenCalledWith({
          id: 1,
          simbriefAirframeId: 'CUSTOM99'
        })
      )
      expect(toast.success).toHaveBeenCalledWith('Saved this airframe to G-ABCD.')
      expect(screen.queryByText(/This plan used a custom SimBrief airframe/)).not.toBeInTheDocument()
    })

    it('shows an error toast if saving the captured airframe fails', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi
          .fn()
          .mockResolvedValue(
            makeOfp({ matchedAircraftId: 1, simbriefIsCustom: true, simbriefInternalId: 'CUSTOM99' })
          ),
        aircraftUpdate: vi.fn().mockRejectedValue(new Error('db locked'))
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('button', { name: 'Save this airframe' })
      await user.click(screen.getByRole('button', { name: 'Save this airframe' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('db locked'))
    })

    it("warns when the OFP used SimBrief's default airframe instead of the matched aircraft's saved profile", async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft({ simbriefAirframeId: 'SAVED1' })]),
        dispatchFetchOfp: vi
          .fn()
          .mockResolvedValue(
            makeOfp({ matchedAircraftId: 1, simbriefIsCustom: false, simbriefInternalId: null })
          )
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      await waitFor(() =>
        expect(toast.warning).toHaveBeenCalledWith(
          'This plan used SimBrief’s default airframe, not G-ABCD’s saved profile (SAVED1). The saved ID may be wrong.'
        )
      )
    })

    it('prefers an aircraft already chosen in "Plan a flight" over the OFP\'s own registration match', async () => {
      const a1 = makeAircraft({ id: 1, registration: 'G-ABCD', simbriefAirframeId: null })
      const a2 = makeAircraft({ id: 2, registration: 'G-EFGH', simbriefAirframeId: null })
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([a1, a2]),
        dispatchFetchOfp: vi
          .fn()
          .mockResolvedValue(makeOfp({ matchedAircraftId: 2, aircraftRegistration: 'G-EFGH' }))
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })
      const fleetSelect = selectTriggerNear('Fleet aircraft')
      // The pre-chosen G-ABCD (id 1) stays selected rather than switching to the OFP's own
      // registration match (id 2) — the "Matches" light shows only once G-EFGH is the one chosen.
      expect(screen.queryByText('Matches')).not.toBeInTheDocument()
      await user.click(fleetSelect)
      await user.click(await screen.findByRole('option', { name: /G-EFGH/ }))
      expect(await within(fleetSelect).findByText(/G-EFGH/)).toBeInTheDocument()
      expect(screen.getByText('Matches')).toBeInTheDocument()
    })
  })

  describe('generating a plan', () => {
    it('prefills a scheduled departure and attaches its UUID when Fly saves the generated OFP', async () => {
      const departure = '2031-04-05T07:30:00.000Z'
      const held = {
        id: 123,
        uuid: 'scheduled-uuid',
        aircraftId: 1,
        depIcao: 'EGLL',
        arrIcao: 'EDDF',
        flightNumber: '02',
        scheduledOutUtc: departure,
        flightUuid: null,
        state: 'fly-now' as const
      }
      const api = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        scheduleList: vi.fn().mockResolvedValue([held])
      })
      window.winglog = api
      const user = userEvent.setup()
      render(
        <Harness
          scheduled={{
            operatorIcao: 'TAX',
            flight: held
          }}
        />
      )
      const generate = await screen.findByRole('button', { name: 'Generate…' })
      await waitFor(() => expect(generate).toBeEnabled())
      await user.click(generate)
      expect(api.dispatchGenerateOfp).toHaveBeenCalledWith(
        expect.objectContaining({
          origIcao: 'EGLL',
          destIcao: 'EDDF',
          flightNumber: '02',
          airlineIcao: 'TAX'
        })
      )
      await user.click(await screen.findByRole('button', { name: 'Fly' }))
      await waitFor(() =>
        expect(api.flightCreate).toHaveBeenCalledWith(
          expect.objectContaining({ scheduledFlightUuid: 'scheduled-uuid', aircraftId: 1 })
        )
      )
    })

    it('plans without the schedule link when its row was changed or deleted after Fly now', async () => {
      const departure = '2031-04-05T07:30:00.000Z'
      const held = {
        id: 123,
        uuid: 'scheduled-uuid',
        aircraftId: 1,
        depIcao: 'EGLL',
        arrIcao: 'EDDF',
        flightNumber: '02',
        scheduledOutUtc: departure,
        flightUuid: null,
        state: 'fly-now' as const
      }
      const api = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        // The destination was changed on the Schedule while Dispatch still held the old row.
        scheduleList: vi.fn().mockResolvedValue([{ ...held, arrIcao: 'EGPH' }])
      })
      window.winglog = api
      const user = userEvent.setup()
      render(
        <Harness
          scheduled={{
            operatorIcao: 'TAX',
            flight: held
          }}
        />
      )
      const generate = await screen.findByRole('button', { name: 'Generate…' })
      await waitFor(() => expect(generate).toBeEnabled())
      await user.click(generate)
      expect(api.dispatchGenerateOfp).toHaveBeenCalledWith(
        expect.objectContaining({
          origIcao: 'EGLL',
          destIcao: 'EDDF',
          flightNumber: '02',
          airlineIcao: 'TAX'
        })
      )
      await user.click(await screen.findByRole('button', { name: 'Fly' }))
      await waitFor(() =>
        expect(api.flightCreate).toHaveBeenCalledWith(
          expect.objectContaining({ aircraftId: 1, arrIcao: 'EDDF' })
        )
      )
      expect(vi.mocked(api.flightCreate).mock.calls[0][0].scheduledFlightUuid).toBeUndefined()
    })

    // R5: a plan made on SimBrief's own site keeps the scheduled flight's link when it is for the same route and aircraft.
    it.each([
      ['the scheduled route', 'EDDF', 'scheduled-uuid'],
      ['another route', 'EGPH', undefined]
    ])('links a fetched plan to the scheduled flight only for %s', async (_, arrIcao, expected) => {
      const held = {
        id: 123,
        uuid: 'scheduled-uuid',
        aircraftId: 1,
        depIcao: 'EGLL',
        arrIcao: 'EDDF',
        flightNumber: '02',
        scheduledOutUtc: '2031-04-05T07:30:00.000Z',
        flightUuid: null,
        state: 'fly-now' as const
      }
      const api = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        scheduleList: vi.fn().mockResolvedValue([held]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ depIcao: 'EGLL', arrIcao }))
      })
      window.winglog = api
      const user = userEvent.setup()
      render(<Harness scheduled={{ operatorIcao: 'TAX', flight: held }} />)
      await screen.findByRole('button', { name: 'Generate…' })
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      const fly = await screen.findByRole('button', { name: 'Fly' })
      await waitFor(() => expect(fly).toBeEnabled())
      await user.click(fly)
      await waitFor(() => expect(api.flightCreate).toHaveBeenCalled())
      expect(vi.mocked(api.flightCreate).mock.calls[0][0].scheduledFlightUuid).toBe(expected)
    })

    it('generates a plan, shows a success toast, and toggles the loading label', async () => {
      let resolveGenerate: (v: DispatchOfp) => void = () => {}
      const dispatchGenerateOfp = vi.fn(
        () => new Promise<DispatchOfp>((resolve) => (resolveGenerate = resolve))
      )
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchGenerateOfp
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))
      const destInput = within(
        screen.getByText('Destination', { selector: 'label' }).parentElement as HTMLElement
      ).getByRole('textbox')
      await user.type(destInput, 'EDDF')

      await user.click(screen.getByRole('button', { name: 'Generate…' }))
      expect(screen.getByRole('button', { name: 'Generating…' })).toBeDisabled()

      resolveGenerate(makeOfp())
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Plan generated.'))
      expect(dispatchGenerateOfp).toHaveBeenCalledWith(
        expect.objectContaining({
          origIcao: 'EGLL',
          destIcao: 'EDDF',
          flightNumber: null,
          airlineIcao: 'TAX'
        })
      )
    })

    it('shows an error toast when generation fails with an Error', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchGenerateOfp: vi.fn().mockRejectedValue(new Error('generation failed'))
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))
      const destInput = within(
        screen.getByText('Destination', { selector: 'label' }).parentElement as HTMLElement
      ).getByRole('textbox')
      await user.type(destInput, 'EDDF')
      await user.click(screen.getByRole('button', { name: 'Generate…' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('generation failed'))
    })

    it('shows an error toast with the stringified value when generation fails with a non-Error', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchGenerateOfp: vi.fn().mockRejectedValue('boom')
      })
      const user = userEvent.setup()
      render(<Harness />)

      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))
      const destInput = within(
        screen.getByText('Destination', { selector: 'label' }).parentElement as HTMLElement
      ).getByRole('textbox')
      await user.type(destInput, 'EDDF')
      await user.click(screen.getByRole('button', { name: 'Generate…' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('boom'))
    })
  })

  describe('OFP details panel', () => {
    it('renders full plan details, and "None" when there are no step climbs', async () => {
      window.winglog = createWinglog({
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ stepClimbs: [], costIndex: null }))
      })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })
      // Scoped to the "Steps" field specifically — the Procedures dropdowns elsewhere on
      // this page also render placeholder "None" text, making a bare getByText ambiguous.
      const stepsField = screen.getByText('Steps').parentElement as HTMLElement
      expect(within(stepsField).getByText('None')).toBeInTheDocument()
      expect(screen.getByText('—')).toBeInTheDocument()
    })

    it('renders the step climbs as one line when present', async () => {
      window.winglog = createWinglog({ dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()) })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })
      expect(screen.getByText(/ABCDE/)).toBeInTheDocument()
    })

    it('shows the OFP’s figures as hairline rows, under the weather', async () => {
      window.winglog = createWinglog({ dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()) })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })
      const figures = screen.getByText('Cost index').closest('dl') as HTMLElement
      expect([...figures.querySelectorAll('dt')].map((label) => label.textContent)).toContain('Planned fuel')
      expect(figures).toHaveClass('grid')
      // The weather panel comes first on the right, then the plan.
      const weather = screen.getByRole('tab', { name: 'Departure' })
      expect(weather.compareDocumentPosition(figures) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('marks the plan with a magenta rule, never magenta text, and draws the figures in the mono face', async () => {
      window.winglog = createWinglog({ dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()) })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })
      // Callum, 2026-11-06: the text on Dispatch is not coloured; the step climbs and the route carry a rule at their left
      // in the plan's colour; nothing says "from the OFP", the whole page is the OFP.
      const stepClimbs = screen.getByText(/ABCDE/)
      const route = screen.getByText('Route').nextElementSibling as HTMLElement
      for (const marked of [stepClimbs, route]) {
        expect(marked).toHaveClass('border-l-[3px]', 'border-plan')
        expect(marked).not.toHaveClass('text-plan')
      }
      expect(screen.queryByText(/from the OFP/)).not.toBeInTheDocument()
      expect(screen.getByText('Cost index').nextElementSibling).toHaveClass('font-mono')
    })

    it('reminds which stand the aircraft last parked at when departing from that airport (stand-positions.md)', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        fleetListLastParked: vi.fn().mockResolvedValue([{ aircraftId: 1, icao: 'EGLL', stand: '522' }]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp())
      })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      expect(
        await screen.findByText('Last parked here at stand 522 — choose it as your starting gate in MSFS.')
      ).toBeInTheDocument()
    })

    it('says nothing about a stand at another airport', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        fleetListLastParked: vi.fn().mockResolvedValue([{ aircraftId: 1, icao: 'VHHH', stand: 'N32' }]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp())
      })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })
      expect(screen.queryByText(/Last parked here/)).not.toBeInTheDocument()
    })

    it('shows a hint when no fleet aircraft matches the OFP registration', async () => {
      window.winglog = createWinglog({
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: null }))
      })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      expect(await screen.findByText(/No fleet aircraft matches tail G-ABCD/)).toBeInTheDocument()
    })

    it('unloading the plan is done via Discard plan, and the panel resets', async () => {
      window.winglog = createWinglog({ dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()) })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })

      await user.click(screen.getByRole('button', { name: 'Discard plan' }))
      const dialog = screen.getByRole('alertdialog')
      expect(within(dialog).getByText('Discard this plan?')).toBeInTheDocument()
      expect(within(dialog).getByText('You can fetch it again from SimBrief.')).toBeInTheDocument()
      await user.click(within(dialog).getByText('Discard plan'))

      expect(screen.queryByRole('heading', { name: 'TA100 · EGLL → EDDF' })).not.toBeInTheDocument()
    })

    it('sets Discard plan apart from Fly and keeps it plain, in its button and its confirmation (glass round 4, decision 8)', async () => {
      window.winglog = createWinglog({ dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()) })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })

      const actions = screen.getByTestId('ofp-actions')
      const buttons = within(actions).getAllByRole('button')
      expect(buttons.map((b) => b.textContent)).toEqual(['Discard plan', 'Fly'])
      expect(buttons[0]).not.toHaveClass('text-destructive')
      expect(buttons[1]).toHaveClass('ml-auto')

      await user.click(buttons[0]!)
      const confirm = within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard plan' })
      expect(confirm).not.toHaveClass('text-destructive')
    })

    it('keeps the plan when discard is cancelled', async () => {
      window.winglog = createWinglog({ dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()) })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })

      await user.click(screen.getByRole('button', { name: 'Discard plan' }))
      await user.click(screen.getByRole('button', { name: 'Back' }))

      expect(screen.getByRole('heading', { name: 'TA100 · EGLL → EDDF' })).toBeInTheDocument()
    })

    it('opens the OFP PDF and shows nothing extra when one is available', async () => {
      const dispatchOpenOfpPdf = vi.fn().mockResolvedValue(true)
      window.winglog = createWinglog({
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()),
        dispatchOpenOfpPdf
      })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })

      await user.click(screen.getByRole('button', { name: 'View OFP PDF' }))

      await waitFor(() => expect(dispatchOpenOfpPdf).toHaveBeenCalledWith('{}'))
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('offers to file the plan on a network, passing the OFP it holds and the network chosen', async () => {
      const onlinePrefileFromOfp = vi.fn().mockResolvedValue(true)
      window.winglog = createWinglog({
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()),
        settingsGetOnlineNetwork: vi.fn().mockResolvedValue({
          network: 'ivao',
          vatsimCid: null,
          ivaoVid: '654321',
          keepBeyondAtcOnline: false,
          simTrafficButton: true
        }),
        onlinePrefileFromOfp
      })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })

      await user.click(await screen.findByRole('button', { name: 'File on IVAO' }))

      await waitFor(() => expect(onlinePrefileFromOfp).toHaveBeenCalledWith('{}', 'ivao'))
    })

    it('has no File button while no network is chosen', async () => {
      const settingsGetOnlineNetwork = vi.fn().mockResolvedValue({
        network: null,
        vatsimCid: null,
        ivaoVid: null,
        keepBeyondAtcOnline: false,
        simTrafficButton: true
      })
      window.winglog = createWinglog({
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()),
        settingsGetOnlineNetwork
      })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })
      await waitFor(() => expect(settingsGetOnlineNetwork).toHaveBeenCalled())
      expect(screen.queryByRole('button', { name: /File on/ })).not.toBeInTheDocument()
    })

    it('shows an error toast when no OFP PDF is available', async () => {
      window.winglog = createWinglog({
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp()),
        dispatchOpenOfpPdf: vi.fn().mockResolvedValue(false)
      })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })

      await user.click(screen.getByRole('button', { name: 'View OFP PDF' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No OFP PDF available for this plan.'))
    })
  })

  // desk-test-2026-12-07.md step 4: during a flight, Dispatch keeps the flight's plan whatever is tried over it.
  describe('a flight going, and another plan tried', () => {
    const flying = makeOfp({ ofpId: 'flying' })
    const heading = (): HTMLElement => screen.getByRole('heading', { name: 'TA100 · EGLL → EDDF' })

    it('keeps the flight’s plan when a fetch fails', async () => {
      window.winglog = createWinglog({ dispatchFetchOfp: vi.fn().mockRejectedValue(new Error('no network')) })
      const user = userEvent.setup()
      render(<Harness initialOfp={flying} initialDispatchedOfpId="flying" />)

      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('no network'))
      expect(heading()).toBeInTheDocument()
      expect(screen.getByText('Flying')).toBeInTheDocument()
    })

    it('keeps the flight’s plan when Generate fails', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchGenerateOfp: vi.fn().mockRejectedValue(new Error('generation failed'))
      })
      const user = userEvent.setup()
      render(<Harness initialOfp={flying} initialDispatchedOfpId="flying" />)
      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-ABCD/ }))
      const destination = screen.getByText('Destination', { selector: 'label' }).parentElement as HTMLElement
      await user.type(within(destination).getByRole('textbox'), 'EDDF')

      await user.click(screen.getByRole('button', { name: 'Generate…' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('generation failed'))
      expect(heading()).toBeInTheDocument()
      expect(screen.getByText('Flying')).toBeInTheDocument()
    })

    it('leaves the plan up while the next one is being fetched, but not to be flown or discarded', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi
          .fn()
          .mockResolvedValueOnce(makeOfp({ matchedAircraftId: 1 }))
          .mockReturnValue(new Promise(() => undefined))
      })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Fly' })).toBeEnabled())

      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))

      expect(heading()).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Fly' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Discard plan' })).toBeDisabled()
    })

    it('shows the flight’s plan again when a plan fetched over it is discarded', async () => {
      window.winglog = createWinglog({
        dispatchGetInProgressFlight: vi.fn().mockResolvedValue({ flight: makeFlight(), ofp: flying }),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ ofpId: 'next', arrIcao: 'LFPG' })),
        onTrackingPoint: vi.fn(() => () => undefined),
        trackingGetProcedureSelection: vi.fn().mockResolvedValue(null),
        onProcedureSelection: vi.fn(() => () => undefined),
        onDataChanged: vi.fn(() => () => undefined)
      })
      const user = userEvent.setup()
      render(<WiredHarness />)
      expect(await screen.findByText('Flying')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → LFPG' })

      await user.click(screen.getByRole('button', { name: 'Discard plan' }))
      await user.click(within(screen.getByRole('alertdialog')).getByText('Discard plan'))

      expect(await screen.findByText('Flying')).toBeInTheDocument()
      expect(heading()).toBeInTheDocument()
    })
  })

  describe('data from another computer', () => {
    it('reads the last-parked stands again with the other lists', async () => {
      let change: () => void = () => {}
      const fleetListLastParked = vi.fn().mockResolvedValue([])
      window.winglog = createWinglog({
        fleetListLastParked,
        onDataChanged: vi.fn((listener: () => void) => {
          change = listener
          return () => undefined
        })
      })
      render(<Harness />)
      await waitFor(() => expect(fleetListLastParked).toHaveBeenCalled())
      const before = fleetListLastParked.mock.calls.length
      act(change)
      await waitFor(() => expect(fleetListLastParked.mock.calls.length).toBeGreaterThan(before))
    })
  })

  describe('the aircraft of a plan', () => {
    const second = () => makeAircraft({ id: 2, registration: 'G-EFGH' })

    it('keeps the aircraft picked in the plan form when Dispatch is left and opened again', async () => {
      const flightCreate = vi.fn().mockResolvedValue(makeFlight())
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft(), second()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        flightCreate,
        trackingGetActive: vi.fn().mockResolvedValue(null),
        flightList: vi.fn().mockResolvedValue([])
      })
      const user = userEvent.setup()
      function Tabbed(): React.JSX.Element {
        const [ofp, setOfp] = useState<DispatchOfp | null>(null)
        const [shown, setShown] = useState(true)
        return (
          <>
            <button onClick={() => setShown((was) => !was)}>switch tab</button>
            {shown && <Harness initialOfp={ofp} onOfpChangeSpy={setOfp} />}
          </>
        )
      }
      render(<Tabbed />)
      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-EFGH/ }))
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('button', { name: 'Fly' })
      await user.click(screen.getByRole('button', { name: 'switch tab' }))
      await user.click(screen.getByRole('button', { name: 'switch tab' }))
      await user.click(await screen.findByRole('button', { name: 'Fly' }))
      await waitFor(() =>
        expect(flightCreate).toHaveBeenCalledWith(expect.objectContaining({ aircraftId: 2 }))
      )
    })

    it('follows the next plan’s match rather than keeping the last one', async () => {
      const dispatchFetchOfp = vi
        .fn()
        .mockResolvedValueOnce(makeOfp({ matchedAircraftId: 1 }))
        .mockResolvedValueOnce(makeOfp({ ofpId: 'next', matchedAircraftId: 2 }))
      const flightCreate = vi.fn().mockResolvedValue(makeFlight())
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft(), second()]),
        dispatchFetchOfp,
        flightCreate,
        trackingGetActive: vi.fn().mockResolvedValue(null),
        flightList: vi.fn().mockResolvedValue([])
      })
      const user = userEvent.setup()
      render(<Harness />)
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('button', { name: 'Fly' })
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await waitFor(() => expect(dispatchFetchOfp).toHaveBeenCalledTimes(2))
      await user.click(screen.getByRole('button', { name: 'Fly' }))
      await waitFor(() =>
        expect(flightCreate).toHaveBeenCalledWith(expect.objectContaining({ aircraftId: 2 }))
      )
    })
  })

  describe('flying a plan', () => {
    async function loadOfpAndPickAircraft(): Promise<void> {
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      await screen.findByRole('heading', { name: 'TA100 · EGLL → EDDF' })
    }

    it('flies immediately (no confirmation) when nothing else is in progress', async () => {
      const onPlanned = vi.fn()
      const flightCreate = vi.fn().mockResolvedValue(makeFlight())
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        trackingGetActive: vi.fn().mockResolvedValue(null),
        flightList: vi.fn().mockResolvedValue([]),
        flightCreate
      })
      const user = userEvent.setup()
      render(<Harness onPlanned={onPlanned} />)
      await loadOfpAndPickAircraft()

      await user.click(screen.getByRole('button', { name: 'Fly' }))

      await waitFor(() =>
        expect(flightCreate).toHaveBeenCalledWith(
          expect.objectContaining({
            aircraftId: 1,
            flightNumber: 'TA100',
            depIcao: 'EGLL',
            selectedDepartureRunway: null,
            selectedApproachIdent: null
          })
        )
      )
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(onPlanned).toHaveBeenCalled()
      // The "Plan a flight" panel resets back to its empty state.
      expect(screen.getByText('— select —')).toBeInTheDocument()
    })

    it('marks the flight as already flying once saved, hiding the fleet-aircraft picker', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        flightCreate: vi.fn().mockResolvedValue(makeFlight())
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()
      expect(screen.getByRole('button', { name: 'Discard plan' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Fly' }))

      expect(await screen.findByText('Flying')).toBeInTheDocument()
      expect(screen.queryByText('Fleet aircraft')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Fly' })).toBeDisabled()
      // The flight is cancelled with Cancel flight; discarding the plan would only have hidden it here.
      expect(screen.queryByRole('button', { name: 'Discard plan' })).not.toBeInTheDocument()
    })

    it('offers no Discard plan on a flight already going when Dispatch opens, and offers it again for the next plan fetched', async () => {
      window.winglog = createWinglog({
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ ofpId: 'next-plan' }))
      })
      const user = userEvent.setup()
      render(<Harness initialOfp={makeOfp({ ofpId: 'flying' })} initialDispatchedOfpId="flying" />)
      expect(screen.getByRole('heading', { name: 'TA100 · EGLL → EDDF' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Discard plan' })).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Fetch latest OFP' }))
      expect(await screen.findByRole('button', { name: 'Discard plan' })).toBeInTheDocument()
    })

    // The logo beside the flight number once the plan is a flight (flight-447-notes step 3).
    const logoBeside = (heading: string): HTMLImageElement | null | undefined =>
      screen.getByRole('heading', { name: heading }).parentElement?.querySelector('img')

    it("keeps the airline's logo beside the flight number once the plan is flying (flight-447-notes step 3)", async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        flightCreate: vi.fn().mockResolvedValue(makeFlight())
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()
      expect(logoBeside('TA100 · EGLL → EDDF')).toHaveAttribute(
        'src',
        'https://images.kiwi.com/airlines/32/TA.png'
      )
      await user.click(screen.getByRole('button', { name: 'Fly' }))

      expect(await screen.findByText('Flying')).toBeInTheDocument()
      expect(logoBeside('TA100 · EGLL → EDDF')).toHaveAttribute(
        'src',
        'https://images.kiwi.com/airlines/32/TA.png'
      )
    })

    it("keeps the logo of the aircraft chosen, not the OFP's registration match, once flying", async () => {
      const chosen = makeAircraft({ id: 2, registration: 'G-EFGH', operatorIata: 'BA' })
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft(), chosen]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        flightCreate: vi.fn().mockResolvedValue(makeFlight({ aircraftId: 2 }))
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()
      await user.click(selectTriggerNear('Fleet aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-EFGH/ }))
      await user.click(screen.getByRole('button', { name: 'Fly' }))

      expect(await screen.findByText('Flying')).toBeInTheDocument()
      expect(logoBeside('TA100 · EGLL → EDDF')).toHaveAttribute(
        'src',
        'https://images.kiwi.com/airlines/32/BA.png'
      )
    })

    it('shows the logo for a flying plan the page opens on (another tab and back, a restart, the twin)', async () => {
      window.winglog = createWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft()]) })
      const ofp = makeOfp({ matchedAircraftId: 1 })
      render(<Harness initialOfp={ofp} initialDispatchedOfpId={ofp.ofpId} />)

      await waitFor(() =>
        expect(logoBeside('TA100 · EGLL → EDDF')).toHaveAttribute(
          'src',
          'https://images.kiwi.com/airlines/32/TA.png'
        )
      )
    })

    it("keeps the flying plan's logo while the next plan's aircraft is chosen above it", async () => {
      const next = makeAircraft({ id: 2, registration: 'G-EFGH', operatorIata: 'KL' })
      window.winglog = createWinglog({ aircraftList: vi.fn().mockResolvedValue([makeAircraft(), next]) })
      const ofp = makeOfp({ matchedAircraftId: 1 })
      const user = userEvent.setup()
      render(<Harness initialOfp={ofp} initialDispatchedOfpId={ofp.ofpId} />)
      await user.click(selectTriggerNear('Aircraft'))
      await user.click(await screen.findByRole('option', { name: /G-EFGH/ }))

      expect(logoBeside('TA100 · EGLL → EDDF')).toHaveAttribute(
        'src',
        'https://images.kiwi.com/airlines/32/TA.png'
      )
    })

    it('offers no other plan while Fly is saving the one shown', async () => {
      let saved: (flight: unknown) => void = () => undefined
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        flightCreate: vi.fn().mockReturnValue(new Promise((resolve) => (saved = resolve)))
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()
      await user.click(screen.getByRole('button', { name: 'Fly' }))

      expect(screen.getByRole('button', { name: 'Fetch latest OFP' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Generate…' })).toBeDisabled()
      saved(makeFlight())
      expect(await screen.findByText('Flying')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Fetch latest OFP' })).toBeEnabled()
    })

    it('confirms before abandoning the flight currently being tracked', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        trackingGetActive: vi.fn().mockResolvedValue({ flightId: 5, phase: 'cruise' }),
        flightList: vi.fn().mockResolvedValue([makeFlight({ id: 5, status: 'active', flightNumber: null })])
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()

      await user.click(screen.getByRole('button', { name: 'Fly' }))

      const dialog = await screen.findByRole('alertdialog')
      expect(
        within(dialog).getByText('This will delete the flight currently being tracked, EGLL → EDDF.')
      ).toBeInTheDocument()
      await user.click(within(dialog).getByText('Back'))

      expect(window.winglog.flightCreate).not.toHaveBeenCalled()
    })

    it('confirming the active-flight warning flies the plan', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        trackingGetActive: vi.fn().mockResolvedValue({ flightId: 5, phase: 'cruise' }),
        flightList: vi.fn().mockResolvedValue([makeFlight({ id: 5, status: 'active', flightNumber: 'BA9' })]),
        flightCreate: vi.fn().mockResolvedValue(makeFlight())
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()

      await user.click(screen.getByRole('button', { name: 'Fly' }))
      const dialog = await screen.findByRole('alertdialog')
      expect(
        within(dialog).getByText('This will delete the flight currently being tracked, BA9.')
      ).toBeInTheDocument()
      await user.click(within(dialog).getByText('Fly'))

      await waitFor(() => expect(window.winglog.flightCreate).toHaveBeenCalled())
    })

    it('warns about a single other planned flight, naming it by route when it has no flight number', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        trackingGetActive: vi.fn().mockResolvedValue(null),
        flightList: vi.fn().mockResolvedValue([makeFlight({ id: 7, status: 'planned', flightNumber: null })])
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()

      await user.click(screen.getByRole('button', { name: 'Fly' }))
      const dialog = await screen.findByRole('alertdialog')
      expect(
        within(dialog).getByText('This will abandon the other planned flight, EGLL → EDDF.')
      ).toBeInTheDocument()
    })

    it('warns about a single other planned flight by flight number when it has one', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        trackingGetActive: vi.fn().mockResolvedValue(null),
        flightList: vi
          .fn()
          .mockResolvedValue([makeFlight({ id: 7, status: 'planned', flightNumber: 'BA10' })])
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()

      await user.click(screen.getByRole('button', { name: 'Fly' }))
      const dialog = await screen.findByRole('alertdialog')
      expect(
        within(dialog).getByText('This will abandon the other planned flight, BA10.')
      ).toBeInTheDocument()
    })

    it('warns about multiple other planned flights with a count', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        trackingGetActive: vi.fn().mockResolvedValue(null),
        flightList: vi
          .fn()
          .mockResolvedValue([
            makeFlight({ id: 7, status: 'planned' }),
            makeFlight({ id: 8, status: 'planned' })
          ])
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()

      await user.click(screen.getByRole('button', { name: 'Fly' }))
      const dialog = await screen.findByRole('alertdialog')
      expect(within(dialog).getByText('This will abandon 2 other planned flights.')).toBeInTheDocument()
    })

    it('shows an error toast when saving the flight fails with an Error, and resets the Starting… label', async () => {
      let rejectCreate: (err: unknown) => void = () => {}
      const flightCreate = vi.fn(() => new Promise((_resolve, reject) => (rejectCreate = reject)))
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        flightCreate
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()

      await user.click(screen.getByRole('button', { name: 'Fly' }))
      expect(screen.getByRole('button', { name: 'Starting…' })).toBeDisabled()
      rejectCreate(new Error('save failed'))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('save failed'))
      expect(await screen.findByRole('button', { name: 'Fly' })).toBeEnabled()
    })

    it('shows an error toast with a stringified value when saving fails with a non-Error', async () => {
      window.winglog = createWinglog({
        aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
        dispatchFetchOfp: vi.fn().mockResolvedValue(makeOfp({ matchedAircraftId: 1 })),
        flightCreate: vi.fn().mockRejectedValue('disk full')
      })
      const user = userEvent.setup()
      render(<Harness />)
      await loadOfpAndPickAircraft()

      await user.click(screen.getByRole('button', { name: 'Fly' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('disk full'))
    })
  })

  it("suggests the plan's approach in the Procedures card, which SimBrief never plans", async () => {
    window.winglog = createWinglog({
      navdataListApproaches: vi.fn().mockResolvedValue([
        { identifier: 'RNAV Z 25R', transition: null },
        { identifier: 'ILS 25R', transition: null }
      ])
    })
    render(<Harness initialOfp={makeOfp()} />)
    await waitFor(() => expect(selectTriggerNear('Approach')).toHaveTextContent('ILS 25R'))
  })

  it('warns in the Procedures card when the plan was made with a different AIRAC cycle from the sim’s', async () => {
    window.winglog = createWinglog({
      navdataGetStatus: vi.fn().mockResolvedValue({
        source: 'navigraph',
        cycle: '2611',
        revision: '1',
        validTo: '2026-11-25',
        calendarCycle: '2611',
        state: 'current'
      })
    })
    render(<Harness initialOfp={makeOfp({ airac: '2610' })} />)
    expect(
      await screen.findByText(/This plan was made with AIRAC 2610, but your sim has 2611/)
    ).toBeInTheDocument()
  })

  it('says nothing about the cycle when the plan and the sim agree', async () => {
    const navdataGetStatus = vi.fn().mockResolvedValue({
      source: 'navigraph',
      cycle: '2611',
      revision: '1',
      validTo: '2026-11-25',
      calendarCycle: '2611',
      state: 'current'
    })
    window.winglog = createWinglog({ navdataGetStatus })
    render(<Harness initialOfp={makeOfp({ airac: '2611' })} />)
    await waitFor(() => expect(navdataGetStatus).toHaveBeenCalled())
    expect(screen.queryByText(/This plan was made with AIRAC/)).not.toBeInTheDocument()
  })

  it('allows opening and setting an Advanced dispatch option, reflected in the button label', async () => {
    const user = userEvent.setup()
    render(<Harness />)

    expect(screen.getByRole('button', { name: 'Advanced' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Advanced' }))

    expect(screen.getByText('Advanced dispatch options')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Passengers'), '150')
    await user.click(screen.getByRole('button', { name: /Done \(1 set\)/ }))

    expect(screen.getByRole('button', { name: 'Advanced (1)' })).toBeInTheDocument()
  })
})
