/**
 * Home IPC (docs home-page.md, step 1): the route map, the stats and the suggestions worked out from the completed flights, and the
 * page to open on. Every channel is a query (coding-standards.md §9): plain IPC to the local database, taking no input.
 */
import type { IpcMain } from 'electron'
import { IpcChannels, type StartPage } from '@shared/ipc'
import { checkedAirlineFilter } from './airline-handlers'
import type { WingLogDb } from '../db/client'
import { getAirportCoords, getAirportCountry } from '../airports/airport-search'
import { aircraftIdentities, listAircraft } from '../db/aircraft-repo'
import { getInProgressFlight, listCompletedFlights } from '../db/flight-repo'
import { listCompletedFlightLandingSpeeds } from '../db/landing-repo'
import { buildHomeStats } from '../home/home-stats'
import { buildRouteMap } from '../home/route-map'
import { buildSuggestions, fleetCurrentAirport } from '../home/suggestions'

/**
 * Where the app opens: on Home, or on Track while a flight is planned or in progress.
 *
 * @param db The database.
 * @returns The start page.
 */
export function startPageFor(db: WingLogDb): StartPage {
  return getInProgressFlight(db) ? 'track' : 'home'
}

/**
 * Registers the Home channels.
 *
 * @param ipcMain Electron's IPC.
 * @param deps The database.
 */
export function registerHomeHandlers(ipcMain: IpcMain, { db }: { db: WingLogDb }): void {
  const airports = { coords: getAirportCoords, country: getAirportCountry }

  ipcMain.handle(IpcChannels.logbookGetRouteMap, (_, id: unknown) =>
    buildRouteMap(listCompletedFlights(db, checkedAirlineFilter(db, id)), airports)
  )

  ipcMain.handle(IpcChannels.logbookGetHomeStats, (_, id: unknown) =>
    buildHomeStats({
      flights: listCompletedFlights(db, checkedAirlineFilter(db, id)),
      aircraft: aircraftIdentities(db),
      landings: listCompletedFlightLandingSpeeds(db),
      airports,
      now: new Date()
    })
  )

  ipcMain.handle(IpcChannels.logbookGetSuggestions, () => {
    const flights = listCompletedFlights(db)
    // The fleet is read only when the logbook cannot say where the pilot is.
    const fleetAirport = flights.length === 0 ? fleetCurrentAirport(listAircraft(db)) : null
    return buildSuggestions(flights, { coords: getAirportCoords, fleetAirport })
  })

  ipcMain.handle(IpcChannels.appGetStartPage, () => startPageFor(db))
}
