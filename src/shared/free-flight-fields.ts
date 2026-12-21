/**
 * A free flight's typed-in fields, checked where they arrive (docs glass-map-pages.md, step 1b): on the sim PC's own window and on a second
 * computer's request across the link. They are untrusted there (the renderer is not a security boundary, and a twin's lookup is another
 * program's word), so one parser serves both and a bad field is refused, not stored.
 */

/** Longest sim registration kept (the sim's own is up to 12 characters). */
export const MAX_FREE_FLIGHT_REGISTRATION_CHARS = 16

/** Longest aircraft type code kept (an ICAO type designator is 2 to 4). */
export const MAX_FREE_FLIGHT_TYPE_CHARS = 8

/** Longest flight number kept (the callsign limit the online networks use). */
export const MAX_FREE_FLIGHT_NUMBER_CHARS = 12

/** An airport code as the free flight stores it: letters and digits, and a hyphen for the few idents that have one. */
const AIRPORT_CODE = /^[A-Z0-9][A-Z0-9-]{1,7}$/

/** The free flight's fields once checked and tidied. */
export interface FreeFlightFields {
  simRegistration: string | null
  simIcaoType: string | null
  depIcao: string
  arrIcao: string
  flightNumber: string | null
}

/**
 * @param value A field that may be text, null or absent.
 * @param maxChars The longest it may be once trimmed.
 * @returns The trimmed text (null when blank or absent), or undefined when it is not text or is too long.
 */
function text(value: unknown, maxChars: number): string | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length > maxChars) return undefined
  return trimmed || null
}

/**
 * @param value An airport code field.
 * @returns The code upper-cased, 'ZZZZ' (ICAO's "no location indicator") when blank or absent, or undefined when it is not a code.
 */
function airport(value: unknown): string | undefined {
  const code = text(value, 8)
  if (code === undefined) return undefined
  if (code === null) return 'ZZZZ'
  const upper = code.toUpperCase()
  return AIRPORT_CODE.test(upper) ? upper : undefined
}

/**
 * Checks the fields of a free flight that come from outside.
 *
 * @param value An object with `simRegistration`, `simIcaoType`, `depIcao`, `arrIcao` and `flightNumber`, from anywhere.
 * @returns The fields, tidied (type and airports upper-cased, blank airports 'ZZZZ'), or null when any is not what it should be.
 */
export function parseFreeFlightFields(value: unknown): FreeFlightFields | null {
  if (typeof value !== 'object' || value === null) return null
  const input = value as Record<string, unknown>
  const simRegistration = text(input.simRegistration, MAX_FREE_FLIGHT_REGISTRATION_CHARS)
  const simIcaoType = text(input.simIcaoType, MAX_FREE_FLIGHT_TYPE_CHARS)
  const flightNumber = text(input.flightNumber, MAX_FREE_FLIGHT_NUMBER_CHARS)
  const depIcao = airport(input.depIcao)
  const arrIcao = airport(input.arrIcao)
  if (
    simRegistration === undefined ||
    simIcaoType === undefined ||
    flightNumber === undefined ||
    depIcao === undefined ||
    arrIcao === undefined
  ) {
    return null
  }
  return {
    simRegistration,
    simIcaoType: simIcaoType ? simIcaoType.toUpperCase() : null,
    depIcao,
    arrIcao,
    flightNumber
  }
}
