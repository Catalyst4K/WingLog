/**
 * BeyondATC's "Cleared Approach" box as episodes (winglog-backend's docs/plans/approach-phase.md, plan check point 2). An episode starts when the
 * box is shown after 90 s or more without it; BeyondATC sends the boxes again on every change, so a box that stays up is one episode, and a
 * second clearance after a go-around (a gap) is a new one. The approach phase uses an episode once (tracking/approach-step.ts).
 */
import type { BeyondAtcInfoBox } from '@shared/ipc'

/** The box's title in BeyondATC's InfoBoxes. */
const CLEARED_APPROACH_TITLE = 'Cleared Approach'
/** The box must have been missing for this long (more than) for its next showing to be a new episode, in milliseconds. */
const EPISODE_GAP_MS = 90_000

/** Tells when each episode of the box starts. */
export class ClearedApproachEpisodes {
  /** When the box was first found missing; null while it is shown. It has been missing for ever before its first showing. */
  private missingSinceMs: number | null = Number.NEGATIVE_INFINITY

  /**
   * @param boxes The InfoBoxes BeyondATC shows now.
   * @param nowMs The time, epoch ms.
   * @returns The start of a new episode (`nowMs`), or null when the box is not shown or this is the same episode.
   */
  onInfoBoxes(boxes: readonly BeyondAtcInfoBox[], nowMs: number): number | null {
    if (!boxes.some((box) => box.title === CLEARED_APPROACH_TITLE)) {
      this.missingSinceMs ??= nowMs
      return null
    }
    // Measured from when it went, not from when it was last seen: nothing is sent while the boxes don't change.
    const isNew = this.missingSinceMs !== null && nowMs - this.missingSinceMs > EPISODE_GAP_MS
    this.missingSinceMs = null
    return isNew ? nowMs : null
  }
}
