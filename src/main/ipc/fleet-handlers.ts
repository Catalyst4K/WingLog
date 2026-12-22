/**
 * Fleet IPC: the aircraft list, its import and export, choosing an aircraft's photo, and each aircraft's flights, landings and
 * last stand. Every channel is a query (coding-standards.md §9): plain IPC to the local database.
 */
import { registerScheduleHandlers } from './schedule-handlers'
import { registerAirlineHandlers } from './airline-handlers'
import type { BrowserWindow, IpcMain } from 'electron'
import { IpcChannels, type AircraftUpdate } from '@shared/ipc'
import { t } from '../i18n'
import { isPlanespottersPage } from '@shared/aircraft-photo'
import { pickAircraftPhoto } from '../aircraft-lookup/aircraft-photo-file'
import type { WingLogDb } from '../db/client'
import { exportAircraft, importAircraft } from '../db/aircraft-import-export'
import {
  createAircraft,
  deleteAircraft,
  listAircraft,
  replaceAircraft,
  retireAircraft,
  unretireAircraft,
  updateAircraft
} from '../db/aircraft-repo'
import { parseAircraftChanges, parseAircraftInput } from '../db/aircraft-validation'
import { listFlightsByAircraft, listLastParkedByAircraft } from '../db/flight-repo'
import { listLandingsByAircraft } from '../db/landing-repo'
import { readLandingScore } from '../db/kept-landing-score'
import { asDataFormat } from './data-format'

/** What the fleet channels need. */
export interface FleetHandlerDeps {
  db: WingLogDb
  /** The window file dialogs open over. */
  window: BrowserWindow
  /** Pushes a change to the cloud copy, when signed in. */
  scheduleBackgroundSync: () => void
  /** Opens a link in the system browser. */
  openExternal: (url: string) => Promise<void>
  /** Works landing scores out again after a change to an aircraft's type or flights; does nothing except on the sim PC. */
  rescoreLandings: () => void
  /** True on a second computer, whose new aircraft only fill what the sim PC's copy of the same registration lacks. */
  secondComputer: boolean
}

/**
 * Registers the fleet channels.
 *
 * @param ipcMain Electron's IPC.
 * @param deps The database, the window and the background sync.
 */
export function registerFleetHandlers(ipcMain: IpcMain, deps: FleetHandlerDeps): void {
  const { db, window, scheduleBackgroundSync, openExternal, rescoreLandings } = deps
  // Validated here, not just in the renderer — the renderer isn't a security boundary.
  const requireAircraftId = (id: unknown): number => {
    if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error(t('errors.invalidAircraftId'))
    return id
  }

  registerScheduleHandlers(ipcMain, db, scheduleBackgroundSync)
  registerAirlineHandlers(ipcMain, { db, window, scheduleBackgroundSync, openExternal })
  ipcMain.handle(IpcChannels.aircraftList, () => listAircraft(db))

  ipcMain.handle(IpcChannels.aircraftCreate, (_event, input: unknown) => {
    const result = parseAircraftInput(input)
    if ('error' in result) throw new Error(result.error)
    const created = createAircraft(db, result.data, { fillsGapsOnly: deps.secondComputer })
    scheduleBackgroundSync()
    return created
  })

  ipcMain.handle(IpcChannels.aircraftUpdate, (_event, input: AircraftUpdate) => {
    const { id, ...rest } = input
    const result = parseAircraftChanges(rest)
    if ('error' in result) throw new Error(result.error)
    const updated = updateAircraft(db, { id, ...result.data })
    if (!updated) throw new Error(`Aircraft ${id} not found`)
    rescoreLandings()
    scheduleBackgroundSync()
    return updated
  })

  ipcMain.handle(IpcChannels.aircraftDelete, (_event, id: number) => {
    deleteAircraft(db, id)
    scheduleBackgroundSync()
  })

  ipcMain.handle(IpcChannels.aircraftReplace, (_event, retiredId: number, replacementId: number) => {
    replaceAircraft(db, { retiredId, replacementId })
    rescoreLandings()
    scheduleBackgroundSync()
  })

  ipcMain.handle(IpcChannels.aircraftRetire, (_event, id: unknown) => {
    retireAircraft(db, requireAircraftId(id))
    scheduleBackgroundSync()
  })

  ipcMain.handle(IpcChannels.aircraftUnretire, (_event, id: unknown) => {
    unretireAircraft(db, requireAircraftId(id))
    scheduleBackgroundSync()
  })

  ipcMain.handle(IpcChannels.aircraftImport, async (_event, format?: unknown) => {
    const summary = await importAircraft(db, window, asDataFormat(format))
    if (summary) scheduleBackgroundSync()
    return summary
  })

  ipcMain.handle(IpcChannels.aircraftExport, (_event, format?: unknown) =>
    exportAircraft(db, window, asDataFormat(format))
  )

  ipcMain.handle(IpcChannels.aircraftPickPhoto, () => pickAircraftPhoto(window))

  // From the renderer, so it is opened only if it is an https link on planespotters.net.
  ipcMain.handle(IpcChannels.aircraftOpenPhotoPage, async (_event, url: unknown) => {
    if (typeof url === 'string' && isPlanespottersPage(url)) await openExternal(url)
  })

  ipcMain.handle(IpcChannels.fleetListLandings, (_event, aircraftId: number) =>
    listLandingsByAircraft(db, aircraftId).map(({ scoreJson, ...row }) => {
      const { score } = readLandingScore(scoreJson)
      return { ...row, score: score?.score ?? null, severity: score?.severity ?? null }
    })
  )

  ipcMain.handle(IpcChannels.fleetListFlights, (_event, aircraftId: number) =>
    listFlightsByAircraft(db, aircraftId)
  )

  ipcMain.handle(IpcChannels.fleetListLastParked, () => listLastParkedByAircraft(db))
}
