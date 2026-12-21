import { expect, it, vi } from 'vitest'
import { IpcChannels } from '@shared/ipc'
import { airlineApi } from './airlines'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn().mockResolvedValue(null) }))
vi.mock('electron', () => ({ ipcRenderer: { invoke } }))

it('forwards aircraft, airline and schedule actions through their assigned IPC channels', async () => {
  const aircraft = { registration: 'G-EGLL', icaoType: 'A320', airlineId: 2 }
  const airline = { name: 'Replay Atlantic' }
  const flight = {
    aircraftId: 1,
    depIcao: 'EGLL',
    arrIcao: 'EGCC',
    scheduledOutUtc: '2031-04-05T07:30:00.000Z'
  }
  await airlineApi.aircraftList()
  await airlineApi.aircraftCreate(aircraft)
  await airlineApi.fleetAirlines(true)
  await airlineApi.fleetAirlineSave(airline, 2)
  await airlineApi.fleetMoveAircraft([1, 3], 2)
  await airlineApi.fleetAirlineDelete(2, false)
  await airlineApi.fleetAirlineLogo()
  await airlineApi.fleetAirlineCodes('BAW', 'BA')
  await airlineApi.scheduleList()
  await airlineApi.scheduleSave(flight, 4)
  await airlineApi.scheduleDelete(4)
  expect(invoke.mock.calls).toEqual([
    [IpcChannels.aircraftList],
    [IpcChannels.aircraftCreate, aircraft],
    [IpcChannels.fleetAirlines, true],
    [IpcChannels.fleetAirlineSave, airline, 2],
    [IpcChannels.fleetMoveAircraft, [1, 3], 2],
    [IpcChannels.fleetAirlineDelete, 2, false],
    [IpcChannels.fleetAirlineLogo],
    [IpcChannels.fleetAirlineCodes, 'BAW', 'BA'],
    [IpcChannels.scheduleList],
    [IpcChannels.scheduleSave, flight, 4],
    [IpcChannels.scheduleDelete, 4]
  ])
})
