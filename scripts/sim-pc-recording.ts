/** What `npm run sim:pc` (e2e/sim-pc.ts) flies: the recorded flights, the choices typed for them, and a plan made up from a recording. */
import { parseArgs } from 'node:util'
import type { NewFlight } from '@shared/ipc'

const DEFAULT_SPEED = 10
const MAX_SPEED = 200
/** How much of the recording's time at the gate is kept, and the speed that ends it. */
const KEPT_PARKED_MS = 60_000
const MOVING_MS = 2
/** How many fixes the made-up plan has, spread along the recording. */
const PLAN_FIXES = 12
const FEET_PER_M = 3.28084
const EARTH_RADIUS_NM = 3440.065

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

/** What to fly, and how. */
export interface SimPcOptions {
  flight: ReplayFlight
  speed: number
  /** Whether the flight has no plan. */
  free: boolean
}

/**
 * @param args What was typed after the command.
 * @returns What to fly, and how.
 * @throws When a choice isn't one of those there are.
 */
export function readOptions(args: string[]): SimPcOptions {
  const { values } = parseArgs({
    args,
    options: { flight: { type: 'string' }, speed: { type: 'string' }, free: { type: 'boolean' } }
  })
  const name = values.flight ?? 'hop'
  const flight = Object.hasOwn(FLIGHTS, name) ? FLIGHTS[name] : undefined
  if (!flight) throw new Error(`--flight is one of: ${Object.keys(FLIGHTS).join(', ')}`)
  const speed = Number(values.speed ?? DEFAULT_SPEED)
  if (!(speed >= 1 && speed <= MAX_SPEED)) throw new Error(`--speed is from 1 to ${MAX_SPEED}`)
  return { flight, speed, free: values.free ?? false }
}

interface RecordedEvent {
  tOffsetMs: number
  data?: { groundSpeedMs?: number }
}

/**
 * Leaves out most of a recording's time at the gate (16 minutes of the short hop's), so it moves soon after tracking starts.
 *
 * @param recording The recording's text.
 * @returns The same recording, starting a minute before the aircraft first moves.
 */
export function trimRecording(recording: string): string {
  const [header, ...lines] = recording.trim().split('\n')
  const events = lines.map((line) => JSON.parse(line) as RecordedEvent)
  const moves = events.find((event) => (event.data?.groundSpeedMs ?? 0) > MOVING_MS)?.tOffsetMs ?? 0
  const from = Math.max(0, moves - KEPT_PARKED_MS)
  const kept = events.filter((event) => event.tOffsetMs >= from)
  const shifted = kept.map((event) => JSON.stringify({ ...event, tOffsetMs: event.tOffsetMs - from }))
  return [header, ...shifted, ''].join('\n')
}

/** The parts of a flight that come from its SimBrief plan. */
export type FlightPlan = Pick<
  NewFlight,
  'ofpId' | 'ofpJson' | 'routeString' | 'cruiseAltM' | 'schedOutUtc' | 'schedInUtc' | 'fuelPlannedKg' | 'pax'
>

interface Position {
  latitude: number
  longitude: number
  altitudeM: number
  onGround: boolean
}

/**
 * A made-up SimBrief plan along the recorded path, holding only what the app reads, so Track shows a planned flight: its route on the
 * map, its profile and how the time compares.
 *
 * @param recording The recording's text.
 * @param flight The flight it is.
 * @param speed How many times real speed it plays at, which its scheduled time follows.
 * @returns The plan.
 */
export function planFromRecording(recording: string, flight: ReplayFlight, speed: number): FlightPlan {
  const events = recording
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => JSON.parse(line) as { type: string; tOffsetMs: number; data: Position })
  const air = events.filter((event) => event.type === 'telemetry' && !event.data.onGround)
  const fixes = Array.from(
    { length: PLAN_FIXES },
    (_, i) => air[Math.round((i * (air.length - 1)) / (PLAN_FIXES - 1))].data
  )
  const cruiseAltM = Math.max(...air.map((event) => event.data.altitudeM))
  const out = Date.now()
  const arrives = out + (events[events.length - 1]?.tOffsetMs ?? 0) / speed
  const idents = fixes.map((_, i) => `RPL${String(i + 1).padStart(2, '0')}`)
  const route = idents.join(' ')
  return {
    ofpId: 'sim-pc',
    routeString: route,
    cruiseAltM,
    schedOutUtc: new Date(out).toISOString(),
    schedInUtc: new Date(arrives).toISOString(),
    fuelPlannedKg: 6000,
    pax: 142,
    ofpJson: JSON.stringify({
      fetch: { status: 'Success' },
      params: { request_id: 'sim-pc', units: 'kgs' },
      origin: { icao_code: flight.dep },
      destination: { icao_code: flight.arr },
      general: {
        icao_airline: 'RPA',
        flight_number: '72',
        route,
        initial_altitude: String(Math.round(cruiseAltM * FEET_PER_M))
      },
      aircraft: { icaocode: flight.icaoType, reg: 'G-TEST' },
      weights: { pax_count: '142', cargo: '1500', est_zfw: '55000', est_tow: '61000', est_ldw: '57000' },
      fuel: { plan_ramp: '6000' },
      times: { sched_out: String(Math.floor(out / 1000)), sched_in: String(Math.floor(arrives / 1000)) },
      navlog: {
        fix: fixes.map((fix, i) => ({
          ident: idents[i],
          pos_lat: String(fix.latitude),
          pos_long: String(fix.longitude),
          altitude_feet: String(Math.round(fix.altitudeM * FEET_PER_M)),
          distance: String(i === 0 ? 0 : Math.round(distanceNm(fixes[i - 1], fix)))
        }))
      }
    })
  }
}

/** Near enough over the few miles between two fixes: the map is taken as flat. */
function distanceNm(from: Position, to: Position): number {
  const radians = Math.PI / 180
  const north = (to.latitude - from.latitude) * radians
  const east = (to.longitude - from.longitude) * radians * Math.cos(from.latitude * radians)
  return Math.hypot(north, east) * EARTH_RADIUS_NM
}
