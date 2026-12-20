/** The Logbook's Stats tab, rendered for real inside LogbookView with only `window.winglog` mocked (docs home-page.md, step 2; board 13). */

import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { WingLogApi } from '@shared/ipc'
import { LogbookView } from '../LogbookView'
import { EMPTY_HOME_STATS, HOME_STATS, makeLogbookFlight } from '../home/test-home-data'

/** A logbook whose stats are `stats`; the flight list is empty, as the Stats tab doesn't read it. */
function setWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  const api = {
    logbookListCompletedFlights: vi.fn().mockResolvedValue([]),
    aircraftList: vi.fn().mockResolvedValue([]),
    logbookGetStats: vi
      .fn()
      .mockResolvedValue({ totalFlights: 4, totalBlockMinutes: 2_105, totalNm: 12_345 }),
    logbookListFlightScores: vi.fn().mockResolvedValue([]),
    logbookListAllLandings: vi.fn().mockResolvedValue([]),
    logbookGetHomeStats: vi.fn().mockResolvedValue(HOME_STATS),
    logbookGetRouteMap: vi.fn().mockResolvedValue({ routes: [], skippedRoutes: 0 }),
    ...overrides
  } as Partial<WingLogApi>
  window.winglog = api as WingLogApi
  return api as WingLogApi
}

const STRIP = /12,345/u

describe('Logbook Stats tab', () => {
  it('comes after Landings, and hides the strip of totals the Flights tab carries', async () => {
    setWinglog({ logbookListCompletedFlights: vi.fn().mockResolvedValue([makeLogbookFlight({ id: 3 })]) })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" />)
    const tabs = await screen.findAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Flights', 'Landings', 'Stats'])
    expect(await screen.findByText(STRIP)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Stats' }))
    expect(await screen.findByText('Records')).toBeInTheDocument()
    expect(screen.queryByText(STRIP)).not.toBeInTheDocument()
  })

  it('opens on Stats when Home asks, and says it took the request', async () => {
    setWinglog()
    const consumed = vi.fn()
    render(
      <LogbookView
        weightUnit="kg"
        landingDistanceUnit="ft"
        initialTab="stats"
        onInitialTabConsumed={consumed}
      />
    )
    expect(await screen.findByRole('tab', { name: 'Stats', selected: true })).toBeInTheDocument()
    expect(consumed).toHaveBeenCalledTimes(1)
  })

  it('shows the six totals, then the nine records, a dot on the seven that take turns on Home', async () => {
    setWinglog()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" initialTab="stats" />)
    await screen.findByText('Records')
    for (const [value, label] of [
      ['4', 'flights'],
      ['35', 'block hours'],
      ['16,960', 'nm'],
      ['3', 'airports'],
      ['3', 'countries'],
      ['2', 'aircraft']
    ]) {
      expect(screen.getByText(label, { selector: 'dt' }).nextElementSibling).toHaveTextContent(value)
    }
    expect(screen.getByText('• takes turns on Home')).toBeInTheDocument()
    expect(screen.getByTestId('record-mostFlownRoute')).toHaveTextContent(
      'Most flown route •, takes turns on HomeEGLL ⇄ VHHH 2 times'
    )
    expect(screen.getByTestId('record-longestFlight')).toHaveTextContent(
      'Longest flight •, takes turns on HomeBAW31 EGLL → VHHH 12:22'
    )
    expect(screen.getByTestId('record-smoothestLanding')).toHaveTextContent(
      'Smoothest landing-88 fpm CPX5 at WSSS · 2 flights have a landing recorded'
    )
    // The two that don't take turns on Home carry no dot.
    expect(screen.getByTestId('record-busiestMonth')).not.toHaveTextContent('takes turns')
    expect(screen.getByTestId('record-smoothestLanding')).not.toHaveTextContent('takes turns')
  })

  it('opens the flight a record names', async () => {
    setWinglog({
      logbookListCompletedFlights: vi.fn().mockResolvedValue([makeLogbookFlight({ id: 3 })]),
      logbookGetFlight: vi.fn().mockResolvedValue(null)
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" initialTab="stats" />)
    const longest = within(await screen.findByTestId('record-longestFlight')).getByRole('button')
    expect(within(screen.getByTestId('record-busiestMonth')).queryByRole('button')).not.toBeInTheDocument()
    await userEvent.click(longest)
    expect(window.winglog.logbookGetFlight).toHaveBeenCalledWith(3)
  })

  it('charts the last 12 months, the year under the first, and the top routes and types', async () => {
    setWinglog()
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" initialTab="stats" />)
    const months = (await screen.findByRole('heading', { name: 'Last 12 months' })).closest(
      'section'
    ) as HTMLElement
    const bars = within(months).getAllByRole('listitem')
    expect(bars).toHaveLength(12)
    expect(bars[0]).toHaveTextContent('0Jan2026')
    expect(bars[10]).toHaveTextContent('2Nov')
    const routes = screen
      .getByRole('heading', { name: 'Most flown routes' })
      .closest('section') as HTMLElement
    expect(
      within(routes)
        .getAllByRole('listitem')
        .map((row) => row.textContent)
    ).toEqual(['EGLL ⇄ VHHH2', 'VHHH ⇄ WSSS1'])
    expect(screen.getByText('top 2 of 2')).toBeInTheDocument()
  })

  it('shows an empty logbook as the totals at zero and a line on what fills the rest', async () => {
    setWinglog({ logbookGetHomeStats: vi.fn().mockResolvedValue(EMPTY_HOME_STATS) })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" initialTab="stats" />)
    expect(await screen.findByText('Records and charts start with your first flight.')).toBeInTheDocument()
    expect(screen.getByText('flights', { selector: 'dt' }).nextElementSibling).toHaveTextContent('0')
    expect(screen.queryByText('Records')).not.toBeInTheDocument()
  })

  it('says so when the stats can’t be read, and reads them again on Try again', async () => {
    setWinglog({
      appLogRendererError: vi.fn().mockResolvedValue(undefined),
      logbookGetHomeStats: vi
        .fn()
        .mockRejectedValueOnce(new Error('database locked'))
        .mockResolvedValue(HOME_STATS)
    })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" initialTab="stats" />)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't read your logbook.")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Records')).toBeInTheDocument()
  })

  it('reads again when another WingLog changes the data', async () => {
    const listeners: (() => void)[] = []
    setWinglog({ onDataChanged: vi.fn((listener: () => void) => (listeners.push(listener), () => {})) })
    render(<LogbookView weightUnit="kg" landingDistanceUnit="ft" initialTab="stats" />)
    await screen.findByText('Records')
    window.winglog.logbookGetHomeStats = vi.fn().mockResolvedValue(EMPTY_HOME_STATS)
    await act(async () => listeners.forEach((listener) => listener()))
    expect(await screen.findByText('Records and charts start with your first flight.')).toBeInTheDocument()
  })
})
