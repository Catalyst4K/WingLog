import { describe, expect, it } from 'vitest'
import type { NewFlight } from '@shared/ipc'
import { newFlightFrom } from './new-flight-input'

const PLAN: NewFlight = {
  aircraftId: 3,
  depIcao: 'EGLL',
  arrIcao: 'VHHH',
  flightNumber: 'BA31',
  zfwKg: 180_000,
  altnIcao: null,
  selectedSidIdent: 'BPK7F'
}

describe('newFlightFrom', () => {
  it('keeps the fields a plan sets', () => {
    expect(newFlightFrom(PLAN)).toEqual(PLAN)
  })

  it('drops what a window may not set, and a field of the wrong kind', () => {
    const sent = {
      ...PLAN,
      id: 7,
      status: 'completed',
      deletedAt: '2026-01-01T00:00:00.000Z',
      airlineId: 2,
      uuid: 'mine',
      pax: 'many',
      towKg: Number.NaN,
      routeString: 5
    } as unknown as NewFlight
    expect(newFlightFrom(sent)).toEqual(PLAN)
  })

  it('refuses a flight with no departure or arrival', () => {
    expect(() => newFlightFrom({ aircraftId: 1 } as unknown as NewFlight)).toThrow('departure and an arrival')
  })
})
