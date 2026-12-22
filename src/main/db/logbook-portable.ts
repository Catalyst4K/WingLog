/**
 * WingLog's own portable logbook format (winglog-backend docs/plans/data-export-import.md):
 * one record per completed flight, keyed by aircraft *registration* rather than an internal
 * id so a file moves between installs. It's a **summary**, not a backup — no OFP, no track
 * points (backup.ts is the whole-database path). Import restores the flights themselves;
 * the landing columns are export-only (a re-imported flight has no landing record).
 *
 * The airline a flight was flown for travels as its name and ICAO code, never its id (which means nothing on another install); an import
 * joins the flight to an airline here that matches, else the personal fleet.
 *
 * Units are explicit in the column names (`_kg`, `_fpm`, `_kt`) — the SI-internal rule stops
 * at the file boundary, and a spreadsheet user shouldn't have to guess.
 */
import type { Aircraft, Airline, DataFormat, Flight, Landing } from '@shared/ipc'
import { t } from '../i18n'
import { columnIndex, parseCsvRows, toCsv, unmarkCsvText } from './csv'

export interface LogbookRecord {
  registration: string
  icaoType: string
  flightNumber: string | null
  depIcao: string
  arrIcao: string
  outUtc: string
  inUtc: string
  blockMinutes: number | null
  airMinutes: number | null
  fuelOutKg: number | null
  fuelInKg: number | null
  fuelBurnKg: number | null
  /** The airline it was flown for, by name and ICAO; both null for the personal fleet. */
  airlineName: string | null
  airlineIcao: string | null
  landing: LogbookLandingSummary | null
}

/** The longest airline name or code read from a file; anything longer is not a real reference and is dropped. */
const MAX_AIRLINE_REFERENCE_CHARS = 100

export interface LogbookLandingSummary {
  touchdownFpm: number
  gForce: number
  crosswindKt: number | null
  runway: string | null
}

/** CSV column order — also the JSON key order for the flat fields. */
export const LOGBOOK_CSV_COLUMNS = [
  'registration',
  'aircraft_type',
  'flight_number',
  'dep_icao',
  'arr_icao',
  'out_utc',
  'in_utc',
  'block_minutes',
  'air_minutes',
  'fuel_out_kg',
  'fuel_in_kg',
  'fuel_burn_kg',
  'touchdown_fpm',
  'touchdown_g',
  'crosswind_kt',
  'landing_runway',
  'airline_name',
  'airline_icao'
] as const

const FPM_PER_MS = 196.850394
const KT_PER_MS = 1.943844

const round = (value: number, places: number): number => {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

/**
 * One flight → one record, or null when it can't be exported usefully: not completed, no
 * block times (an import needs both), or no identifiable aircraft. A free flight tracked
 * with no fleet aircraft falls back to the sim's own registration/type.
 *
 * @param f The flight.
 * @param aircraft Its fleet aircraft, if any.
 * @param landing Its last landing, if any.
 * @param airline The airline it was flown for, if any (a deleted airline too).
 * @returns The record, or null.
 */
export function toLogbookRecord(
  f: Flight,
  aircraft: Aircraft | undefined,
  landing: Landing | undefined,
  airline?: Airline
): LogbookRecord | null {
  if (f.status !== 'completed' || !f.actualOutUtc || !f.actualInUtc) return null
  const registration = aircraft?.registration ?? f.simRegistration
  const icaoType = aircraft?.icaoType ?? f.simIcaoType
  if (!registration || !icaoType) return null
  return {
    registration,
    icaoType,
    flightNumber: f.flightNumber,
    depIcao: f.depIcao,
    arrIcao: f.arrIcao,
    outUtc: f.actualOutUtc,
    inUtc: f.actualInUtc,
    blockMinutes: f.blockMinutes,
    airMinutes: f.airMinutes,
    fuelOutKg: f.fuelOutKg,
    fuelInKg: f.fuelInKg,
    fuelBurnKg: f.fuelBurnKg,
    airlineName: airline?.name ?? null,
    airlineIcao: airline?.icao ?? null,
    landing: landing ? landingSummary(landing) : null
  }
}

/**
 * @param landing A landing.
 * @returns Its rate, G-force, crosswind and runway, in the units the file names.
 */
function landingSummary(landing: Landing): LogbookLandingSummary {
  return {
    touchdownFpm: Math.round(landing.verticalSpeedMs * FPM_PER_MS),
    gForce: round(landing.gForce, 2),
    crosswindKt: landing.crosswindMs === null ? null : round(landing.crosswindMs * KT_PER_MS, 1),
    runway: landing.runwayIdent
  }
}

/**
 * Records as WingLog's JSON or CSV logbook.
 *
 * @param records The flights.
 * @param format JSON or CSV.
 * @returns The file's text.
 */
export function serializeLogbook(records: LogbookRecord[], format: DataFormat): string {
  if (format === 'json') return JSON.stringify(records, null, 2)
  return toCsv([
    [...LOGBOOK_CSV_COLUMNS],
    ...records.map((r) => [
      r.registration,
      r.icaoType,
      r.flightNumber,
      r.depIcao,
      r.arrIcao,
      r.outUtc,
      r.inUtc,
      r.blockMinutes,
      r.airMinutes,
      r.fuelOutKg,
      r.fuelInKg,
      r.fuelBurnKg,
      r.landing?.touchdownFpm ?? null,
      r.landing?.gForce ?? null,
      r.landing?.crosswindKt ?? null,
      r.landing?.runway ?? null,
      r.airlineName,
      r.airlineIcao
    ])
  ])
}

export type ParsedLogbookRow = { record: LogbookRecord; label: string } | { error: string; label: string }

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null

/**
 * @param value An airline's name or code as a file gives it.
 * @returns The text, or null when it is empty or too long to be a real reference.
 */
const airlineText = (value: unknown): string | null => {
  const s = text(value)
  return s !== null && s.length <= MAX_AIRLINE_REFERENCE_CHARS ? s : null
}

/**
 * Finite number, or null — accepts a JSON number or a CSV string, never NaN/Infinity.
 *
 * @param value A JSON number or a CSV cell.
 * @returns The number, or null.
 */
const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(n) ? n : null
}

/**
 * A UTC instant re-serialised to canonical ISO, or null if it isn't a real date.
 *
 * @param value The text.
 * @returns The ISO time, or null.
 */
const isoInstant = (value: unknown): string | null => {
  const s = text(value)
  if (!s) return null
  const ms = Date.parse(s)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

const icao = (value: unknown): string | null => {
  const s = text(value)?.toUpperCase() ?? null
  return s !== null && /^[A-Z0-9]{3,4}$/.test(s) ? s : null
}

/** Reads a record's fields by their JSON key, or by their CSV column name for a CSV row. */
type FieldReader = (jsonKey: string, csvKey: string) => unknown

/**
 * The landing summary of a record, when it has a touchdown rate and G-force. A JSON record keeps it
 * in a nested `landing` object; a CSV row has it as plain columns.
 *
 * @param o The record.
 * @param csv Whether it's a CSV row.
 * @returns The summary, or null.
 */
function toLandingSummary(o: Record<string, unknown>, csv: boolean): LogbookLandingSummary | null {
  const source = csv ? o : (o['landing'] as Record<string, unknown> | null | undefined)
  if (!source) return null
  const get: FieldReader = (jsonKey, csvKey) => source[csv ? csvKey : jsonKey]
  const touchdownFpm = num(get('touchdownFpm', 'touchdown_fpm'))
  const gForce = num(get('gForce', 'touchdown_g'))
  if (touchdownFpm === null || gForce === null) return null
  return {
    touchdownFpm,
    gForce,
    crosswindKt: num(get('crosswindKt', 'crosswind_kt')),
    runway: text(get('runway', 'landing_runway'))
  }
}

/** Validates one untrusted object (a JSON element, or a CSV row keyed by header) — a bad
 *  field degrades to a skipped row with a reason, never a throw.
 *
 * @param raw One JSON element, or one CSV row keyed by lower-case header.
 * @param csv Whether the keys are the CSV's column names.
 * @returns The record, or why the row can't be imported.
 */
function toRecord(raw: unknown, csv: boolean): ParsedLogbookRow {
  if (typeof raw !== 'object' || raw === null) {
    return { error: t('errors.expectedAnObject'), label: t('labels.unreadableRow') }
  }
  const o = raw as Record<string, unknown>
  const get: FieldReader = (jsonKey, csvKey) => o[csv ? csvKey : jsonKey]
  const registration = text(o['registration'])
  const dep = icao(get('depIcao', 'dep_icao'))
  const arr = icao(get('arrIcao', 'arr_icao'))
  const label =
    [registration, dep && arr ? `${dep}-${arr}` : null].filter(Boolean).join(' ') || t('labels.unreadableRow')

  const icaoType = text(get('icaoType', 'aircraft_type'))
  const outUtc = isoInstant(get('outUtc', 'out_utc'))
  const inUtc = isoInstant(get('inUtc', 'in_utc'))
  if (!registration || !icaoType || !dep || !arr || !outUtc || !inUtc) {
    return { error: t('errors.missingOrMalformedField'), label }
  }
  if (Date.parse(inUtc) < Date.parse(outUtc)) return { error: t('errors.inBlockBeforeOutBlock'), label }

  return {
    label,
    record: {
      registration,
      icaoType,
      flightNumber: text(get('flightNumber', 'flight_number')),
      depIcao: dep,
      arrIcao: arr,
      outUtc,
      inUtc,
      blockMinutes: num(get('blockMinutes', 'block_minutes')),
      airMinutes: num(get('airMinutes', 'air_minutes')),
      fuelOutKg: num(get('fuelOutKg', 'fuel_out_kg')),
      fuelInKg: num(get('fuelInKg', 'fuel_in_kg')),
      fuelBurnKg: num(get('fuelBurnKg', 'fuel_burn_kg')),
      airlineName: airlineText(get('airlineName', 'airline_name')),
      airlineIcao: airlineText(get('airlineIcao', 'airline_icao')),
      landing: toLandingSummary(o, csv)
    }
  }
}

/**
 * True for a CSV whose header is one of *ours* (as opposed to SimToolkitPro's).
 *
 * @param header The CSV's header row.
 * @returns True when it has WingLog's columns.
 */
export function isWingLogLogbookCsv(header: string[]): boolean {
  return columnIndex(header, 'registration') >= 0 && columnIndex(header, 'dep_icao') >= 0
}

/** Untrusted text → validated rows. Throws only when the text isn't a usable document at
 *  all (bad JSON, not an array, empty CSV); a bad *row* comes back as `{ error }`.
 *
 * @param textInput The file's text.
 * @param format JSON or CSV.
 * @returns One entry per row.
 * @throws When the text isn't a usable document.
 */
export function parseLogbook(textInput: string, format: DataFormat): ParsedLogbookRow[] {
  if (format === 'json') {
    const parsed: unknown = JSON.parse(textInput)
    if (!Array.isArray(parsed)) throw new Error(t('errors.expectedJsonArrayOfFlights'))
    return parsed.map((row) => toRecord(row, false))
  }
  const [header, ...rows] = parseCsvRows(textInput)
  if (!header) throw new Error(t('errors.csvFileEmpty'))
  const names = header.map((h) => h.toLowerCase())
  return rows.map((row) =>
    toRecord(Object.fromEntries(names.map((name, i) => [name, unmarkCsvText(row[i] ?? '')])), true)
  )
}
