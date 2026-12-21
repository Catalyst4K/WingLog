import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { Aircraft, Airline, ScheduledFlight, WingLogApi } from '@shared/ipc'
import './i18n'
import { ScheduleView } from './ScheduleView'

const globe = vi.hoisted(() => ({ props: {} as Record<string, unknown> }))
vi.mock('./globe/ListGlobe', () => ({
  ListGlobe: (props: Record<string, unknown>) => {
    globe.props = props
    return null
  }
}))

const airline = { id: 7, name: 'Replay Atlantic', iata: 'R7', logo: null } as Airline
const plane = {
  id: 1,
  registration: 'G-SCH',
  icaoType: 'A320',
  airlineId: 7,
  currentIcao: 'EGKK',
  operatorIcao: 'BAW',
  retiredAt: null,
  replacedByAircraftId: null
} as Aircraft

function row(id: number, state: ScheduledFlight['state'] = 'fly-now'): ScheduledFlight {
  return {
    id,
    state,
    uuid: String(id),
    aircraftId: 1,
    depIcao: 'EGLL',
    arrIcao: 'EGCC',
    flightNumber: String(id),
    flightUuid: null,
    scheduledOutUtc: '2020-04-05T07:30:00.000Z'
  }
}

function setup(rows: ScheduledFlight[], hasPlan = false) {
  const scheduleList = vi.fn().mockResolvedValue(rows)
  const scheduleSave = vi.fn().mockResolvedValue(row(1))
  const scheduleDelete = vi.fn().mockResolvedValue(undefined)
  let change: () => void = () => {}
  window.winglog = {
    scheduleList,
    scheduleSave,
    scheduleDelete,
    aircraftList: vi
      .fn()
      .mockResolvedValue([plane, { ...plane, id: 2, registration: 'G-PER', airlineId: null }]),
    fleetAirlines: vi.fn().mockResolvedValue([airline]),
    logbookFleetStats: vi.fn().mockResolvedValue([]),
    airportPositions: vi.fn().mockResolvedValue([
      { icao: 'EGLL', lon: 0, lat: 51 },
      { icao: 'EGCC', lon: -2, lat: 53 }
    ]),
    onDataChanged: vi.fn((fn: () => void) => {
      change = fn
      return () => {}
    })
  } as unknown as WingLogApi
  const onFly = vi.fn()
  const onDispatch = vi.fn()
  const onTrack = vi.fn()
  render(<ScheduleView {...{ onFly, onDispatch, onTrack, hasPlan }} />)
  return {
    user: userEvent.setup(),
    scheduleList,
    scheduleSave,
    scheduleDelete,
    onFly,
    onDispatch,
    onTrack,
    change: () => act(change)
  }
}

it('filters the schedule, warns about location, and asks before replacing Dispatch', async () => {
  const { user, onFly } = setup([row(1)], true)
  const fly = await screen.findByRole('button', { name: 'Fly now' })
  expect(screen.getByText('Overdue')).toBeVisible()
  expect(screen.getByText(/Aircraft expected at EGKK/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Personal/ }))
  expect(screen.getByText('No scheduled flights for this fleet.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Replay Atlantic/ }))
  await user.click(screen.getByRole('button', { name: 'Fly now' }))
  const confirm = within(screen.getByRole('alertdialog'))
  expect(confirm.getByText('Replace the plan in Dispatch?')).toBeVisible()
  await user.click(confirm.getByRole('button', { name: 'Back' }))
  expect(onFly).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: fly.textContent! }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Fly now' }))
  expect(onFly).toHaveBeenCalledWith({ flight: row(1), operatorIcao: 'BAW' })
})

it('edits with the row menu, reports a failed save, and confirms deletion', async () => {
  const { user, scheduleSave, scheduleDelete, scheduleList } = setup([row(1)])
  await user.click(await screen.findByRole('button', { name: /Replay Atlantic/ }))
  await user.click(screen.getByRole('button', { name: 'Scheduled flight actions' }))
  await user.click(screen.getByRole('button', { name: 'Edit scheduled flight' }))
  const editor = within(screen.getByRole('dialog', { name: 'Edit scheduled flight' }))
  expect(editor.getByLabelText('Out (UTC)')).toHaveValue('2020-04-05T07:30')
  await user.clear(editor.getByLabelText('From (ICAO)'))
  await user.type(editor.getByLabelText('From (ICAO)'), 'egkk')
  await user.clear(editor.getByLabelText('To (ICAO)'))
  await user.type(editor.getByLabelText('To (ICAO)'), 'egll')
  await user.clear(editor.getByLabelText('Flight number'))
  await user.type(editor.getByLabelText('Flight number'), '72')
  scheduleSave.mockRejectedValueOnce(new Error('Save failed'))
  await user.click(editor.getByRole('button', { name: 'Save' }))
  expect(await editor.findByRole('alert')).toHaveTextContent('Save failed')
  await user.click(editor.getByRole('button', { name: 'Save' }))
  expect(scheduleSave).toHaveBeenLastCalledWith(
    {
      aircraftId: 1,
      depIcao: 'EGKK',
      arrIcao: 'EGLL',
      flightNumber: '72',
      scheduledOutUtc: '2020-04-05T07:30:00.000Z'
    },
    1
  )
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit scheduled flight' })).toBeNull())
  const menu = screen.queryByRole('button', { name: 'Delete scheduled flight' })
  if (!menu) await user.click(screen.getByRole('button', { name: 'Scheduled flight actions' }))
  await user.click(screen.getByRole('button', { name: 'Delete scheduled flight' }))
  scheduleList.mockResolvedValue([])
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete scheduled flight' })
  )
  expect(scheduleDelete).toHaveBeenCalledWith(1)
  expect(await screen.findByText('No scheduled flights for this fleet.')).toBeVisible()
})

it('shows linked states and refreshes when the sim PC sends changes', async () => {
  const { user, onDispatch, onTrack, scheduleList, change } = setup([
    row(1, 'in-dispatch'),
    row(2, 'flying'),
    row(3, 'flight-not-synced')
  ])
  await user.click(await screen.findByRole('button', { name: 'Open Dispatch' }))
  await user.click(screen.getByRole('button', { name: 'Open Track' }))
  expect(onDispatch).toHaveBeenCalledOnce()
  expect(onTrack).toHaveBeenCalledOnce()
  expect(screen.getByText('Waiting for flight to sync')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Fly now' })).toBeNull()
  scheduleList.mockRejectedValueOnce(new Error('Cannot load'))
  change()
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the schedule.')
  scheduleList.mockResolvedValue([])
  change()
  expect(await screen.findByText('No scheduled flights for this fleet.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Add a flight' }))
  const editor = within(screen.getByRole('dialog', { name: 'Add a flight' }))
  await user.selectOptions(editor.getByLabelText('Aircraft'), '2')
  await user.click(editor.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog', { name: 'Add a flight' })).toBeNull()
})

const realMatchMedia = window.matchMedia
afterEach(() => {
  window.matchMedia = realMatchMedia
})

it('fills From with where the aircraft will be, until the pilot types their own', async () => {
  const { user } = setup([row(1)])
  await user.click(await screen.findByRole('button', { name: 'Add a flight' }))
  const editor = within(screen.getByRole('dialog', { name: 'Add a flight' }))
  const from = editor.getByLabelText('From (ICAO)')
  const out = editor.getByLabelText('Out (UTC)')
  // Now is after the scheduled arrival at EGCC; an earlier time falls back to the aircraft's current airport.
  expect(from).toHaveValue('EGCC')
  fireEvent.change(out, { target: { value: '2020-04-05T07:30' } })
  expect(from).toHaveValue('EGCC')
  fireEvent.change(out, { target: { value: '2020-04-04T07:30' } })
  expect(from).toHaveValue('EGKK')
  fireEvent.change(out, { target: { value: '2020-04-06T07:30' } })
  await user.selectOptions(editor.getByLabelText('Aircraft'), '2')
  expect(from).toHaveValue('EGKK')
  await user.selectOptions(editor.getByLabelText('Aircraft'), '1')
  expect(from).toHaveValue('EGCC')
  // Cleared on purpose: nothing fills it again.
  await user.clear(from)
  await user.selectOptions(editor.getByLabelText('Aircraft'), '2')
  expect(from).toHaveValue('')
})

it('leaves From empty for an aircraft in an unknown place', async () => {
  const { user, change } = setup([])
  vi.mocked(window.winglog.aircraftList).mockResolvedValue([{ ...plane, currentIcao: null }])
  change()
  await waitFor(() => expect(screen.queryByRole('button', { name: /Personal\s*0/ })).toBeInTheDocument())
  await user.click(screen.getByRole('button', { name: 'Add a flight' }))
  await waitFor(() => expect(screen.getByLabelText('Aircraft')).toHaveTextContent('G-SCH'))
  expect(screen.getByLabelText('From (ICAO)')).toHaveValue('')
})

it('keeps a saved origin when its flight is edited', async () => {
  const { user } = setup([row(1)])
  await user.click(await screen.findByRole('button', { name: 'Scheduled flight actions' }))
  await user.click(screen.getByRole('button', { name: 'Edit scheduled flight' }))
  const editor = within(screen.getByRole('dialog', { name: 'Edit scheduled flight' }))
  fireEvent.change(editor.getByLabelText('Out (UTC)'), { target: { value: '2031-01-01T00:00' } })
  expect(editor.getByLabelText('From (ICAO)')).toHaveValue('EGLL')
})

it('draws the row shown on the globe, and forgets it when the fleet filter hides it', async () => {
  const { user } = setup([row(1)])
  await waitFor(() => expect(screen.getByRole('button', { name: 'Show on globe' })).toBeInTheDocument())
  expect(globe.props.highlight).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Show on globe' }))
  expect(globe.props).toMatchObject({ routeCaption: 'EGLL → EGCC', highlight: { a: [0, 51], b: [-2, 53] } })
  expect(globe.props.turnTo).not.toBeNull()
  await user.click(screen.getByRole('button', { name: /Personal/ }))
  expect(globe.props).toMatchObject({ highlight: null, turnTo: null })
})

it.each([0, 1, 10, 11, 214])('previews and expands a stacked Schedule with %i flights', async (count) => {
  window.matchMedia = (query) =>
    Object.assign(new EventTarget(), {
      media: query,
      matches: query.includes('1079px'),
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn()
    })
  const { user } = setup(Array.from({ length: count }, (_, index) => row(index + 1)))
  const shown = (): number => screen.queryAllByRole('button', { name: 'Fly now' }).length
  if (count) await screen.findAllByRole('button', { name: 'Fly now' })
  else await screen.findByText('No scheduled flights for this fleet.')
  expect(shown()).toBe(Math.min(count, 7))
  const all = screen.queryByRole('button', { name: `Show all ${count}` })
  if (count <= 7) return expect(all).toBeNull()
  await user.click(all!)
  expect(shown()).toBe(count)
  await user.click(screen.getByRole('button', { name: 'Collapse' }))
  expect(shown()).toBe(7)
})
