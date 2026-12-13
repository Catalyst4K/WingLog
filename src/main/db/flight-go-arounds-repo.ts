/**
 * A flight's saved go-arounds (`flight.go_arounds_json`, shared/go-arounds.ts): winglog-backend's docs/plans/approach-phase.md, step 3. Written by
 * the sim PC while it tracks the flight; `upsertFlightByUuid` (flight-repo.ts) keeps them when another computer's copy of the row arrives.
 */
import { eq } from 'drizzle-orm'
import {
  mergeGoAroundsJson,
  parseGoArounds,
  serializeGoArounds,
  type SavedGoAround
} from '@shared/go-arounds'
import type { WingLogDb } from './client'
import { flight } from './schema'

/**
 * Adds a go-around to the flight (once: the same time and kind is not added twice) and marks the row changed so it syncs.
 *
 * @param db The database.
 * @param id The flight.
 * @param goAround The go-around.
 */
export function addGoAround(db: WingLogDb, id: number, goAround: SavedGoAround): void {
  const row = db.select({ json: flight.goAroundsJson }).from(flight).where(eq(flight.id, id)).get()
  if (!row) return
  const goAroundsJson = mergeGoAroundsJson(row.json, serializeGoArounds([goAround]))
  if (goAroundsJson === row.json) return
  db.update(flight).set({ goAroundsJson, updatedAt: new Date().toISOString() }).where(eq(flight.id, id)).run()
}

/**
 * @param db The database.
 * @param id The flight.
 * @returns Its saved go-arounds, oldest first.
 */
export function listGoArounds(db: WingLogDb, id: number): SavedGoAround[] {
  const row = db.select({ json: flight.goAroundsJson }).from(flight).where(eq(flight.id, id)).get()
  return parseGoArounds(row?.json)
}

/**
 * @param db The database.
 * @param uuid The flight's sync uuid.
 * @returns The saved go-arounds column of the local row with that uuid, or null when there is none.
 */
export function localGoAroundsJson(db: WingLogDb, uuid: string): string | null {
  return (
    db.select({ json: flight.goAroundsJson }).from(flight).where(eq(flight.uuid, uuid)).get()?.json ?? null
  )
}
