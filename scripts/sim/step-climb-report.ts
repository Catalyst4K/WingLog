/**
 * The report page for `npm run sim -- step-climb`: the flight's altitude and the level BeyondATC showed as cleared over the whole
 * flight, then a close-up of the step requests, with what the step climb did live above what it does now, and both logs in full.
 */
import type { Report, ReportSection } from './report'
import { escapeHtml } from './svg'
import {
  requestOutcomes,
  type AltitudeSample,
  type StepClimbEvent,
  type StepClimbFindings
} from './step-climb'

const ALTITUDE_COLOUR = '#1c7ed6'
const CLEARED_COLOUR = '#2f9e44'
const REQUEST_COLOUR = '#e8590c'
const ANSWER_COLOUR = '#7048e8'
const BAD_COLOUR = '#c92a2a'
const WIDTH = 760
const HEIGHT = 220
const MARGIN = { left: 56, right: 12, top: 14, bottom: 28 }

/**
 * @param epochMs A moment.
 * @returns "08:31:20 UTC".
 */
function clockUtc(epochMs: number): string {
  return `${new Date(epochMs).toISOString().slice(11, 19)} UTC`
}

/**
 * @param feet A level.
 * @returns "37,073 ft (11,300 m)".
 */
function levelText(feet: number): string {
  return `${Math.round(feet).toLocaleString('en-US')} ft (${Math.round(feet * 0.3048).toLocaleString('en-US')} m)`
}

/** How an event looks on the figure, by what its line says. */
function eventStyle(text: string): { colour: string; label: string } | null {
  if (text.startsWith('requesting ')) return { colour: REQUEST_COLOUR, label: 'asked' }
  const end = /^request \d+ ft: (\w+)/.exec(text)
  if (end) return { colour: end[1] === 'granted' ? CLEARED_COLOUR : BAD_COLOUR, label: end[1] ?? '' }
  if (text.startsWith('already cleared')) return { colour: CLEARED_COLOUR, label: 'already cleared' }
  if (text.startsWith('cleared level') && text.includes('from InfoBoxes'))
    return { colour: ANSWER_COLOUR, label: 'box read' }
  return null
}

/**
 * A line chart of altitude and cleared level against time, with the events as vertical lines.
 *
 * @param samples The samples to draw.
 * @param events The events in the window, drawn as marks.
 * @param fromMs Window start, ms into the capture.
 * @param toMs Window end.
 * @param capturedAtMs For the clock labels.
 * @param caption What the figure shows.
 * @returns The figure's HTML.
 */
function chart(
  samples: AltitudeSample[],
  events: StepClimbEvent[],
  fromMs: number,
  toMs: number,
  capturedAtMs: number,
  caption: string
): string {
  const inWindow = samples.filter((s) => s.atMs >= fromMs && s.atMs <= toMs)
  if (inWindow.length < 2)
    return `<p class="note">${escapeHtml(caption)}: nothing recorded in this window.</p>`
  const levels = inWindow.flatMap((s) =>
    s.clearedFt === null ? [s.altitudeFt] : [s.altitudeFt, s.clearedFt]
  )
  const low = Math.floor(Math.min(...levels) / 1000) * 1000 - 500
  const high = Math.ceil(Math.max(...levels) / 1000) * 1000 + 500
  const w = WIDTH - MARGIN.left - MARGIN.right
  const h = HEIGHT - MARGIN.top - MARGIN.bottom
  const x = (ms: number): number => MARGIN.left + ((ms - fromMs) / (toMs - fromMs)) * w
  const y = (ft: number): number => MARGIN.top + h - ((ft - low) / (high - low)) * h
  const altitude = inWindow.map((s) => `${x(s.atMs).toFixed(1)},${y(s.altitudeFt).toFixed(1)}`).join(' ')
  const clearedPoints = inWindow.filter((s) => s.clearedFt !== null)
  // A stepped line: the cleared level holds until the next one.
  const cleared = clearedPoints
    .map((s, i) => {
      const prev = clearedPoints[i - 1]
      const step =
        prev && prev.clearedFt !== s.clearedFt
          ? `${x(s.atMs).toFixed(1)},${y(prev.clearedFt ?? 0).toFixed(1)} `
          : ''
      return `${step}${x(s.atMs).toFixed(1)},${y(s.clearedFt ?? 0).toFixed(1)}`
    })
    .join(' ')
  const ticks = [low, (low + high) / 2, high]
    .map(
      (ft) =>
        `<line x1="${MARGIN.left}" x2="${WIDTH - MARGIN.right}" y1="${y(ft)}" y2="${y(ft)}" stroke="var(--net)" stroke-width="0.5"/>` +
        `<text x="${MARGIN.left - 6}" y="${y(ft) + 4}" text-anchor="end" font-size="11" fill="currentColor">${Math.round(ft).toLocaleString('en-US')}</text>`
    )
    .join('')
  const timeTicks = [0, 0.5, 1]
    .map((f) => {
      const ms = fromMs + f * (toMs - fromMs)
      return `<text x="${x(ms)}" y="${HEIGHT - 8}" text-anchor="${f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}" font-size="11" fill="currentColor">${clockUtc(capturedAtMs + ms).slice(0, 8)}</text>`
    })
    .join('')
  const marks = events
    .filter((e) => e.atMs >= fromMs && e.atMs <= toMs)
    .flatMap((e, i) => {
      const style = eventStyle(e.text)
      if (!style) return []
      return [
        `<line x1="${x(e.atMs)}" x2="${x(e.atMs)}" y1="${MARGIN.top}" y2="${MARGIN.top + h}" stroke="${style.colour}" stroke-width="1.5" stroke-dasharray="4 3"/>` +
          `<text x="${x(e.atMs) + 3}" y="${MARGIN.top + 11 + (i % 3) * 12}" font-size="11" fill="${style.colour}">${escapeHtml(style.label)}</text>`
      ]
    })
    .join('')
  return (
    `<figure><svg viewBox="0 0 ${WIDTH} ${HEIGHT}" width="100%" role="img" aria-label="${escapeHtml(caption)}">${ticks}${timeTicks}` +
    `<polyline points="${altitude}" fill="none" stroke="${ALTITUDE_COLOUR}" stroke-width="2"/>` +
    `<polyline points="${cleared}" fill="none" stroke="${CLEARED_COLOUR}" stroke-width="2" stroke-dasharray="6 3"/>${marks}</svg>` +
    `<figcaption>${escapeHtml(caption)}</figcaption></figure>`
  )
}

/**
 * Both runs' lines, in a table.
 *
 * @param title The run's name.
 * @param events Its events.
 * @param capturedAtMs For the clock.
 * @returns The table's HTML.
 */
function logTable(title: string, events: StepClimbEvent[], capturedAtMs: number): string {
  if (events.length === 0) return `<h3>${escapeHtml(title)}</h3><p class="note">No step-climb lines.</p>`
  const rows = events
    .map((e) => `<tr><td>${clockUtc(capturedAtMs + e.atMs)}</td><td>${escapeHtml(e.text)}</td></tr>`)
    .join('')
  return `<h3>${escapeHtml(title)}</h3><table style="border-collapse:collapse;font-size:13px;width:100%"><tbody>${rows}</tbody></table>`
}

/**
 * @param events One run's events.
 * @returns "noAnswer, then unavailable (dropped)" or "none".
 */
function outcomeText(events: StepClimbEvent[]): string {
  const ends = requestOutcomes(events)
  if (ends.length === 0) return 'no request ended'
  return ends
    .map((o) => `${o.altitudeFt.toLocaleString('en-US')} ft ${o.outcome}${o.dropped ? ' (dropped)' : ''}`)
    .join(', then ')
}

/**
 * The report for one flight.
 *
 * @param f What the simulation found.
 * @returns The report.
 */
export function stepClimbReport(f: StepClimbFindings): Report {
  // The close-up is on the last step requested: the metric one on flight 456.
  const firstRequest = f.replay.filter((e) => e.text.startsWith('requesting ')).at(-1)
  const window = firstRequest
    ? { from: Math.max(0, firstRequest.atMs - 60_000), to: Math.min(f.endMs, firstRequest.atMs + 300_000) }
    : { from: 0, to: f.endMs }
  const replayEnds = requestOutcomes(f.replay)
  const section: ReportSection = {
    title: `Flight ${f.flightId}: ${f.route}, ${f.aircraft}`,
    meta: `Capture of ${new Date(f.capturedAtMs).toISOString().slice(0, 10)}; every event is the capture's own, replayed through the current step climb.`,
    metrics: [
      { label: 'Requests, today (live)', value: outcomeText(f.live) },
      { label: 'Requests, replayed now', value: outcomeText(f.replay) },
      {
        label: 'Level dropped',
        value: replayEnds.some((o) => o.dropped) ? 'yes' : 'no',
        was: requestOutcomes(f.live).some((o) => o.dropped) ? 'yes' : 'no'
      }
    ],
    figures:
      chart(
        f.samples,
        f.replay.filter((e) => !e.text.startsWith('cleared level')),
        0,
        f.endMs,
        f.capturedAtMs,
        'The whole flight: altitude (blue) and the level BeyondATC showed as cleared (green dashes).'
      ) +
      chart(
        f.samples,
        f.live,
        window.from,
        window.to,
        f.capturedAtMs,
        'Close-up, live: what the step climb did on the day.'
      ) +
      chart(
        f.samples,
        f.replay,
        window.from,
        window.to,
        f.capturedAtMs,
        'Close-up, replayed now: the same minutes through the current code.'
      ) +
      logTable('Live (main.log)', f.live, f.capturedAtMs) +
      logTable('Replayed now', f.replay, f.capturedAtMs)
  }
  return {
    title: `Step climb, flight ${f.flightId}`,
    intro:
      'The step climb asks BeyondATC for each new level in SimBrief\'s plan. This replays the flight\'s own recording of BeyondATC and the sim through the current code. The last planned step was 11,300 m; BeyondATC granted it as the box "Climb To Altitude: 11,300m".',
    lookFor: [
      'In the live close-up the box is answered, but the request ends "noAnswer" and the retry is "unavailable, dropped".',
      'In the replayed close-up the request ends "granted" when the box arrives, with no retry and nothing dropped.',
      'The green dashed cleared level steps up to about 37,073 ft (11,300 m) at the box, and the aircraft follows it.',
      'The level is shown in metres as well as feet wherever the log gives it.'
    ],
    key: [
      { colour: ALTITUDE_COLOUR, label: 'Altitude' },
      { colour: CLEARED_COLOUR, label: 'Cleared level (BeyondATC box), granted' },
      { colour: REQUEST_COLOUR, label: 'Asked for a level' },
      { colour: ANSWER_COLOUR, label: 'Cleared box read' },
      { colour: BAD_COLOUR, label: 'Request failed' }
    ],
    summary: [
      { label: 'Steps requested', value: String(replayEnds.length) },
      {
        label: 'Highest level cleared',
        value: levelText(Math.max(...f.samples.map((s) => s.clearedFt ?? 0)))
      }
    ],
    sections: [section]
  }
}
