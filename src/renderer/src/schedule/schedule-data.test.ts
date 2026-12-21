import { expect, it } from 'vitest'
import type { Aircraft, ScheduledFlight, FleetStats } from '@shared/ipc'
import { expectedAirport, scheduleDays } from './schedule-data'

function departure(id: number, scheduledOutUtc: string, arrIcao: string): ScheduledFlight {
  return {
    id,
    uuid: String(id),
    aircraftId: 1,
    scheduledOutUtc,
    depIcao: 'EGLL',
    arrIcao,
    flightUuid: null,
    flightNumber: null,
    state: 'fly-now'
  }
}
const first = departure(1, '2031-04-05T23:10:00.000Z', 'EGCC')
const midnight = departure(2, '2031-04-06T00:00:00.000Z', 'EGKK')
it('groups at UTC midnight and keeps departures in time order', () => {
  expect([...scheduleDays([first, midnight])]).toEqual([
    ['2031-04-05', [first]],
    ['2031-04-06', [midnight]]
  ])
})
it('predicts location from the previous trip, then current airport, then last arrival', () => {
  const history = [{ aircraftId: 1, lastArrIcao: 'EGSS' } as FleetStats]
  const aircraft = { id: 1, currentIcao: 'EGLL' } as Aircraft
  expect(expectedAirport([first, midnight], aircraft, history, midnight.scheduledOutUtc, midnight.id)).toBe(
    'EGCC'
  )
  expect(expectedAirport([first, midnight], aircraft, history, first.scheduledOutUtc, first.id)).toBe('EGLL')
  expect(expectedAirport([], { ...aircraft, currentIcao: null }, history, first.scheduledOutUtc)).toBe('EGSS')
})
