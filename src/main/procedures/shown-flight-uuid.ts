/** The name a choice for the flight shown goes by between computers: its sync uuid. */
import type { WingLogDb } from '../db/client'
import { getFlightUuidById } from '../db/flight-repo'
import type { ProcedureSelectionStore } from './ProcedureSelectionStore'

/**
 * @param db The database.
 * @param selection The procedure store, which knows the flight it shows.
 * @returns The sync uuid of the flight the store shows, or null when it shows none: the name a choice for that flight goes by between computers.
 */
export function shownFlightUuid(
  db: WingLogDb,
  selection: Pick<ProcedureSelectionStore, 'shownFlightId'>
): string | null {
  const id = selection.shownFlightId()
  return id === null ? null : (getFlightUuidById(db, id) ?? null)
}
