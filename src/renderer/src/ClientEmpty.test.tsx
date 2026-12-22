/** Fleet and Logbook with nothing to list, on the sim PC and on a client (multi-device.md, step 2 follow-up). */

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Aircraft, AppCapabilities, HostLinkStatus, WingLogApi } from '@shared/ipc'
import { CapabilitiesContext, HOST_CAPABILITIES } from './app/capabilities-context'
import { FleetView } from './FleetView'
import { LogbookView } from './LogbookView'

const CLIENT: AppCapabilities = { runMode: 'client', canHostSim: false, multiDevice: true }

const ADDRESS = '192.168.1.20:5051'
const UNPAIRED = { state: 'unpaired', address: null, paired: false }
const PAIRED = { state: 'connected', address: ADDRESS, paired: true }
/** Paired before, but the sim PC can't be reached now: its fleet and logbook are already here. */
const AWAY = { state: 'offline', address: ADDRESS, paired: true }
/** A first pairing still being tried, and one whose code was wrong: the link names an address but holds no token. */
const TRYING = { state: 'connecting', address: ADDRESS, paired: false }
const WRONG_CODE = { state: 'wrong-code', address: ADDRESS, paired: false }

function withWinglog(
  link: { state: string; address: string | null } | null,
  aircraft: Aircraft[] = []
): void {
  window.winglog = {
    fleetAirlines: vi.fn().mockResolvedValue([]),
    aircraftList: vi.fn().mockResolvedValue(aircraft),
    logbookFleetStats: vi.fn().mockResolvedValue([]),
    fleetListLastParked: vi.fn().mockResolvedValue([]),
    logbookListCompletedFlights: vi.fn().mockResolvedValue([]),
    logbookGetStats: vi.fn().mockResolvedValue({ totalFlights: 0, totalBlockMinutes: 0, totalNm: 0 }),
    logbookListFlightScores: vi.fn().mockResolvedValue([]),
    logbookListAllLandings: vi.fn().mockResolvedValue([]),
    logbookGetRouteMap: vi.fn().mockResolvedValue({ routes: [], skippedRoutes: 0 }),
    // A link that is never read answers nothing yet.
    hostLinkGetStatus: vi.fn(
      () =>
        new Promise<HostLinkStatus>((resolve) => {
          if (link) resolve(link as HostLinkStatus)
        })
    ),
    onHostLinkStatus: vi.fn().mockReturnValue(() => undefined),
    onDataChanged: vi.fn().mockReturnValue(() => undefined)
  } as unknown as WingLogApi
}

function renderOn(capabilities: AppCapabilities, view: React.JSX.Element): void {
  render(<CapabilitiesContext.Provider value={capabilities}>{view}</CapabilitiesContext.Provider>)
}

const VIEWS = [
  {
    name: 'Fleet',
    element: (onConnect: () => void) => <FleetView onOpenFlightInLogbook={vi.fn()} onConnect={onConnect} />,
    host: 'No active aircraft — add one, or import a fleet from Settings → Import and export.',
    paired: 'No active aircraft. Your fleet arrives from the sim PC.'
  },
  {
    name: 'Logbook',
    element: (onConnect: () => void) => (
      <LogbookView weightUnit="kg" landingDistanceUnit="ft" onConnect={onConnect} />
    ),
    host: 'No completed flights yet — track one, or import a CSV logbook from Settings → Import and export.',
    paired: 'No completed flights yet. Your logbook arrives from the sim PC.'
  }
]

const UNPAIRED_WORDS = 'Your fleet and logbook arrive from the sim PC once this computer is paired with it.'

describe.each(VIEWS)('an empty $name', ({ element, host, paired }) => {
  it('is as before on the sim PC', async () => {
    withWinglog(null)
    renderOn(HOST_CAPABILITIES, element(vi.fn()))
    expect(await screen.findByText(host)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Connect to a sim PC' })).toBeNull()
  })

  it('offers the way to pair on a client with no sim PC, and never an import', async () => {
    withWinglog(UNPAIRED)
    const onConnect = vi.fn()
    renderOn(CLIENT, element(onConnect))
    expect(await screen.findByText(UNPAIRED_WORDS)).toBeInTheDocument()
    expect(screen.queryByText(/import/i)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Connect to a sim PC' }))
    expect(onConnect).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['still being tried', TRYING],
    ['refused for a wrong code', WRONG_CODE]
  ])('still offers the way to pair while the first pairing is %s', async (_name, link) => {
    withWinglog(link)
    renderOn(CLIENT, element(vi.fn()))
    expect(await screen.findByText(UNPAIRED_WORDS)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect to a sim PC' })).toBeInTheDocument()
  })

  it.each([
    ['paired', PAIRED],
    ['paired but out of reach', AWAY]
  ])('says where it comes from on a client that is %s', async (_name, link) => {
    withWinglog(link)
    renderOn(CLIENT, element(vi.fn()))
    expect(await screen.findByText(paired)).toBeInTheDocument()
    expect(screen.queryByText(/import/i)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Connect to a sim PC' })).toBeNull()
  })
})

describe('New aircraft on a client', () => {
  const fleet = <FleetView onOpenFlightInLogbook={vi.fn()} />

  it('is offered before there is a sim PC: sync matches it by registration once paired', async () => {
    withWinglog(UNPAIRED)
    renderOn(CLIENT, fleet)
    await screen.findByText(UNPAIRED_WORDS)
    expect(screen.getByRole('button', { name: 'New aircraft' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New airline' })).toBeNull()
  })

  it('is not offered before the link has been read', async () => {
    withWinglog(null)
    renderOn(CLIENT, fleet)
    expect(await screen.findByRole('heading', { name: 'Fleet' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New aircraft' })).toBeNull()
  })

  it('is offered once paired', async () => {
    withWinglog(PAIRED)
    renderOn(CLIENT, fleet)
    expect(await screen.findByRole('button', { name: 'New aircraft' })).toBeInTheDocument()
  })

  it('is offered on the sim PC', async () => {
    withWinglog(null)
    renderOn(HOST_CAPABILITIES, fleet)
    expect(await screen.findByRole('button', { name: 'New aircraft' })).toBeInTheDocument()
  })
})
