/** Local airline and fleet queries exposed to the renderer. */
import { ipcRenderer } from 'electron'
import { IpcChannels, type WingLogApi } from '@shared/ipc'
const airlineApi: Pick<
  WingLogApi,
  | 'fleetAirlines'
  | 'fleetAirlineSave'
  | 'fleetMoveAircraft'
  | 'fleetAirlineDelete'
  | 'fleetAirlineLogo'
  | 'fleetAirlineCodes'
  | 'aircraftList'
  | 'aircraftCreate'
  | 'scheduleList'
  | 'scheduleSave'
  | 'scheduleDelete'
> = {
  /** List scheduled flights.
   * @returns The current schedule.
   */
  scheduleList: () => ipcRenderer.invoke(IpcChannels.scheduleList),
  /** Save a scheduled flight.
   * @param input Flight details.
   * @param id Existing row when editing.
   * @returns The saved row.
   */
  scheduleSave: (input, id) => ipcRenderer.invoke(IpcChannels.scheduleSave, input, id),
  /** Remove a scheduled flight.
   * @param id Row to remove.
   * @returns Completion of the removal.
   */
  scheduleDelete: (id) => ipcRenderer.invoke(IpcChannels.scheduleDelete, id),
  /** List airlines.
   * @param includeDeleted Include airlines referenced by historical flights.
   * @returns The main process response.
   */
  fleetAirlines: (includeDeleted) => ipcRenderer.invoke(IpcChannels.fleetAirlines, includeDeleted),
  /** Move the selected aircraft together.
   * @param ids The selected aircraft.
   * @param airlineId The destination airline.
   * @returns Completion of the move.
   */
  fleetMoveAircraft: (ids, airlineId) => ipcRenderer.invoke(IpcChannels.fleetMoveAircraft, ids, airlineId),
  /** Save a whole editor form.
   * @param input Airline details.
   * @param id Existing airline when editing.
   * @returns The main process response.
   */
  fleetAirlineSave: (input, id) => ipcRenderer.invoke(IpcChannels.fleetAirlineSave, input, id),
  /** Remove an airline.
   * @param id Airline to remove.
   * @param keep Keep active aircraft in service.
   * @returns The main process response.
   */
  fleetAirlineDelete: (id, keep) => ipcRenderer.invoke(IpcChannels.fleetAirlineDelete, id, keep),
  /** Choose a local image.
   * @returns The main process response.
   */
  fleetAirlineLogo: () => ipcRenderer.invoke(IpcChannels.fleetAirlineLogo),
  /** Check for shared codes.
   * @param icao Three letters or empty.
   * @param iata Two characters or empty.
   * @returns The main process response.
   */
  fleetAirlineCodes: (icao, iata) => ipcRenderer.invoke(IpcChannels.fleetAirlineCodes, icao, iata),
  /** Add an aircraft.
   * @param aircraft The completed aircraft form.
   * @returns The main process response.
   */
  aircraftCreate: (aircraft) => ipcRenderer.invoke(IpcChannels.aircraftCreate, aircraft),
  /** List the whole fleet.
   * @returns The main process response.
   */
  aircraftList: () => ipcRenderer.invoke(IpcChannels.aircraftList)
}

export { airlineApi }
