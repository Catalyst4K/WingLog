/**
 * Step-climb simulation: a recorded flight replayed through the real step-climb controller, BeyondATC service and tracking, and
 * what the step climb did compared with what it did live (flight 456, 2026-12-11: SimBrief's last step, 11,300 m, was granted by
 * BeyondATC as the InfoBox `Climb To Altitude: 11,300m`, but WingLog did not read that box, waited out its timeout and dropped the
 * step). The pure pieces are here; step-climb.sim.ts runs them on this machine's data and step-climb-report.ts draws the result.
 */

/** One event of the step climb, in ms into the capture. */
export interface StepClimbEvent {
  atMs: number
  /** The line as the controller wrote it, without the "[step-climb] " prefix. */
  text: string
}

/** A telemetry sample, thinned for the figure. */
export interface AltitudeSample {
  atMs: number
  altitudeFt: number
  /** The cleared level the InfoBoxes last showed, or null before any. */
  clearedFt: number | null
}

/** What the step climb did on one flight. */
export interface StepClimbFindings {
  flightId: number
  route: string
  aircraft: string
  /** When the capture started, epoch ms. */
  capturedAtMs: number
  endMs: number
  samples: AltitudeSample[]
  /** What the replay's step climb did. */
  replay: StepClimbEvent[]
  /** What it did live, from main.log (empty when the log has none for the flight). */
  live: StepClimbEvent[]
}

/** The log's `[step-climb]` lines, as written by electron-log: `[2026-12-11 08:31:20.303] [info]  [step-climb] requesting ...`. */
const STEP_CLIMB_LINE =
  /^\[(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{1,3})\] \[\w+\]\s+\[step-climb\] (.*)$/

/**
 * The step climb's lines in a main.log's text that fall inside a capture, as events in ms into it. Times in the log are local.
 *
 * @param text The log's text.
 * @param capturedAtMs When the capture started, epoch ms.
 * @param endMs How long the capture runs, ms.
 * @returns The events, in order.
 */
export function liveStepClimbEvents(text: string, capturedAtMs: number, endMs: number): StepClimbEvent[] {
  const events: StepClimbEvent[] = []
  for (const line of text.split(/\r?\n/)) {
    const match = STEP_CLIMB_LINE.exec(line)
    if (!match) continue
    const [, y, mo, d, h, mi, s, ms, message] = match
    const at = new Date(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(h),
      Number(mi),
      Number(s),
      Number((ms ?? '').padEnd(3, '0'))
    ).getTime()
    const atMs = at - capturedAtMs
    if (atMs >= 0 && atMs <= endMs) events.push({ atMs, text: message ?? '' })
  }
  return events
}

/** A request's end, as the controller logs it: `request 37100 ft: noAnswer` or `request 37100 ft: unavailable, dropped`. */
const REQUEST_END = /^request (\d+) ft: (\w+)(, dropped)?$/

/**
 * How each request ended.
 *
 * @param events One run's events.
 * @returns The levels asked for, feet rounded to 100, with the outcome and whether the level was dropped.
 */
export function requestOutcomes(
  events: StepClimbEvent[]
): { atMs: number; altitudeFt: number; outcome: string; dropped: boolean }[] {
  return events.flatMap((e) => {
    const match = REQUEST_END.exec(e.text)
    return match
      ? [
          {
            atMs: e.atMs,
            altitudeFt: Number(match[1]),
            outcome: match[2] ?? '',
            dropped: match[3] !== undefined
          }
        ]
      : []
  })
}

/**
 * Keeps about one sample in every `everyMs`, so a ten-hour flight draws as a few hundred points.
 *
 * @param samples Every sample, in order.
 * @param everyMs The gap to keep.
 * @returns The thinned samples; the first and last always stay.
 */
export function thin(samples: AltitudeSample[], everyMs: number): AltitudeSample[] {
  const out: AltitudeSample[] = []
  for (const sample of samples) {
    const last = out.at(-1)
    if (!last || sample.atMs - last.atMs >= everyMs) out.push(sample)
  }
  const final = samples.at(-1)
  if (final && out.at(-1) !== final) out.push(final)
  return out
}
