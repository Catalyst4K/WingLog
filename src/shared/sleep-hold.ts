/**
 * A link held closed while its computer sleeps (winglog-backend's docs/plans/v2-polish.md, step 6). It is opened again when the computer
 * says it has woken; this notices a computer that has plainly been awake for a while though nothing said so.
 */

/** A held link is opened again after the computer has run this long without a gap, in milliseconds. A dark wake lasts under a minute. */
const MISSED_WAKE_MS = 2 * 60_000

/** How long the computer has run without a gap since its link was held. */
export class SleepHold {
  private awakeMs = 0
  private checkedAtMs = Date.now()

  /** @param checkEveryMs How often `missedWake` is asked, in milliseconds: a gap of twice this is the computer asleep. */
  constructor(private readonly checkEveryMs: number) {}

  /** @returns True once the computer has run for two minutes without a gap. */
  missedWake(): boolean {
    const now = Date.now()
    const sinceLast = now - this.checkedAtMs
    this.checkedAtMs = now
    this.awakeMs = sinceLast < 2 * this.checkEveryMs ? this.awakeMs + sinceLast : 0
    return this.awakeMs >= MISSED_WAKE_MS
  }
}
