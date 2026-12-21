/**
 * Logbook IPC: completed flights, their landings, tracks, receipts and OFPs, the statistics, and
 * logbook import and export. Every channel is a query (coding-standards.md §9): plain IPC to the
 * local database.
 */
import { shell, type BrowserWindow, type IpcMain } from 'electron'
import { IpcChannels, type TrackPoint } from '@shared/ipc'
import { checkedAirlineFilter } from './airline-handlers'
import type { WingLogDb } from '../db/client'
import { asDataFormat } from './data-format'
import {
  listFlightSummaries,
  listCompletedFlights,
  getLiveFlight,
  getFlight,
  setFlownRoute,
  getEstimatedTrackJson,
  setEstimatedTrack
} from '../db/flight-repo'
import { getFleetStats, getLogbookStats } from '../db/flight-stats-repo'
import { importLogbookCsv, importLogbookJson, exportLogbook } from '../db/logbook-import'
import { listInvoicesForFlight } from '../db/flight-invoice-repo'
import { extractOfpPdfUrl } from '../simbrief/ofp-pdf'
import { getAircraftById } from '../db/aircraft-repo'
import { listLandingsByFlight, listAllLandings } from '../db/landing-repo'
import { toLandingRunway } from '../airports/runway-lookup'
import { runwayEndForLanding } from '../db/landing-runway'
import { resolveLandingScore, getLandingScoresForCompletedFlights } from '../db/landing-score-resolver'
import { greatCircleWaypoints } from '../airports/airport-search'
import { simplifyTrackPoints } from '../tracking/track-simplify'
import { listTrackPoints } from '../db/track-point-repo'
import { runTrackCleanupForFlight } from '../db/run-track-cleanup'
import { deriveFlownRouteJson } from '../tracking/route-simplify'
import { parseRouteFromOfpJson } from '@shared/ofp-route'
import {
  estimatedLengthNm,
  fillTrackGaps,
  parseEstimatedStretches,
  type TrackEstimateResult
} from '@shared/track-gap-fill'

/** What the logbook channels need. */
export interface LogbookHandlerDeps {
  db: WingLogDb
  /** The window file dialogs open over. */
  window: BrowserWindow
  /** Pushes a change to the cloud copy, when signed in. */
  scheduleBackgroundSync: () => void
  /** A client's points of the flight the sim PC is tracking (null for any other flight): it did not record them itself. */
  liveTrack?: (flightId: number) => TrackPoint[] | null
}

/**
 * Registers the logbook channels.
 *
 * @param ipcMain Electron's IPC.
 * @param deps The database, the window and the background sync.
 */
export function registerLogbookHandlers(
  ipcMain: IpcMain,
  { db, window, scheduleBackgroundSync, liveTrack }: LogbookHandlerDeps
): void {
  ipcMain.handle(IpcChannels.flightList, () => listFlightSummaries(db))

  registerAirlineLogbookQueries(ipcMain, db)

  ipcMain.handle(IpcChannels.logbookGetFlight, (_event, id: unknown) => {
    if (typeof id !== 'number' || !Number.isInteger(id)) return null
    return getLiveFlight(db, id) ?? null
  })

  ipcMain.handle(IpcChannels.logbookFleetStats, () => getFleetStats(db))

  ipcMain.handle(IpcChannels.logbookImportCsv, async () => {
    const summary = await importLogbookCsv(db, window)
    if (summary) scheduleBackgroundSync()
    return summary
  })

  ipcMain.handle(IpcChannels.logbookImportJson, async () => {
    const summary = await importLogbookJson(db, window)
    if (summary) scheduleBackgroundSync()
    return summary
  })

  ipcMain.handle(IpcChannels.logbookExport, (_event, format?: unknown) =>
    exportLogbook(db, window, asDataFormat(format))
  )

  ipcMain.handle(IpcChannels.logbookListInvoices, (_event, flightId: number) =>
    listInvoicesForFlight(db, flightId)
  )

  ipcMain.handle(IpcChannels.logbookOpenOfpPdf, async (_event, flightId: number) => {
    const flight = getFlight(db, flightId)
    const url = flight ? extractOfpPdfUrl(flight.ofpJson) : null
    if (!url) return false
    await shell.openExternal(url)
    return true
  })

  ipcMain.handle(IpcChannels.logbookListLandings, (_event, flightId: number) => {
    const landingFlight = getFlight(db, flightId)
    if (!landingFlight) return []
    const icaoType =
      landingFlight.aircraftId != null
        ? (getAircraftById(db, landingFlight.aircraftId)?.icaoType ?? null)
        : landingFlight.simIcaoType
    return listLandingsByFlight(db, flightId).map((landingRecord) => {
      // This touchdown's own resolved airport, falling back to the flight's filed
      // arrival — same icao the capture itself narrowed the runway search by
      // (TrackingController), so the read side can never disagree with what was
      // actually measured.
      const icao = landingRecord.icao ?? landingFlight.arrIcao
      return {
        ...landingRecord,
        runway: toLandingRunway(runwayEndForLanding(db, landingRecord, icao)),
        score: resolveLandingScore(db, landingRecord, icao, icaoType)
      }
    })
  })

  ipcMain.handle(IpcChannels.logbookListAllLandings, () =>
    listAllLandings(db).map(({ icaoType, ...row }) => {
      const icao = row.icao ?? row.arrIcao
      const { score, severity } = resolveLandingScore(db, row, icao, icaoType)
      return { ...row, score, severity }
    })
  )

  ipcMain.handle(IpcChannels.logbookListFlightScores, () => getLandingScoresForCompletedFlights(db))

  ipcMain.handle(IpcChannels.logbookGreatCircleRoute, (_event, depIcao: string, arrIcao: string) =>
    greatCircleWaypoints(depIcao, arrIcao)
  )

  // Simplified for both callers (Logbook review and TrackView's resume-an-in-progress-
  // flight catch-up load) — storage itself stays full resolution regardless, this only
  // shapes what crosses IPC and gets rendered. Live tracking's own point-by-point stream
  // (the 'point' event below) is completely separate and unaffected.
  ipcMain.handle(IpcChannels.trackPointList, (_event, flightId: number) => {
    // A client has not recorded the flight the sim PC is tracking: what the sim PC has recorded so far stands in for it, simplified the same way.
    const live = liveTrack?.(flightId)
    const points = live ?? listTrackPoints(db, flightId)
    return simplifyTrackPoints(points.filter((p) => p.excludedReason == null))
  })

  // Logbook's manual "Clean up track" button (winglog-backend's docs/plans/done/
  // resume-track-cleanup.md) — the same cleanup pass TrackingController already runs
  // live/at completion, run on demand for a flight with no active recorder at all
  // (one completed before Phase 2 existed, or the rare case the live check missed
  // something). Re-derives flownRouteJson from the now-corrected points afterward,
  // same as TrackingController.deriveFlownRoute does at completion, so a synced copy
  // doesn't keep the stale route — and syncs it, since track_point itself never syncs
  // but flownRouteJson does.
  ipcMain.handle(IpcChannels.trackPointCleanup, (_event, flightId: number) => {
    const result = runTrackCleanupForFlight(db, flightId)
    if (!result) return { excludedCount: 0, resegmentedCount: 0 }
    const points = listTrackPoints(db, flightId).filter((p) => p.excludedReason == null)
    const flownRouteJson = deriveFlownRouteJson(points)
    if (flownRouteJson) setFlownRoute(db, flightId, flownRouteJson)
    scheduleBackgroundSync()
    return { excludedCount: result.exclusions.length, resegmentedCount: result.segmentReassignments.length }
  })

  // Logbook's "Fill gaps from the flight plan" (winglog-backend's docs/plans/track-gap-fill.md): the flight's recording gaps
  // estimated along its OFP route, stored with the flight beside, never inside, its recorded points.
  ipcMain.handle(IpcChannels.trackEstimateGet, (_event, flightId: unknown) =>
    Number.isInteger(flightId) ? parseEstimatedStretches(getEstimatedTrackJson(db, flightId as number)) : []
  )

  ipcMain.handle(IpcChannels.trackEstimateFill, (_event, flightId: unknown): TrackEstimateResult => {
    const none = { count: 0, lengthNm: 0 }
    if (!Number.isInteger(flightId)) return { outcome: 'noGaps', ...none }
    const found = getFlight(db, flightId as number)
    const route = parseRouteFromOfpJson(found?.ofpJson ?? null)
    if (!found || route.length < 2) return { outcome: 'noRoute', ...none }
    const points = listTrackPoints(db, found.id).filter((p) => p.excludedReason == null)
    const stretches = fillTrackGaps(points, route)
    setEstimatedTrack(db, found.id, stretches.length > 0 ? JSON.stringify(stretches) : null)
    scheduleBackgroundSync()
    return stretches.length > 0
      ? { outcome: 'filled', count: stretches.length, lengthNm: estimatedLengthNm(stretches) }
      : { outcome: 'noGaps', ...none }
  })

  ipcMain.handle(IpcChannels.trackEstimateClear, (_event, flightId: unknown) => {
    if (!Number.isInteger(flightId)) return
    setEstimatedTrack(db, flightId as number, null)
    scheduleBackgroundSync()
  })
}

function registerAirlineLogbookQueries(ipcMain: IpcMain, db: WingLogDb): void {
  ipcMain.handle(IpcChannels.logbookListCompletedFlights, (_, id: unknown) =>
    listCompletedFlights(db, checkedAirlineFilter(db, id))
  )

  ipcMain.handle(IpcChannels.logbookGetStats, (_, id: unknown) =>
    getLogbookStats(db, checkedAirlineFilter(db, id))
  )
}
