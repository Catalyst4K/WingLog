/**
 * A flight's estimated stretches (`flight.estimated_track_json`, shared/track-gap-fill.ts): the parts of its path worked out from its flight plan,
 * drawn where no track was recorded.
 */
import { eq } from 'drizzle-orm'
import type { WingLogDb } from './client'
import { flight } from './schema'
import { nextStamp } from './stamp'

/**
 * The stretches of this flight's path estimated from its flight plan, as stored (schema.ts's estimatedTrackJson).
 *
 * @param db The database.
 * @param id The flight.
 * @returns The stored JSON, or null when there are none or the flight doesn't exist.
 */
export function getEstimatedTrackJson(db: WingLogDb, id: number): string | null {
  return (
    db.select({ json: flight.estimatedTrackJson }).from(flight).where(eq(flight.id, id)).get()?.json ?? null
  )
}

/**
 * Stores, or with null removes, the flight's estimated stretches.
 *
 * @param db The database.
 * @param id The flight.
 * @param estimatedTrackJson The stretches as JSON, or null for none.
 */
export function setEstimatedTrack(db: WingLogDb, id: number, estimatedTrackJson: string | null): void {
  db.update(flight)
    .set({ estimatedTrackJson, updatedAt: nextStamp(flight.updatedAt) })
    .where(eq(flight.id, id))
    .run()
}
