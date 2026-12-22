import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { Aircraft, Airline, DispatchOfp, ScheduledFlight, WingLogApi } from '@shared/ipc'
import './i18n'
import { ScheduleView } from './ScheduleView'

const airline = { id: 7, name: 'Replay Atlantic', iata: 'R7', icao: 'RPA', logo: null } as Airline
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

type Editor = Pick<typeof screen, 'getByLabelText'>

async function pickAircraft(user: ReturnType<typeof userEvent.setup>, editor: Editor, name: RegExp) {
  await user.click(editor.getByLabelText('Aircraft'))
  await user.click(await screen.findByRole('option', { name }))
}

function typeOut(editor: Editor, date: string, time: string): void {
  fireEvent.change(editor.getByLabelText('Date'), { target: { value: date } })
  fireEvent.change(editor.getByLabelText('Out (UTC)'), { target: { value: time } })
}

function setup(rows: ScheduledFlight[], hasPlan = false, dispatchPlan: DispatchOfp | null = null) {
  // Radix's select asks for these, which jsdom lacks.
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.scrollIntoView = () => {}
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
  render(<ScheduleView {...{ onFly, onDispatch, onTrack, hasPlan, dispatchPlan }} />)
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
  expect(screen.getByText('G-SCH expected at EGKK. Departure is EGLL.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Personal/ }))
  expect(screen.getByText('Nothing scheduled. Add a flight to plan ahead.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Replay Atlantic/ }))
  await user.click(screen.getByRole('button', { name: 'Fly now' }))
  const confirm = within(screen.getByRole('alertdialog'))
  expect(confirm.getByText('Replace the plan in Dispatch?')).toBeVisible()
  expect(confirm.getByText('Fly now puts RPA1 there instead of the flight filled in now.')).toBeVisible()
  await user.click(confirm.getByRole('button', { name: 'Back' }))
  expect(onFly).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: fly.textContent! }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Replace plan' }))
  expect(onFly).toHaveBeenCalledWith({ flight: row(1), operatorIcao: 'BAW' })
})

it('edits with the row menu, reports a failed save, and confirms deletion', async () => {
  const { user, scheduleSave, scheduleDelete, scheduleList } = setup([row(1)])
  await user.click(await screen.findByRole('button', { name: /Replay Atlantic/ }))
  await user.click(screen.getByRole('button', { name: 'Scheduled flight actions' }))
  await user.click(screen.getByRole('button', { name: 'Edit…' }))
  const editor = within(screen.getByRole('dialog', { name: 'Edit scheduled flight' }))
  expect(editor.getByLabelText('Date')).toHaveValue('2020-04-05')
  expect(editor.getByLabelText('Out (UTC)')).toHaveValue('07:30')
  await user.clear(editor.getByLabelText('From'))
  await user.type(editor.getByLabelText('From'), 'egkk')
  await user.clear(editor.getByLabelText('To'))
  await user.type(editor.getByLabelText('To'), 'egll')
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
  await user.click(screen.getByRole('button', { name: 'Scheduled flight actions' }))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(screen.getByRole('alertdialog', { name: 'Delete RPA1?' })).toBeVisible()
  scheduleList.mockResolvedValue([])
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
  expect(scheduleDelete).toHaveBeenCalledWith(1)
  expect(
    await screen.findByText('Nothing scheduled for Replay Atlantic. Add a flight to plan ahead.')
  ).toBeVisible()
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
  expect(await screen.findByText('Nothing scheduled. Add a flight to plan ahead.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Add a flight' }))
  const editor = within(screen.getByRole('dialog', { name: 'Add a flight' }))
  await pickAircraft(user, editor, /G-PER/)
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
  const from = editor.getByLabelText('From')
  // Now is after the scheduled arrival at EGCC; an earlier time falls back to the aircraft's current airport.
  expect(from).toHaveValue('EGCC')
  typeOut(editor, '2020-04-05', '07:30')
  expect(from).toHaveValue('EGCC')
  typeOut(editor, '2020-04-04', '07:30')
  expect(from).toHaveValue('EGKK')
  typeOut(editor, '2020-04-06', '07:30')
  await pickAircraft(user, editor, /G-PER/)
  expect(from).toHaveValue('EGKK')
  await pickAircraft(user, editor, /G-SCH/)
  expect(from).toHaveValue('EGCC')
  // A time on its way to 14:20 isn't 01:42, and a date being retyped isn't no date.
  typeOut(editor, '2020-04-05', '14:20')
  typeOut(editor, '2020-04-05', '142')
  expect(from).toHaveValue('EGCC')
  typeOut(editor, '', '14:20')
  expect(from).toHaveValue('EGCC')
  // Cleared on purpose: nothing fills it again.
  await user.clear(from)
  await pickAircraft(user, editor, /G-PER/)
  expect(from).toHaveValue('')
})

it('leaves From empty for an aircraft in an unknown place', async () => {
  const { user, change } = setup([])
  vi.mocked(window.winglog.aircraftList).mockResolvedValue([{ ...plane, currentIcao: null }])
  change()
  await waitFor(() => expect(screen.queryByRole('button', { name: /Personal\s*0/ })).toBeInTheDocument())
  await user.click(screen.getByRole('button', { name: 'Add a flight' }))
  await waitFor(() => expect(screen.getByLabelText('Aircraft')).toHaveTextContent('G-SCH'))
  expect(screen.getByLabelText('From')).toHaveValue('')
})

it('keeps a saved origin when its flight is edited', async () => {
  const { user } = setup([row(1)])
  await user.click(await screen.findByRole('button', { name: 'Scheduled flight actions' }))
  await user.click(screen.getByRole('button', { name: 'Edit…' }))
  const editor = within(screen.getByRole('dialog', { name: 'Edit scheduled flight' }))
  typeOut(editor, '2031-01-01', '00:00')
  expect(editor.getByLabelText('From')).toHaveValue('EGLL')
})

it('draws the row shown on the globe, and forgets it when the fleet filter hides it', async () => {
  const { user } = setup([row(1)])
  await waitFor(() => expect(screen.getByRole('button', { name: 'Show on globe' })).toBeInTheDocument())
  const canvas = screen.getByTestId('route-globe')
  const opening = canvas.dataset.view
  expect(canvas).toHaveAttribute('data-highlight', 'false')
  await user.click(screen.getByRole('button', { name: 'Show on globe' }))
  expect(canvas).toHaveAttribute('data-highlight', 'true')
  expect(canvas.parentElement).toHaveTextContent('EGLL → EGCC')
  await waitFor(() => expect(canvas.dataset.view).not.toBe(opening))
  await user.click(screen.getByRole('button', { name: /Personal/ }))
  expect(canvas).toHaveAttribute('data-highlight', 'false')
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
  else await screen.findByText('Nothing scheduled. Add a flight to plan ahead.')
  expect(shown()).toBe(Math.min(count, 7))
  const all = screen.queryByRole('button', { name: `Show all ${count}` })
  if (count <= 7) return expect(all).toBeNull()
  await user.click(all!)
  expect(shown()).toBe(count)
  await user.click(screen.getByRole('button', { name: 'Collapse' }))
  expect(shown()).toBe(7)
})

it('says what Dispatch holds before Fly now replaces a SimBrief plan', async () => {
  const plan = { flightNumber: 'BAW32', depIcao: 'VHHH', arrIcao: 'EGLL' } as DispatchOfp
  const { user, onFly } = setup([row(1)], true, plan)
  await user.click(await screen.findByRole('button', { name: 'Fly now' }))
  expect(screen.getByRole('alertdialog')).toHaveTextContent(
    'Dispatch has BAW32 VHHH → EGLL ready to fly. Fly now puts RPA1 there instead; you can fetch BAW32 again from SimBrief.'
  )
  expect(onFly).not.toHaveBeenCalled()
})

it('shows each flight as a line of the board, and the wait for the next one', async () => {
  const soon = new Date(Date.now() + 70.5 * 60_000).toISOString()
  setup([row(1), { ...row(2), scheduledOutUtc: soon }, { ...row(3), flightNumber: null, arrIcao: 'ZZZZ' }])
  expect(await screen.findByText('RPA2')).toBeVisible()
  // EGLL to EGCC as the test places them, to the nearest mile; an airport nobody knows has no distance.
  await waitFor(() => expect(screen.getAllByText('141')).toHaveLength(2))
  expect(screen.getAllByText('—')).toHaveLength(2)
  expect(screen.getByText('1 h 10').parentElement).toHaveTextContent('1 h 10 to the next')
})

it('adds a flight with a time typed without its colon, and keeps From while the time is half typed', async () => {
  const { user, scheduleSave } = setup([])
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add a flight' })).toBeEnabled())
  await user.click(screen.getByRole('button', { name: 'Add a flight' }))
  const editor = within(screen.getByRole('dialog', { name: 'Add a flight' }))
  typeOut(editor, '2031-04-05', '14')
  expect(editor.getByLabelText('From')).toHaveValue('EGKK')
  await user.type(editor.getByLabelText('To'), 'egll')
  await user.click(editor.getByRole('button', { name: 'Add to schedule' }))
  expect(scheduleSave).not.toHaveBeenCalled()
  await user.type(editor.getByLabelText('Out (UTC)'), '20')
  await user.tab()
  expect(editor.getByLabelText('Out (UTC)')).toHaveValue('14:20')
  await user.click(editor.getByRole('button', { name: 'Add to schedule' }))
  expect(scheduleSave).toHaveBeenCalledWith(
    expect.objectContaining({ depIcao: 'EGKK', scheduledOutUtc: '2031-04-05T14:20:00.000Z' }),
    undefined
  )
})

it('lets a row still waiting for its flight be deleted, but not flown or edited', async () => {
  const { user, scheduleDelete } = setup([row(1, 'flight-not-synced')])
  await user.click(await screen.findByRole('button', { name: 'Scheduled flight actions' }))
  expect(screen.queryByRole('button', { name: 'Fly now' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Edit/ })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(scheduleDelete).toHaveBeenCalledWith(1))
})
