/**
 * The fleet's file formats: an aircraft as an export record, records as JSON or CSV text, and that text
 * back into raw records. Pure, with no Electron or filesystem, so the formats test on their own.
 */
import type { Aircraft, Airline, DataFormat, NewAircraft } from '@shared/ipc'
import { t } from '../i18n'
import type { AirlineReference } from './airline-repo'
import { parseCsvRows, toCsv, unmarkCsvText } from './csv'

/** The longest airline name or code read from a file; anything longer is not a real reference and matches nothing. */
const MAX_AIRLINE_REFERENCE_CHARS = 100

/** The fields a fleet export carries — NewAircraft's identity subset, and the airline by name and ICAO (an id means nothing on another
 *  install). id/createdAt are assigned on import, not carried over. Order is the CSV column order. */
export const AIRCRAFT_EXPORT_COLUMNS = [
  'registration',
  'icaoType',
  'operator',
  'operatorIata',
  'operatorIcao',
  'simbriefAirframeId',
  'simbriefType',
  'currentIcao',
  'airlineName',
  'airlineIcao'
] as const

/** An aircraft in a fleet export: its identity, and the airline it is in by name and ICAO, both null for the personal fleet. */
export type AircraftExportRecord = Omit<NewAircraft, 'airlineId'> & {
  airlineName?: string | null
  airlineIcao?: string | null
}

/**
 * An aircraft's identity, without its id or history.
 *
 * @param a The aircraft.
 * @param airline The airline it is in, when it is in one (a deleted airline too).
 * @returns The fields an export carries.
 */
export function toAircraftExportRecord(a: Aircraft, airline?: Airline): AircraftExportRecord {
  return {
    registration: a.registration,
    icaoType: a.icaoType,
    operator: a.operator,
    operatorIata: a.operatorIata,
    operatorIcao: a.operatorIcao,
    simbriefAirframeId: a.simbriefAirframeId,
    simbriefType: a.simbriefType,
    currentIcao: a.currentIcao,
    airlineName: airline?.name ?? null,
    airlineIcao: airline?.icao ?? null
  }
}

/**
 * @param record One raw record from a file, not yet trusted.
 * @returns The airline it names, from its `airlineName` and `airlineIcao`: only text of a sensible length counts, anything else is no reference.
 */
export function readAirlineReference(record: unknown): AirlineReference {
  const read = (key: string): string | null => {
    const value =
      typeof record === 'object' && record !== null ? (record as Record<string, unknown>)[key] : undefined
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed !== '' && trimmed.length <= MAX_AIRLINE_REFERENCE_CHARS ? trimmed : null
  }
  return { name: read('airlineName'), icao: read('airlineIcao') }
}

/**
 * Pure — no Electron, no filesystem — so the formats are unit-testable on their own.
 *
 * @param records The aircraft.
 * @param format JSON or CSV.
 * @returns The file's text.
 */
export function serializeAircraft(records: AircraftExportRecord[], format: DataFormat): string {
  if (format === 'json') return JSON.stringify(records, null, 2)
  const header = [...AIRCRAFT_EXPORT_COLUMNS]
  return toCsv([header, ...records.map((r) => header.map((column) => r[column] ?? null))])
}

/**
 * Untrusted text → an array of raw records, each still to be validated by
 * `parseAircraftInput` (which owns the field rules, so both formats and the renderer's own
 * IPC share one validator). A CSV blank cell is passed through as '' — `parseAircraftInput`
 * turns that into a cleared (null) field, same as a JSON null. Throws on text that isn't a
 * usable document at all (bad JSON, a CSV with no header), never on a single bad row.
 *
 * @param text The file's text.
 * @param format JSON or CSV.
 * @returns The raw records.
 * @throws When the text isn't JSON, or the CSV has no header.
 */
export function parseAircraftRecords(text: string, format: DataFormat): unknown[] {
  if (format === 'json') {
    const parsed: unknown = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : [parsed]
  }
  const [header, ...rows] = parseCsvRows(text)
  if (!header) throw new Error(t('errors.csvFileEmpty'))
  return rows.map((row) => {
    const record: Record<string, string> = {}
    header.forEach((name, i) => {
      const column = AIRCRAFT_EXPORT_COLUMNS.find((c) => c.toLowerCase() === name.toLowerCase())
      if (column) record[column] = unmarkCsvText(row[i] ?? '')
    })
    return record
  })
}
