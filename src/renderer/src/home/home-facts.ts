/**
 * The records as Home's totals box and the Logbook's Stats view say them (docs home-page.md, D4 and D5): which of the seven facts can
 * take their turn on Home, the one picked each time Home opens, and each record's words.
 */

import type { TFunction } from 'i18next'
import type { HomeRecords } from '@shared/ipc'
import { formatDuration } from '../track-times'
import { msToFpm } from '../units'

/** A record by name: the seven that take turns on Home, then the two only the Stats view shows. */
export type RecordKey = keyof HomeRecords

/** The facts that take turns on Home, in the Stats view's order (D4). */
export const ROTATING_FACTS = [
  'mostFlownRoute',
  'longestFlight',
  'favouriteType',
  'mostFlownAircraft',
  'mostVisitedAirport',
  'countriesVisited',
  'firstFlight'
] as const satisfies readonly RecordKey[]

/** Every record, in the Stats view's order. */
export const ALL_RECORDS: readonly RecordKey[] = [...ROTATING_FACTS, 'busiestMonth', 'smoothestLanding']

/** A route counts as the most flown only once it has been flown this often: one flight makes every route the most flown. */
const MOST_FLOWN_ROUTE_MIN_FLIGHTS = 2

const MS_PER_MINUTE = 60_000

/**
 * Whether a record has something to show: it exists, and on Home the most flown route has been flown at least twice (the Stats view
 * shows it at any count).
 *
 * @param records The records.
 * @param key Which one.
 * @param place Where it would be said; Home's one-line fact by default.
 * @returns True when it can be shown.
 */
export function hasRecord(records: HomeRecords, key: RecordKey, place: 'home' | 'stats' = 'home'): boolean {
  if (key === 'mostFlownRoute' && place === 'home')
    return (records.mostFlownRoute?.flights ?? 0) >= MOST_FLOWN_ROUTE_MIN_FLIGHTS
  return records[key] !== null
}

/**
 * Picks the fact for Home's totals box, from the seven those the logbook can give.
 *
 * @param records The records.
 * @param random A number from 0 (inclusive) to 1 (exclusive): the caller's `Math.random()`, given so a test can choose.
 * @returns The fact's key, or null when the logbook can give none.
 */
export function pickFact(records: HomeRecords, random: number): RecordKey | null {
  const available = ROTATING_FACTS.filter((key) => hasRecord(records, key))
  if (available.length === 0) return null
  return available[Math.min(available.length - 1, Math.floor(random * available.length))]
}

/** A record in words: its label, the value in the technical face, and a quiet detail after it. */
export interface RecordWords {
  label: string
  value: string
  detail: string | null
  /** The flight a record names, to open it; null when it names none. */
  flightId: number | null
}

/**
 * Says a record. Home and the Stats view label some records differently ("Most flown" on Home, "Most flown route" in the list), so the
 * caller says which.
 *
 * @param records The records.
 * @param key Which record; it must have something to show (`hasRecord`).
 * @param t The translation function.
 * @param language The app's language, for dates.
 * @param place Where it is said: Home's one-line fact or the Stats view's list.
 * @returns The words, or null when the record has nothing to show.
 */
export function recordWords(
  records: HomeRecords,
  key: RecordKey,
  t: TFunction,
  language: string,
  place: 'home' | 'stats'
): RecordWords | null {
  if (!hasRecord(records, key, place)) return null
  const said = SAY[key](records, { t, language, place })
  return said && { label: t(`home.records.${place}.${key}`), ...said }
}

/** What a record's words are made with. */
interface Saying {
  t: TFunction
  language: string
  place: 'home' | 'stats'
}

/** A record's words but its label, the same everywhere it is said. */
type Said = Omit<RecordWords, 'label'>

/** How each record is said, given the records; null when it is missing. */
const SAY: Record<RecordKey, (records: HomeRecords, saying: Saying) => Said | null> = {
  mostFlownRoute: ({ mostFlownRoute: route }, { t }) =>
    route && {
      value: `${route.depIcao} ⇄ ${route.arrIcao}`,
      detail: t('home.records.times', { count: route.flights }),
      flightId: null
    },
  longestFlight: ({ longestFlight: flight }) =>
    flight && {
      value: flightAndRoute(flight),
      detail: formatDuration(flight.blockMinutes * MS_PER_MINUTE),
      flightId: flight.flightId
    },
  favouriteType: ({ favouriteType: type }, { t }) =>
    type && {
      value: type.icaoType,
      detail: t('home.records.flights', { count: type.flights }),
      flightId: null
    },
  mostFlownAircraft: ({ mostFlownAircraft: aircraft }, { t }) =>
    aircraft && {
      value: aircraft.registration,
      detail: t('home.records.flights', { count: aircraft.flights }),
      flightId: null
    },
  mostVisitedAirport: ({ mostVisitedAirport: airport }, { t }) =>
    airport && {
      value: airport.icao,
      detail: t('home.records.visits', { count: airport.visits }),
      flightId: null
    },
  countriesVisited: ({ countriesVisited: countries }) =>
    countries && { value: String(countries.count), detail: null, flightId: null },
  firstFlight: ({ firstFlight: flight }, { language, place }) =>
    flight && {
      // Home's one line has room for the flight number alone.
      value: place === 'home' ? (flight.flightNumber ?? flightAndRoute(flight)) : flightAndRoute(flight),
      detail: flight.dateUtc ? formatDay(flight.dateUtc, language) : null,
      flightId: flight.flightId
    },
  busiestMonth: ({ busiestMonth: month }, { t, language }) =>
    month && {
      value: formatMonth(month.month, language),
      detail: t('home.records.flights', { count: month.flights }),
      flightId: null
    },
  smoothestLanding: ({ smoothestLanding: landing }, { t }) =>
    landing && {
      value: `${Math.round(msToFpm(landing.verticalSpeedMs))} fpm`,
      detail: t('home.records.landingAt', {
        flight: landing.flightNumber ?? flightAndRoute(landing),
        icao: landing.arrIcao
      }),
      flightId: landing.flightId
    }
}

/**
 * A flight as a record names it: its number, then its route.
 *
 * @param flight The flight.
 * @param flight.flightNumber Its number, if it has one.
 * @param flight.depIcao Where it left.
 * @param flight.arrIcao Where it landed.
 * @returns For example "SIA24 WSSS → KJFK", or just the route.
 */
function flightAndRoute(flight: { flightNumber: string | null; depIcao: string; arrIcao: string }): string {
  const route = `${flight.depIcao} → ${flight.arrIcao}`
  return flight.flightNumber ? `${flight.flightNumber} ${route}` : route
}

/**
 * A day, as the records say it.
 *
 * @param iso An ISO date-time.
 * @param language The app's language.
 * @returns For example "19 Oct 2025".
 */
export function formatDay(iso: string, language: string): string {
  return new Date(iso).toLocaleDateString(language, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  })
}

/**
 * A month, as the records say it.
 *
 * @param month YYYY-MM.
 * @param language The app's language.
 * @returns For example "April 2026".
 */
export function formatMonth(month: string, language: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(language, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  })
}

/**
 * A date as the pane's corner says it: the day and month, with the year when it isn't this year. In UTC, as the Stats view gives dates,
 * so the two never disagree by a day.
 *
 * @param iso An ISO date-time.
 * @param language The app's language.
 * @param now The time now, given so a test can choose.
 * @returns For example "17 Dec".
 */
export function shortDate(iso: string, language: string, now: Date = new Date()): string {
  const date = new Date(iso)
  const thisYear = date.getUTCFullYear() === now.getUTCFullYear()
  return date.toLocaleDateString(language, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    ...(thisYear ? {} : { year: 'numeric' })
  })
}
