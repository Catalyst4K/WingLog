/**
 * The settings a second computer takes from the sim PC once, when it pairs (winglog-backend's docs/plans/multi-device.md, step 4): the
 * SimBrief username and the units. Each is stored only where this computer has none of its own, and nothing is synced after that. The sim
 * PC is external data here: its answer is checked whole, and one bad field means nothing is stored.
 */

import type { AltitudeUnit, LandingDistanceUnit, WeightUnit, WindSpeedUnit } from '@shared/ipc'
import type { WingLogDb } from '../db/client'
import {
  deleteSetting,
  getAltitudeUnit,
  getLandingDistanceUnit,
  getSetting,
  getSimbriefUsername,
  getWeightUnit,
  getWindSpeedUnit,
  setSetting,
  TWIN_SETTING_KEYS
} from '../db/settings-repo'

/** What the sim PC answers. */
export interface TwinSettings {
  simbriefUsername: string | null
  weightUnit: WeightUnit
  altitudeUnit: AltitudeUnit
  windSpeedUnit: WindSpeedUnit
  landingDistanceUnit: LandingDistanceUnit
}

/** Longest SimBrief username taken from the sim PC. */
const MAX_USERNAME_CHARS = 64
/** Set from pairing until the sim PC's settings have been taken, so a quit in between does not lose them. */
const WANTED_KEY = 'takeSimPcSettings'

const WEIGHT_UNITS: readonly WeightUnit[] = ['kg', 'lb']
const ALTITUDE_UNITS: readonly AltitudeUnit[] = ['ft', 'm', 'hybrid']
const WIND_SPEED_UNITS: readonly WindSpeedUnit[] = ['kt', 'mps']
const LANDING_DISTANCE_UNITS: readonly LandingDistanceUnit[] = ['ft', 'm']

/**
 * @param db The sim PC's database.
 * @returns The settings it gives a second computer: the units are the ones it shows, chosen or not. A username the second computer would
 *   refuse is left out, so it does not cost it the units.
 */
export function readTwinSettings(db: WingLogDb): TwinSettings {
  const username = getSimbriefUsername(db) ?? null
  return {
    simbriefUsername: isUsername(username) ? username : null,
    weightUnit: getWeightUnit(db),
    altitudeUnit: getAltitudeUnit(db),
    windSpeedUnit: getWindSpeedUnit(db),
    landingDistanceUnit: getLandingDistanceUnit(db)
  }
}

/**
 * @param value A username from the sim PC.
 * @returns True when it is none, or a short line of text.
 */
function isUsername(value: unknown): value is string | null {
  if (value === null) return true
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_USERNAME_CHARS &&
    !/\p{Cc}/u.test(value)
  )
}

/**
 * @param units The units there are.
 * @param value A unit from the sim PC.
 * @returns True when it is one of them.
 */
function isOneOf<Unit>(units: readonly Unit[], value: unknown): value is Unit {
  return units.includes(value as Unit)
}

/**
 * @param value The sim PC's answer.
 * @returns It, checked, or null when any of it is not what it should be.
 */
export function parseTwinSettings(value: unknown): TwinSettings | null {
  if (typeof value !== 'object' || value === null) return null
  const { simbriefUsername, weightUnit, altitudeUnit, windSpeedUnit, landingDistanceUnit } = value as Record<
    string,
    unknown
  >
  if (
    !isUsername(simbriefUsername) ||
    !isOneOf(WEIGHT_UNITS, weightUnit) ||
    !isOneOf(ALTITUDE_UNITS, altitudeUnit) ||
    !isOneOf(WIND_SPEED_UNITS, windSpeedUnit) ||
    !isOneOf(LANDING_DISTANCE_UNITS, landingDistanceUnit)
  ) {
    return null
  }
  return { simbriefUsername, weightUnit, altitudeUnit, windSpeedUnit, landingDistanceUnit }
}

/**
 * Notes that the next sync should take the sim PC's settings.
 *
 * @param db This computer's database.
 */
export function wantSimPcSettings(db: WingLogDb): void {
  setSetting(db, WANTED_KEY, 'yes')
}

/**
 * @param db This computer's database.
 * @returns True when this computer has paired and not yet taken the sim PC's settings.
 */
export function simPcSettingsWanted(db: WingLogDb): boolean {
  return getSetting(db, WANTED_KEY) !== undefined
}

/**
 * Stores each of the sim PC's settings that this computer has none of, and notes that they have been taken.
 *
 * @param db This computer's database.
 * @param settings The sim PC's settings, checked.
 */
export function storeTwinSettings(db: WingLogDb, settings: TwinSettings): void {
  for (const [field, key] of Object.entries(TWIN_SETTING_KEYS)) {
    const value = settings[field as keyof TwinSettings]
    if (value && !getSetting(db, key)) setSetting(db, key, value)
  }
  deleteSetting(db, WANTED_KEY)
}
