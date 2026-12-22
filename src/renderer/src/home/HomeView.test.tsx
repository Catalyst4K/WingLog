/** Home, rendered for real with only `window.winglog` mocked (docs home-page.md, step 2; glass round 4, board 02). */

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppCapabilities, FlightSuggestions, HostLinkStatus, WingLogApi } from '@shared/ipc'
import { CapabilitiesContext } from '../app/capabilities-context'
import { HomeView } from './HomeView'
import { FlightTimesContext } from '../app/flight-times-context'
import i18n from '../i18n'
import { FADE_BACK_DELAY_MS } from './use-glass-fade'
import {
  EMPTY_HOME_STATS,
  EMPTY_ROUTE_MAP,
  HOME_STATS,
  ROUTE_MAP,
  makeAircraft,
  makeLanding,
  makeLogbookFlight
} from './test-home-data'

const SUGGESTIONS: FlightSuggestions = {
  from: 'VHHH',
  fromPosition: { lat: 22.3089, lon: 113.915 },
  suggestions: [
    { icao: 'WSSS', flights: 8, averageBlockMinutes: 232, lastFlownUtc: '2026-12-10T10:00:00.000Z' },
    { icao: 'RPLL', flights: 7, averageBlockMinutes: 118, lastFlownUtc: '2026-12-01T10:00:00.000Z' }
  ]
}

const PLACES: Record<string, { name: string; municipality: string | null }> = {
  VHHH: { name: 'Hong Kong International Airport', municipality: 'Hong Kong' },
  WSSS: { name: 'Singapore Changi Airport', municipality: 'Singapore' },
  RPLL: { name: 'Ninoy Aquino International Airport', municipality: null },
  EGLL: { name: 'London Heathrow Airport', municipality: 'London' }
}

/** A sim PC with a small logbook, nothing planned; `overrides` change what it answers. */
function setWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  const api = {
    logbookGetRouteMap: vi.fn().mockResolvedValue(ROUTE_MAP),
    logbookGetHomeStats: vi.fn().mockResolvedValue(HOME_STATS),
    logbookGetSuggestions: vi.fn().mockResolvedValue(SUGGESTIONS),
    // Track's list of every flight: the completed ones only, so no flight now.
    flightList: vi.fn().mockResolvedValue([makeLogbookFlight({ id: 3 })]),
    logbookListCompletedFlights: vi
      .fn()
      .mockResolvedValue([
        makeLogbookFlight({ id: 2, flightNumber: 'BAW224', actualInUtc: '2026-10-19T08:00:00.000Z' }),
        makeLogbookFlight({ id: 3 })
      ]),
    aircraftList: vi.fn().mockResolvedValue([makeAircraft()]),
    logbookListFlightScores: vi.fn().mockResolvedValue([{ flightId: 3, score: 86, landingCount: 2 }]),
    logbookListLandings: vi
      .fn()
      .mockResolvedValue([
        makeLanding({ seq: 2, runwayIdent: '07R' }),
        makeLanding({ seq: 1, runwayIdent: '25L', verticalSpeedMs: -3 })
      ]),
    logbookGreatCircleRoute: vi.fn().mockResolvedValue([
      [-0.461941, 51.4706],
      [50, 45],
      [113.915, 22.3089]
    ]),
    airportSearch: vi.fn(async (code: string) => {
      const place = PLACES[code]
      return place ? [{ icao: code, isoCountry: 'XX', ...place }] : []
    }),
    hostLinkGetStatus: vi.fn().mockResolvedValue({ state: 'unpaired', address: null, paired: false }),
    onHostLinkStatus: vi.fn(() => () => {}),
    ...overrides
  } as Partial<WingLogApi>
  window.winglog = api as WingLogApi
  return api as WingLogApi
}

function renderHome(capabilities?: AppCapabilities, hasDraft = false) {
  const actions = {
    onOpenTrack: vi.fn(),
    onOpenDispatch: vi.fn(),
    onPlanRoute: vi.fn(),
    onOpenFlight: vi.fn(),
    onOpenStats: vi.fn(),
    onConnect: vi.fn()
  }
  const view = <HomeView {...actions} hasDraft={hasDraft} />
  render(
    capabilities ? (
      <CapabilitiesContext.Provider value={capabilities}>{view}</CapabilitiesContext.Provider>
    ) : (
      view
    )
  )
  return actions
}

beforeEach(() => {
  setWinglog()
  // The first fact the logbook can give: Most flown.
  vi.spyOn(Math, 'random').mockReturnValue(0)
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await i18n.changeLanguage('en')
})

describe('HomeView', () => {
  it('shows the totals large, then airports, aircraft and one fact, and opens the Stats tab from them', async () => {
    const actions = renderHome()
    const totals = await screen.findByRole('button', { name: /flights/ })
    expect(within(totals).getByText('4')).toBeInTheDocument()
    expect(within(totals).getByText('35')).toBeInTheDocument() // 2,105 minutes: 35 whole block hours
    expect(within(totals).getByText('16,960')).toBeInTheDocument()
    expect(totals).toHaveTextContent('3 airports · 2 aircraft · Most flown EGLL ⇄ VHHH, 2 times')
    await userEvent.click(totals)
    expect(actions.onOpenStats).toHaveBeenCalledTimes(1)
  })

  it.each([
    [0, 'Most flown EGLL'],
    [1, 'Longest BAW31'],
    [2, 'Favourite type A35K'],
    [3, 'Most flown aircraft G-XWBS'],
    [4, 'Most visited VHHH'],
    [5, 'Countries visited 3'],
    [6, 'First flight BAW224, Oct 19, 2026']
  ])('shows rotating fact %i in the totals', async (index, fact) => {
    vi.mocked(Math.random).mockReturnValue((index + 0.5) / 7)
    renderHome()
    const totals = await screen.findByRole('button', { name: /flights/ })
    expect(totals).toHaveTextContent(fact)
    expect(screen.getByTestId('home-flight-pane')).toContainElement(
      screen.getByRole('heading', { name: 'Last flight' })
    )
  })

  it('shows the last flight with its aircraft, block time, last touchdown and score, and opens it in the Logbook', async () => {
    const actions = renderHome()
    const last = await screen.findByRole('button', { name: /BAW31/ })
    expect(last).toHaveTextContent('EGLL → VHHH')
    expect(last).toHaveTextContent('A35K · G-XWBS · Block 12:22')
    expect(last).toHaveTextContent('Landing -142 fpm · 07R · score 86')
    await userEvent.click(last)
    expect(actions.onOpenFlight).toHaveBeenCalledWith(3)
    // Read for the newest flight only.
    expect(window.winglog.logbookListLandings).toHaveBeenCalledWith(3)
  })

  it('writes the last flight’s day in German and in local time when that is chosen', async () => {
    // 23:30 UTC on 17 December: already the 18th in Hong Kong.
    vi.stubGlobal('navigator', { languages: ['de-DE'] })
    vi.stubEnv('TZ', 'Asia/Hong_Kong')
    await i18n.changeLanguage('de')
    setWinglog({
      logbookListCompletedFlights: vi
        .fn()
        .mockResolvedValue([makeLogbookFlight({ id: 3, actualInUtc: '2026-12-17T23:30:00.000Z' })])
    })
    render(
      <FlightTimesContext.Provider value="local">
        <HomeView
          hasDraft={false}
          onOpenTrack={vi.fn()}
          onOpenDispatch={vi.fn()}
          onPlanRoute={vi.fn()}
          onOpenFlight={vi.fn()}
          onOpenStats={vi.fn()}
          onConnect={vi.fn()}
        />
      </FlightTimesContext.Provider>
    )
    const last = await screen.findByRole('button', { name: /BAW31/ })
    expect(screen.getByTestId('home-flight-pane')).toHaveTextContent(/18\. Dez/)
    expect(last).toHaveTextContent('12:22')
  })

  it('suggests where to fly from the current airport, most flown first, each planning its own route', async () => {
    const actions = renderHome()
    expect(await screen.findByRole('heading', { name: 'From Hong Kong · VHHH' })).toBeInTheDocument()
    expect(screen.getByText('most flown first')).toBeInTheDocument()
    const singapore = screen.getByRole('button', { name: /WSSS/ })
    expect(singapore).toHaveTextContent('WSSSSingapore8 times · 3:52')
    // No town for Manila's airport in the list: its own name.
    expect(screen.getByRole('button', { name: /RPLL/ })).toHaveTextContent(
      'Ninoy Aquino International Airport'
    )
    await userEvent.click(singapore)
    expect(actions.onPlanRoute).toHaveBeenLastCalledWith({ depIcao: 'VHHH', arrIcao: 'WSSS' })
    await userEvent.click(screen.getByRole('button', { name: /RPLL/ }))
    expect(actions.onPlanRoute).toHaveBeenLastCalledWith({ depIcao: 'VHHH', arrIcao: 'RPLL' })
  })

  it('asks before a suggestion replaces the draft in Dispatch', async () => {
    const actions = renderHome(undefined, true)
    await userEvent.click(await screen.findByRole('button', { name: /WSSS/ }))
    const ask = within(screen.getByRole('alertdialog', { name: 'Replace the plan in Dispatch?' }))
    expect(ask.getByText(/The flight to WSSS will replace/)).toBeInTheDocument()
    await userEvent.click(ask.getByRole('button', { name: 'Back' }))
    expect(actions.onPlanRoute).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /WSSS/ }))
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Replace plan' })
    )
    expect(actions.onPlanRoute).toHaveBeenCalledWith({ depIcao: 'VHHH', arrIcao: 'WSSS' })
  })

  it('says so when nothing has been flown from the current airport yet', async () => {
    setWinglog({
      logbookGetSuggestions: vi
        .fn()
        .mockResolvedValue({ ...SUGGESTIONS, from: 'XXXX', fromPosition: null, suggestions: [] })
    })
    renderHome()
    expect(await screen.findByRole('heading', { name: 'From XXXX' })).toBeInTheDocument()
    expect(screen.getByText('No flights from here yet.')).toBeInTheDocument()
  })

  it('puts the flight now on top with Open Track, and draws it on the globe, even planned with no OFP', async () => {
    setWinglog({
      // Planned without SimBrief: no OFP, which Dispatch's own in-progress read would leave out.
      flightList: vi.fn().mockResolvedValue([
        makeLogbookFlight({
          id: 9,
          status: 'planned',
          actualInUtc: null,
          blockMinutes: null,
          hasOfp: false
        }),
        makeLogbookFlight({ id: 3 })
      ])
    })
    const actions = renderHome()
    expect(await screen.findByRole('heading', { name: 'Flight now' })).toBeInTheDocument()
    expect(screen.getByText('Planned')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Open Track' }))
    expect(actions.onOpenTrack).toHaveBeenCalledTimes(1)
    expect(window.winglog.logbookGreatCircleRoute).toHaveBeenCalledWith('EGLL', 'VHHH')
  })

  it('says Flying for a flight under way', async () => {
    setWinglog({
      flightList: vi.fn().mockResolvedValue([makeLogbookFlight({ id: 9, status: 'active' })])
    })
    renderHome()
    expect(await screen.findByText('Flying')).toBeInTheDocument()
  })

  it('shows an empty logbook as the page at zero, each section saying what fills it, Open Dispatch first', async () => {
    setWinglog({
      logbookGetRouteMap: vi.fn().mockResolvedValue(EMPTY_ROUTE_MAP),
      logbookGetHomeStats: vi.fn().mockResolvedValue(EMPTY_HOME_STATS),
      logbookGetSuggestions: vi.fn().mockResolvedValue({
        from: 'EGLL',
        fromPosition: { lat: 51.4706, lon: -0.461941 },
        suggestions: []
      }),
      logbookListCompletedFlights: vi.fn().mockResolvedValue([]),
      logbookListFlightScores: vi.fn().mockResolvedValue([])
    })
    const actions = renderHome()
    const totals = await screen.findByRole('button', { name: /flights/ })
    expect(totals).toHaveTextContent('0flights0block hours0nm')
    expect(totals).toHaveTextContent('0 airports · 0 aircraft · Your records start with your first flight')
    expect(
      screen.getByText('None yet. Plan your first flight in Dispatch, then fly it with WingLog open.')
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'From London · EGLL' })).toBeInTheDocument()
    expect(screen.getByText('Your routes from here show up after your first flight.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Open Dispatch' }))
    expect(actions.onOpenDispatch).toHaveBeenCalledTimes(1)
    expect(window.winglog.logbookListLandings).not.toHaveBeenCalled()
    // The globe is turned to the current airport, with nothing drawn between airports yet.
    expect(screen.getByRole('img', { name: '0 routes on the globe' })).toBeInTheDocument()
  })

  it('says From the current airport when there is none at all', async () => {
    setWinglog({
      logbookGetHomeStats: vi.fn().mockResolvedValue(EMPTY_HOME_STATS),
      logbookGetSuggestions: vi.fn().mockResolvedValue({ from: null, fromPosition: null, suggestions: [] }),
      logbookListCompletedFlights: vi.fn().mockResolvedValue([])
    })
    renderHome()
    expect(await screen.findByRole('heading', { name: 'From the current airport' })).toBeInTheDocument()
  })

  it('says so when the logbook can’t be read, and reads it again on Try again', async () => {
    const appLogRendererError = vi.fn().mockResolvedValue(undefined)
    setWinglog({
      appLogRendererError,
      logbookGetHomeStats: vi
        .fn()
        .mockRejectedValueOnce(new Error('database locked'))
        .mockResolvedValue(HOME_STATS)
    })
    renderHome()
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't read your logbook.")
    expect(appLogRendererError).toHaveBeenCalledWith('HomeView reload', 'database locked')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Last flight' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('still shows the page when only a detail can’t be read: the score, the touchdown or a place name', async () => {
    setWinglog({
      appLogRendererError: vi.fn().mockResolvedValue(undefined),
      logbookListFlightScores: vi.fn().mockRejectedValue(new Error('no scores')),
      logbookListLandings: vi.fn().mockRejectedValue(new Error('no landings')),
      airportSearch: vi.fn().mockRejectedValue(new Error('no airports'))
    })
    renderHome()
    const last = await screen.findByRole('button', { name: /BAW31/ })
    expect(last).toHaveTextContent('A35K · G-XWBS · Block 12:22')
    expect(last).not.toHaveTextContent('score')
    expect(screen.getByRole('heading', { name: 'From VHHH' })).toBeInTheDocument()
  })

  it('says one block hour and one aircraft in the singular', async () => {
    setWinglog({
      logbookGetHomeStats: vi.fn().mockResolvedValue({
        ...HOME_STATS,
        totals: { flights: 1, blockMinutes: 75, distanceM: 1852, airports: 2, aircraft: 1, countries: 1 }
      })
    })
    renderHome()
    const totals = await screen.findByRole('button', { name: /flight/ })
    expect(totals).toHaveTextContent('1flight1block hour1nm')
    expect(totals).toHaveTextContent('2 airports · 1 aircraft')
  })

  it('gives a client not paired yet one card: the way to pair', async () => {
    const actions = renderHome({ runMode: 'client', canHostSim: false, multiDevice: true })
    expect(await screen.findByRole('heading', { name: 'Pair with your sim PC' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /flights/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Last flight' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Connect to a sim PC' }))
    expect(actions.onConnect).toHaveBeenCalledTimes(1)
  })

  it('shows a paired client its logbook like the sim PC', async () => {
    setWinglog({
      hostLinkGetStatus: vi.fn().mockResolvedValue({
        state: 'connected',
        address: '192.168.1.20:5051',
        paired: true
      } as HostLinkStatus)
    })
    renderHome({ runMode: 'client', canHostSim: false, multiDevice: true })
    expect(await screen.findByRole('heading', { name: 'Last flight' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Pair with your sim PC' })).not.toBeInTheDocument()
  })

  it('fades the glass while the globe is dragged, taking no clicks, and brings it back 0.2 s after letting go', async () => {
    renderHome()
    const totals = await screen.findByRole('button', { name: /flights/ })
    const pane = screen.getByRole('heading', { name: 'Last flight' }).closest('.glass-panel')
    const globe = screen.getByRole('img', { name: /routes on the globe/ })
    vi.useFakeTimers()

    fireEvent.pointerDown(globe, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(globe, { pointerId: 1, clientX: 160, clientY: 100 })
    for (const glass of [totals, pane]) {
      expect(glass).toHaveClass(
        'opacity-15',
        'pointer-events-none',
        'duration-150',
        'motion-reduce:transition-none'
      )
    }
    fireEvent.pointerUp(globe, { pointerId: 1 })
    act(() => vi.advanceTimersByTime(FADE_BACK_DELAY_MS - 1))
    expect(totals).toHaveClass('opacity-15')

    // A new drag in that wait cancels it.
    fireEvent.pointerDown(globe, { pointerId: 2, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(globe, { pointerId: 2, clientX: 160, clientY: 100 })
    act(() => vi.advanceTimersByTime(FADE_BACK_DELAY_MS))
    expect(totals).toHaveClass('opacity-15')
    fireEvent.pointerUp(globe, { pointerId: 2 })
    act(() => vi.advanceTimersByTime(FADE_BACK_DELAY_MS))
    for (const glass of [totals, pane]) {
      expect(glass).toHaveClass('opacity-100', 'duration-250')
      expect(glass).not.toHaveClass('pointer-events-none')
    }
  })

  it('lays the pane out as a sheet under the globe in a narrow window', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
    )
    setWinglog({
      flightList: vi.fn().mockResolvedValue([makeLogbookFlight({ id: 9, status: 'active' })])
    })
    renderHome()
    const flightNow = await screen.findByRole('heading', { name: 'Flight now' })
    const sheet = flightNow.closest('.glass-panel')
    expect(sheet).toHaveClass('-mt-[60px]')
    expect(within(sheet as HTMLElement).getByRole('heading', { name: 'Last flight' })).toBeInTheDocument()
    expect(screen.queryByText('Natural Earth')).not.toBeInTheDocument()
    // The page scrolls to the sheet: a plain wheel over the globe scrolls it, not zooms.
    const wheel = new WheelEvent('wheel', { deltaY: 120, cancelable: true })
    act(() => {
      screen.getByRole('img', { name: /routes on the globe/ }).dispatchEvent(wheel)
    })
    expect(wheel.defaultPrevented).toBe(false)
    vi.unstubAllGlobals()
  })

  it('reads again when another WingLog changes the data', async () => {
    const listeners: (() => void)[] = []
    setWinglog({ onDataChanged: vi.fn((listener: () => void) => (listeners.push(listener), () => {})) })
    renderHome()
    await screen.findByRole('heading', { name: 'Last flight' })
    window.winglog.logbookGetHomeStats = vi.fn().mockResolvedValue(EMPTY_HOME_STATS)
    await act(async () => listeners.forEach((listener) => listener()))
    expect(await screen.findByText(/Your records start/)).toBeInTheDocument()
  })
})
