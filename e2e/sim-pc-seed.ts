/** What the pretend sim PC (sim-pc.ts) holds before the Mac pairs with it: a fleet, an airline, past flights, a schedule and stands. */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Page } from '@playwright/test'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** Between two stands of the pretend row, in degrees of latitude (about 60 m). */
const STAND_GAP_DEG = 0.00054

/** The flight the replay flies. */
export interface ReplayFlight {
  fixture: string
  dep: string
  arr: string
  icaoType: string
}

/** The recorded flights to choose from, by the name typed after `--flight`. */
export const FLIGHTS: Record<string, ReplayFlight> = {
  hop: { fixture: 'short-hop-egll-egcc.ndjson', dep: 'EGLL', arr: 'EGCC', icaoType: 'A320' },
  arrival: { fixture: 'approach-iaf-egll.ndjson', dep: 'WSSS', arr: 'EGLL', icaoType: 'A388' },
  'go-around': { fixture: 'approach-go-around-zjsy.ndjson', dep: 'VHHH', arr: 'ZJSY', icaoType: 'A320' }
}

/** Past flights: aircraft (by its place in the fleet), route and minutes from gate to gate. */
const PAST: [number, string, string, number][] = [
  [0, 'EGCC', 'EGLL', 58],
  [1, 'EGLL', 'WSSS', 790],
  [2, 'EGLL', 'KJFK', 470],
  [1, 'WSSS', 'EGLL', 830],
  [2, 'KJFK', 'EGLL', 410],
  [0, 'EGLL', 'EDDF', 95],
  [0, 'EDDF', 'EGLL', 100]
]

/** Flights still to come: aircraft, route, number and hours from now. */
const AHEAD: [number, string, string, string, number][] = [
  [1, 'EGLL', 'WSSS', '11', 5],
  [2, 'EGLL', 'KJFK', '178', 27],
  [1, 'WSSS', 'EGLL', '12', 30],
  [2, 'LEMD', 'EGLL', '457', 54]
]

/**
 * Fills the sim PC, and leaves the replay's own flight ready to track.
 *
 * @param page The sim PC's window.
 * @param profile Its profile folder.
 * @param flight The flight the replay flies.
 */
export async function seedSimPc(page: Page, profile: string, flight: ReplayFlight): Promise<void> {
  const now = Date.now()
  const fleet = await page.evaluate(async (icaoType) => {
    const api = window.winglog
    const airline = await api.fleetAirlineSave({
      name: 'Replay Atlantic',
      icao: 'RPA',
      iata: 'R7',
      callsign: 'REPLAY',
      colour: '#31568a',
      hubIcao: 'EGLL'
    })
    const planes: [string, string, number | null][] = [
      ['G-TEST', icaoType, airline.id],
      ['G-RPLA', 'A359', airline.id],
      ['G-RPLB', 'B77W', null]
    ]
    const ids: number[] = []
    for (const [registration, type, airlineId] of planes) {
      ids.push((await api.aircraftCreate({ registration, icaoType: type, airlineId })).id)
    }
    return ids
  }, flight.icaoType)

  const db = new DatabaseSync(join(profile, 'winglog.db'))
  try {
    for (const [index, [plane, dep, arr, minutes]] of PAST.entries()) {
      const out = now - (PAST.length - index) * 3 * DAY_MS
      const id = await createFlight(page, { aircraftId: fleet[plane], dep, arr, number: `RPA${20 + index}` })
      completeFlight(db, id, out, minutes)
    }
    if (flight.dep === 'EGLL') addStands(db, flight)
  } finally {
    db.close()
  }

  await page.evaluate(
    async ([rows, planes]) => {
      for (const [plane, depIcao, arrIcao, flightNumber, at] of rows) {
        await window.winglog.scheduleSave({
          aircraftId: planes[plane],
          depIcao,
          arrIcao,
          flightNumber,
          scheduledOutUtc: new Date(at).toISOString()
        })
      }
    },
    [
      AHEAD.map(
        ([plane, dep, arr, number, hours]) =>
          [
            plane,
            dep,
            arr,
            number,
            Math.ceil((now + hours * HOUR_MS) / (5 * MINUTE_MS)) * 5 * MINUTE_MS
          ] as const
      ),
      fleet
    ] as const
  )
  await createFlight(page, { aircraftId: fleet[0], dep: flight.dep, arr: flight.arr, number: 'RPA72' })
}

async function createFlight(
  page: Page,
  flight: { aircraftId: number; dep: string; arr: string; number: string }
): Promise<number> {
  return page.evaluate(
    async ({ aircraftId, dep, arr, number }) =>
      (await window.winglog.flightCreate({ aircraftId, depIcao: dep, arrIcao: arr, flightNumber: number }))
        .id,
    flight
  )
}

/** Turns a planned flight into one flown: the app has no way to do that without flying it. */
function completeFlight(db: DatabaseSync, id: number, outMs: number, minutes: number): void {
  const at = (minute: number): string => new Date(outMs + minute * MINUTE_MS).toISOString()
  db.prepare(
    `UPDATE flight SET status = 'completed', actual_out_utc = ?, actual_off_utc = ?, actual_on_utc = ?, actual_in_utc = ?,
     block_minutes = ?, air_minutes = ?, updated_at = ? WHERE id = ?`
  ).run(at(0), at(12), at(minutes - 8), at(minutes), minutes, minutes - 20, new Date().toISOString(), id)
}

/** Five stands in a row, the middle one (N6, the pretend GSX's gate) where the recorded aircraft is parked. */
function addStands(db: DatabaseSync, flight: ReplayFlight): void {
  const insert = db.prepare(
    `INSERT INTO navdata_stand (icao, name, name_code, number, suffix, heading_deg, lat, lon, fetched_at)
     VALUES (?, 'N', 0, ?, 0, 270, ?, ?, ?)`
  )
  for (const number of [4, 5, 6, 7, 8]) {
    const lat = PARKED.lat + (number - 6) * STAND_GAP_DEG
    insert.run(flight.dep, number, lat, PARKED.lon, new Date().toISOString())
  }
}

/** Where the short hop's recording starts, at Heathrow's Terminal 5. */
const PARKED = { lat: 51.47233, lon: -0.48585 }
