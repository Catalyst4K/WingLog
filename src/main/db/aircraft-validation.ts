/**
 * The one validator for aircraft input, used by create, update and import alike.
 */
import type { NewAircraft } from '@shared/ipc'
import {
  isCustomPhoto,
  isPhotographer,
  isPhotoUrl,
  isPlanespottersImage,
  isPlanespottersPage
} from '@shared/aircraft-photo'
import { t } from '../i18n'

const REQUIRED_STRING_FIELDS = ['registration', 'icaoType'] as const
const OPTIONAL_STRING_FIELDS = [
  'operator',
  'operatorIata',
  'operatorIcao',
  'simbriefAirframeId',
  'simbriefType',
  'simbriefAirframeDeveloper',
  'simbriefAirframeEngines',
  'simbriefAirframeRegistration',
  'currentIcao',
  'photoThumbnailUrl',
  'photoUrl',
  'customPhoto',
  'planespottersPhotoUrl',
  'planespottersPhotographer',
  'planespottersPageUrl'
] as const

export type AircraftInputResult = { data: NewAircraft } | { error: string }

/** Which photo fields hold what, so a link can't be a script and a picture can't be anything but one we made. */
const PHOTO_CHECKS = [
  ['photoThumbnailUrl', isPhotoUrl],
  ['photoUrl', isPhotoUrl],
  ['customPhoto', isCustomPhoto],
  ['planespottersPhotoUrl', isPlanespottersImage],
  ['planespottersPhotographer', isPhotographer],
  ['planespottersPageUrl', isPlanespottersPage]
] as const

/**
 * The first photo field holding something it may not.
 *
 * @param fields The optional string fields, trimmed.
 * @returns The error to show, or undefined when every photo field is fine.
 */
function photoError(
  fields: Partial<Record<(typeof OPTIONAL_STRING_FIELDS)[number], string | null>>
): string | undefined {
  for (const [field, isValid] of PHOTO_CHECKS) {
    const value = fields[field]
    if (typeof value === 'string' && !isValid(value)) return t('errors.photoInvalid', { field })
  }
  return undefined
}

/**
 * Validates and normalizes a whole aircraft from an untrusted source (an imported JSON
 * file, and defensively for IPC from the renderer) into a well-typed NewAircraft. Shared
 * by create and bulk import so they enforce the same rules as an edit, and need a
 * registration and a type as well.
 *
 * @param raw Anything: an imported record or the renderer's input.
 * @returns The aircraft, trimmed and typed, or the first error found.
 */
export function parseAircraftInput(raw: unknown): AircraftInputResult {
  if (typeof raw !== 'object' || raw === null) return { error: t('errors.expectedAnObject') }
  const input = raw as Record<string, unknown>
  for (const field of REQUIRED_STRING_FIELDS) {
    if (input[field] === undefined) return { error: t('errors.fieldRequired', { field }) }
  }
  const result = parseAircraftChanges(raw)
  return 'error' in result ? result : { data: result.data as NewAircraft }
}

/**
 * The same checks for an edit, which carries only the fields that change.
 *
 * @param raw Anything: the renderer's input.
 * @returns The fields present, trimmed and typed, or the first error found.
 */
export function parseAircraftChanges(raw: unknown): { data: Partial<NewAircraft> } | { error: string } {
  if (typeof raw !== 'object' || raw === null) return { error: t('errors.expectedAnObject') }
  const input = raw as Record<string, unknown>
  const required: Partial<Record<(typeof REQUIRED_STRING_FIELDS)[number], string>> = {}
  const fields: Partial<Record<(typeof OPTIONAL_STRING_FIELDS)[number], string | null>> = {}

  for (const field of REQUIRED_STRING_FIELDS) {
    const value = input[field]
    if (value === undefined) continue
    if (typeof value !== 'string' || value.trim() === '')
      return { error: t('errors.fieldRequired', { field }) }
    required[field] = value.trim()
  }

  for (const field of OPTIONAL_STRING_FIELDS) {
    const value = input[field]
    // Genuinely absent (an older import file that never had this key) — leave it alone,
    // don't touch whatever the row already has. A present-but-blank value (null or '') is
    // different: it's the caller explicitly clearing the field, so it must become a real
    // `null` here — not skipped — or an update's `.set()` never includes the column at
    // all and silently leaves the previous value in place (confirmed live, docs/plans/
    // simbrief-airframe-picker.md: switching a fleet aircraft off a custom SimBrief
    // airframe back to blank had no effect until this distinction was added).
    if (value === undefined) continue
    if (value === null || value === '') {
      fields[field] = null
      continue
    }
    if (typeof value !== 'string') return { error: t('errors.fieldMustBeString', { field }) }
    fields[field] = value.trim()
  }

  const problem = photoError(fields)
  if (problem) return { error: problem }

  const airline = parseAirlineId(input.airlineId)
  if ('error' in airline) return airline

  return { data: { ...required, ...fields, ...airline.data } }
}

/**
 * The form's Fleet field: which page the aircraft is on. Whether that airline exists is checked where the aircraft is written, which can
 * look in the database.
 *
 * @param raw The field as it came.
 * @returns Nothing to change when it is absent, null for the personal fleet, or the airline's id; an error for anything else.
 */
function parseAirlineId(raw: unknown): { data: { airlineId?: number | null } } | { error: string } {
  if (raw === undefined) return { data: {} }
  if (raw === null) return { data: { airlineId: null } }
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return { data: { airlineId: raw } }
  return { error: t('errors.missingOrMalformedField') }
}
