/** Local read and edit actions for scheduled flights. */
import type { IpcMain } from 'electron'
import { IpcChannels, type NewScheduledFlight } from '@shared/ipc'
import { isRetired } from '@shared/aircraft'
import { getAirportCoords } from '../airports/airport-search'
import { getLiveAircraftById } from '../db/aircraft-repo'
import type { WingLogDb } from '../db/client'
import {
  createScheduledFlight,
  deleteScheduledFlight,
  getScheduledFlightById,
  listScheduledFlights,
  updateScheduledFlight
} from '../db/scheduled-flight-repo'

function readId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error('Invalid schedule ID')
  }
  return value
}

function readAirport(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z0-9]{4}$/.test(value) || !getAirportCoords(value)) {
    throw new Error('Enter a known airport ICAO code')
  }
  return value
}

function readTime(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) {
    throw new Error('Enter a UTC date and time')
  }
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
    throw new Error('Enter a valid UTC date and time')
  }
  return value
}

function readFlightNumber(value: unknown): string | null {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || !/^\d{1,4}[A-Z]?$/.test(value)) {
    throw new Error('Enter a flight number such as 02 or 123A')
  }
  return value
}

/**
 * Registers the Schedule channels.
 * @param ipc Main process IPC.
 * @param db The local database.
 * @param changed Schedules a sync after a write.
 */
export function registerScheduleHandlers(ipc: IpcMain, db: WingLogDb, changed: () => void): void {
  function editable(rawId: unknown): number {
    const id = readId(rawId)
    if (getScheduledFlightById(db, id)?.state !== 'fly-now') {
      throw new Error('This flight is no longer available to edit')
    }
    return id
  }

  ipc.handle(IpcChannels.scheduleList, () => listScheduledFlights(db))
  ipc.handle(IpcChannels.scheduleSave, (_, input: NewScheduledFlight, rawId: unknown) => {
    const aircraftId = readId(input?.aircraftId)
    const plane = getLiveAircraftById(db, aircraftId)
    if (!plane || isRetired(plane)) throw new Error('Choose an active aircraft')
    const fields = {
      aircraftId,
      depIcao: readAirport(input.depIcao),
      arrIcao: readAirport(input.arrIcao),
      scheduledOutUtc: readTime(input.scheduledOutUtc),
      flightNumber: readFlightNumber(input.flightNumber)
    }
    const saved =
      rawId === undefined
        ? createScheduledFlight(db, fields)
        : updateScheduledFlight(db, { ...fields, id: editable(rawId) })
    changed()
    return saved
  })
  ipc.handle(IpcChannels.scheduleDelete, (_, rawId: unknown) => {
    deleteScheduledFlight(db, editable(rawId))
    changed()
  })
}
