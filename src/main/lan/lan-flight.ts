/** What the second-screen server tells a device about the flight, read-only and assembled here so no database handle crosses. */

import type { Flight, LanDeviceKind, LanFlightSnapshot, ProcedureSelection, TrackPoint } from '@shared/ipc'
import { eq } from 'drizzle-orm'
import { airline } from '../db/schema'
import { screenOfp } from '@shared/screen-ofp'
import type { WingLogDb } from '../db/client'
import { getAirlineById } from '../db/airline-repo'
import { storedAirlineLogo } from '../airlines/stored-logo'
import { getLiveAircraftById } from '../db/aircraft-repo'
import { getFlightUuidById, getLiveFlight, listFlightSummaries } from '../db/flight-repo'
import { listTrackPoints } from '../db/track-point-repo'
import { simplifyTrackPoints } from '../tracking/track-simplify'

/**
 * The flight as one kind of device is sent it: each gets only the part of the OFP it reads. Another WingLog reads none of it from the
 * message (it has the flight's own copy by sync); a phone or tablet gets the sections its pages show.
 *
 * @param snapshot The flight shown, or null.
 * @param kind The kind of device.
 * @returns The snapshot to send it; the one given when there is no OFP in it.
 */
export function flightForDevice(snapshot: unknown, kind: LanDeviceKind): unknown {
  const flight = (snapshot as { flight?: { ofpJson?: unknown } } | null)?.flight
  if (!flight || typeof flight.ofpJson !== 'string') return snapshot
  const ofpJson = kind === 'twin' ? null : screenOfp(flight.ofpJson)
  return { ...(snapshot as object), flight: { ...flight, ofpJson } }
}

/**
 * The flight a second screen shows: the one being tracked, otherwise the newest flight still only planned (as Track's own map previews it).
 *
 * @param db The database.
 * @param activeFlightId The flight being tracked, if any.
 * @returns The flight's id, or undefined when there is none.
 */
export function shownFlightId(db: WingLogDb, activeFlightId: number | undefined): number | undefined {
  if (activeFlightId !== undefined) return activeFlightId
  return listFlightSummaries(db).find((f) => f.status === 'planned')?.id
}

/**
 * @param db The database.
 * @param activeFlightId The flight being tracked, if any.
 * @returns The flight shown with its saved choice of procedures, or undefined when there is none.
 */
export function shownFlight(db: WingLogDb, activeFlightId: number | undefined): Flight | undefined {
  const id = shownFlightId(db, activeFlightId)
  return id === undefined ? undefined : getLiveFlight(db, id)
}

/**
 * A short text that changes whenever the flight shown, or the flight itself, changes, so a connected device can be sent the new one.
 *
 * @param db The database.
 * @param activeFlightId The flight being tracked, if any.
 * @returns The key.
 */
export function lanFlightKey(db: WingLogDb, activeFlightId: number | undefined): string {
  const id = shownFlightId(db, activeFlightId)
  const flight = id === undefined ? undefined : getLiveFlight(db, id)
  return flight
    ? JSON.stringify([
        flight.id,
        flight.status,
        flight.ofpId,
        flight.flightNumber,
        flight.depIcao,
        flight.arrIcao,
        flight.actualOnUtc,
        airlineRevision(db, flight.airlineId)
      ])
    : 'none'
}

/**
 * @param db The database.
 * @param activeFlightId The flight being tracked, if any.
 * @param chosen The SID, STAR and approach the PC's own window last chose; the flight's saved choice when left out.
 * @returns The flight shown with its recorded track, or null when there is none.
 */
export function lanFlightSnapshot(
  db: WingLogDb,
  activeFlightId: number | undefined,
  chosen?: ProcedureSelection
): LanFlightSnapshot | null {
  const shownId = shownFlightId(db, activeFlightId)
  if (shownId === undefined) return null
  const flight = getLiveFlight(db, shownId)
  if (!flight) return null
  const aircraft = flight.aircraftId === null ? undefined : getLiveAircraftById(db, flight.aircraftId)
  return {
    flight: {
      flightId: flight.id,
      uuid: getFlightUuidById(db, flight.id) ?? null,
      tracking: flight.id === activeFlightId,
      depIcao: flight.depIcao,
      arrIcao: flight.arrIcao,
      flightNumber: flight.flightNumber,
      schedInUtc: flight.schedInUtc,
      actualOnUtc: flight.actualOnUtc,
      registration: aircraft?.registration ?? null,
      icaoType: aircraft?.icaoType ?? null,
      operatorIata: aircraft?.operatorIata ?? null,
      ...flightAirlineMark(db, flight.airlineId),
      ofpJson: flight.ofpJson,
      selection: chosen ?? {
        departureRunway: flight.selectedDepartureRunway,
        sidIdent: flight.selectedSidIdent,
        sidTransition: flight.selectedSidTransition,
        starIdent: flight.selectedStarIdent,
        starTransition: flight.selectedStarTransition,
        approachIdent: flight.selectedApproachIdent,
        approachTransition: flight.selectedApproachTransition,
        arrivalIcao: flight.selectedArrivalIcao
      }
    },
    trackPoints: trackForDevices(db, flight.id)
  }
}

/**
 * The track as a device is sent it: thinned as the app's own screens draw it, so that a long flight's message stays a few hundred KB
 * however often a device reconnects. A twin still gets every point for its own database, by LAN sync.
 *
 * @param db The database.
 * @param flightId The flight.
 * @returns The points that shape the track, without the ones a cleanup excluded.
 */
function trackForDevices(db: WingLogDb, flightId: number): TrackPoint[] {
  return simplifyTrackPoints(listTrackPoints(db, flightId).filter((p) => p.excludedReason == null))
}

function flightAirlineMark(
  db: WingLogDb,
  id: number | null
): Pick<LanFlightSnapshot['flight'], 'airlineMark'> {
  const row = id === null ? undefined : getAirlineById(db, id)
  if (!row || !row.name.trim() || row.name.length > 80 || /\p{Cc}/u.test(row.name)) return {}
  return {
    airlineMark: {
      name: row.name,
      iata: row.iata && /^[A-Z0-9]{2}$/.test(row.iata) ? row.iata : null,
      colour: row.colour && /^#[0-9a-f]{6}$/i.test(row.colour) ? row.colour : null,
      logo: storedAirlineLogo(row.logo) ? row.logo : null
    }
  }
}

function airlineRevision(db: WingLogDb, id: number | null): string | null {
  if (id === null) return null
  return db.select({ at: airline.updatedAt }).from(airline).where(eq(airline.id, id)).get()?.at ?? null
}
