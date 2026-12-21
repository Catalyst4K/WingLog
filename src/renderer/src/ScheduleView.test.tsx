import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import type { Aircraft, Airline, ScheduledFlight, WingLogApi } from '@shared/ipc'
import './i18n'
import { ScheduleView } from './ScheduleView'

vi.mock('./globe/ListGlobe', () => ({ ListGlobe: () => null }))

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
