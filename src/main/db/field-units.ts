/**
 * What sync merges one by one in the four tables that have a time per field (winglog-backend docs/plans/flight-458-notes.md, step 5a; the
 * scheduled flight joined them in docs/plans/virtual-airline.md): a unit is one column, or a few columns that only make sense together and so
 * share one time and move together. `field_times` is keyed by unit, and the triggers that stamp it (migrations 0051 and 0053) list the same
 * units: a test fails if a column is added without them.
 */

import { getTableColumns } from 'drizzle-orm'
import type { aircraft, flight, landing, scheduledFlight } from './schema'

/** A table whose rows are merged field by field. Airlines, invoices and GSX routines are whole documents and keep the whole-row rule. */
export type MergedTable = typeof aircraft | typeof flight | typeof landing | typeof scheduledFlight

/** The name of a merged table in the database, which is also the name its triggers carry. */
export type MergedTableName = 'aircraft' | 'flight' | 'landing' | 'scheduled_flight'

/** Unit name to the properties it holds. */
export type FieldUnits = Record<string, string[]>

interface TableRules {
  /** Columns that move together, by unit name. */
  groups: FieldUnits
  /** Columns merged by their own rule or never: linked after a pull, united, or the row's parent. */
  own: string[]
}

/** Parents, as local ids: a number that means something else on another computer. */
export const LOCAL_REFERENCES: readonly string[] = ['aircraftId', 'airlineId']

/** The row's identity, the merge's own bookkeeping, and when this computer made its copy. */
const NEVER_MERGED = ['id', 'uuid', 'updatedAt', 'fieldTimes', 'createdAt']

const RULES: Record<string, TableRules> = {
  aircraft: {
    groups: {
      airframe: [
        'simbriefAirframeId',
        'simbriefType',
        'simbriefAirframeDeveloper',
        'simbriefAirframeEngines',
        'simbriefAirframeRegistration'
      ],
      planespotters: ['planespottersPhotoUrl', 'planespottersPhotographer', 'planespottersPageUrl']
    },
    own: ['replacedByAircraftId']
  },
  flight: {
    groups: {
      ofp: ['ofpId', 'ofpJson'],
      procedures: [
        'selectedDepartureRunway',
        'selectedSidIdent',
        'selectedSidTransition',
        'selectedStarIdent',
        'selectedStarTransition',
        'selectedApproachIdent',
        'selectedApproachTransition',
        'selectedArrivalIcao'
      ],
      stand: ['parkedStandIcao', 'parkedStand'],
      online: ['onlineNetwork', 'onlineCallsign']
    },
    own: ['goAroundsJson']
  },
  landing: {
    groups: { runway: ['runwayIdent', 'runwaySource', 'distanceFromThresholdM', 'centrelineOffsetM'] },
    own: ['flightId']
  },
  scheduled_flight: { groups: {}, own: [] }
}

/**
 * @param table The table.
 * @param name Its name in the database.
 * @returns Every unit of the table: its groups, and each other merged column on its own.
 */
export function fieldUnits(table: MergedTable, name: MergedTableName): FieldUnits {
  const { groups, own } = RULES[name]
  const grouped = new Set(Object.values(groups).flat())
  const units: FieldUnits = { ...groups }
  for (const property of Object.keys(getTableColumns(table))) {
    if (NEVER_MERGED.includes(property) || own.includes(property) || grouped.has(property)) continue
    units[property] = [property]
  }
  return units
}
