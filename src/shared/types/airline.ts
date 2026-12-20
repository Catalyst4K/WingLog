/**
 * The pilot's own airlines and the flights scheduled ahead for their aircraft (winglog-backend's docs/plans/virtual-airline.md). The
 * database side is `src/main/db/airline-repo.ts` and `scheduled-flight-repo.ts`; nothing here reaches the renderer until steps 3 and 4.
 */

/** An airline the pilot made up. A flight or an aircraft with no airline belongs to the personal fleet. */
export interface Airline {
  id: number
  /** The airline's identity on every computer; `id` is this computer's own. */
  uuid: string
  name: string
  /** The airline's own three-letter code; it may be one a real airline uses (the editor warns, and allows it). */
  icao: string | null
  iata: string | null
  /** The telephony callsign. */
  callsign: string | null
  /** `#rrggbb`. */
  colour: string | null
  hubIcao: string | null
  /** A small PNG data URL, or null when the IATA code is drawn on the colour. */
  logo: string | null
  /** ISO 8601 UTC. The same on every computer, so "Since <date>" reads the same. */
  createdAt: string
  /** ISO 8601 UTC; set once the airline is deleted (its flights keep its name). */
  deletedAt: string | null
}

/** What the pilot gives to make an airline, already checked. */
export interface NewAirline {
  name: string
  icao?: string | null
  iata?: string | null
  callsign?: string | null
  colour?: string | null
  hubIcao?: string | null
  logo?: string | null
}

/** An edit: the airline and the fields that change. A field left out stays as it is. */
export interface AirlineUpdate extends Partial<NewAirline> {
  id: number
}

/** What happens to an airline's aircraft when it is deleted: they go to the personal fleet, retired unless the pilot says otherwise. */
export interface DeleteAirlineOptions {
  keepAircraftActive: boolean
}

/**
 * Where a scheduled flight is, worked out when it is read from the flight its `flightUuid` names, never stored:
 * - `fly-now`: not in Dispatch yet (no flight, or the flight was cancelled or deleted);
 * - `in-dispatch`: Dispatch's Fly saved a planned flight;
 * - `flying`: that flight is being tracked;
 * - `flown`: that flight is finished and saved, so the row is gone from the Schedule;
 * - `flight-not-synced`: it names a flight this computer does not have yet, so it must not offer Fly now (that would make a second flight).
 */
export type ScheduledFlightState = 'fly-now' | 'in-dispatch' | 'flying' | 'flown' | 'flight-not-synced'

/** A flight planned ahead. It has no airline of its own: the airline is its aircraft's. */
export interface ScheduledFlight {
  id: number
  uuid: string
  aircraftId: number
  depIcao: string
  arrIcao: string
  /** The number alone, as Dispatch's field holds it ("02"). */
  flightNumber: string | null
  /** When it is to leave the gate, ISO 8601 UTC. */
  scheduledOutUtc: string
  /** The uuid of the flight Dispatch saved for it, or null until then. */
  flightUuid: string | null
  state: ScheduledFlightState
}

/** The schedule row and the operator code used to prefill Dispatch. */
export interface ScheduleDispatch {
  flight: ScheduledFlight
  operatorIcao: string
}

/** What the pilot gives to schedule a flight, already checked. */
export interface NewScheduledFlight {
  aircraftId: number
  depIcao: string
  arrIcao: string
  flightNumber?: string | null
  scheduledOutUtc: string
}

/** An edit: the scheduled flight and the fields that change. A field left out stays as it is. */
export interface ScheduledFlightUpdate extends Partial<NewScheduledFlight> {
  id: number
}
