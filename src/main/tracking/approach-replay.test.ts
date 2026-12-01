/**
 * The approach phase over real captured flights (winglog-backend's docs/plans/approach-phase.md, step 1): each fixture is fed through the real
 * `stepPhase` with the real vendored runways. The expected times are the replay study's (flight 445 under the 15 nm box rule, plan check point 1).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { FlightPhase, NavdataLeg } from '@shared/ipc'
import { nearestVendoredRunway } from '../airports/nearest-runway'
import { parseFlightFixture } from '../sim/flight-fixture'
import { INITIAL_PHASE_STATE, stepPhase, type PhaseSettings, type PhaseState } from './flight-phase-step'
import type { ApproachFix, GoAround } from './approach-step'
import { approachFixesFromLegs } from './approach-fixes'

/** Where a fixture's path is, whatever the platform. */
function fixturePath(name: string): string {
  return new URL(`./__fixtures__/${name}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
}

/** What a replay saw. */
interface Replay {
  /** Each phase change: the time of day (UTC, hh:mm:ss) and the new phase. */
  changes: string[]
  goArounds: { at: string; goAround: GoAround }[]
}

const hms = (ms: number): string => new Date(ms).toISOString().slice(11, 19)

/**
 * Replays a fixture through the phase machine as the controller would: BeyondATC's "Cleared Approach" box makes an episode when it appears after
 * 90 s or more without it, and the latest episode is passed to every tick after it.
 *
 * @param file The fixture's file name.
 * @param start The state to begin in (a fixture that starts in the air is begun in the phase it was in).
 * @param fixes The fixes of the flight's selected approach, or null for none selected.
 * @param chosen Whether the pilot chose that approach (and WingLog did not only suggest it).
 * @returns The phase changes and the go-arounds logged.
 */
function replay(
  file: string,
  start: PhaseState = INITIAL_PHASE_STATE,
  fixes: readonly ApproachFix[] | null = null,
  chosen = true
): Replay {
  const { header, events } = parseFlightFixture(readFileSync(fixturePath(file), 'utf8'))
  const t0 = Date.parse(header.capturedAt)
  const episodes: number[] = []
  let lastSeen = Number.NEGATIVE_INFINITY
  for (const e of events) {
    if (e.type !== 'beyondatc' || !e.text.includes('Cleared Approach')) continue
    const at = t0 + e.tOffsetMs
    if (at - lastSeen > 90_000) episodes.push(at)
    lastSeen = at
  }
  const settings: PhaseSettings = {
    paused: false,
    autoShutdown: true,
    runwayCheck: () => null,
    nearestAirport: nearestVendoredRunway,
    boxEpisodeAtMs: null,
    approachFixes: () => fixes,
    approachChosen: () => chosen
  }
  let state = start
  const out: Replay = { changes: [], goArounds: [] }
  let phase: FlightPhase = state.phase
  for (const e of events) {
    if (e.type !== 'telemetry') continue
    const now = t0 + e.tOffsetMs
    settings.boxEpisodeAtMs = [...episodes].reverse().find((x) => x <= now) ?? null
    const step = stepPhase(state, e.data, now, settings)
    state = step.state
    if (state.phase !== phase) {
      out.changes.push(`${hms(now)} ${phase} > ${state.phase}`)
      phase = state.phase
    }
    if (step.goAround) out.goArounds.push({ at: hms(now), goAround: step.goAround })
  }
  return out
}

describe('flight 445 (VHHH to ZJSY, Fenix A320): the go-around the old machine missed', () => {
  const result = replay('approach-go-around-zjsy.ndjson', { ...INITIAL_PHASE_STATE, phase: 'descent' })

  it('starts Approach at 12:51:12, 15.0 nm out, when the box and near-and-low both hold', () => {
    expect(result.changes).toContain('12:51:12 descent > approach')
  })

  it('goes around at 12:56:44, logged at the lowest point, 12:56:32, at ZJSY', () => {
    expect(result.changes).toContain('12:56:44 approach > climb')
    expect(result.goArounds).toHaveLength(1)
    const { atMs, kind, icao } = result.goArounds[0].goAround
    expect({ at: hms(atMs), kind, icao }).toEqual({ at: '12:56:32', kind: 'approach', icao: 'ZJSY' })
  })

  it('is in Approach again at 13:06:23 (the second box arrives 19 nm out, at 13:04:57, and counts at 15 nm), then lands at 13:11:48', () => {
    expect(result.changes).toContain('13:06:23 descent > approach')
    expect(result.changes).toContain('13:11:48 approach > landing')
  })

  it('has no other phase change, and so no false approach', () => {
    expect(result.changes).toEqual([
      '12:45:09 descent > cruise',
      '12:47:11 cruise > descent',
      '12:51:12 descent > approach',
      '12:56:44 approach > climb',
      '12:59:00 climb > cruise',
      '13:05:44 cruise > descent',
      '13:06:23 descent > approach',
      '13:11:48 approach > landing',
      '13:12:19 landing > taxi'
    ])
  })
})

describe('the circuits fixture (Cessna circuits with a go-around and touch-and-goes)', () => {
  const result = replay('tier2-circuits-firm-landing-goaround-crash.ndjson')
  const approaches = result.changes.filter((c) => c.endsWith('> approach')).map((c) => c.slice(0, 8))

  it('starts Approach on each circuit: near-and-low three times, the gear once, and from climb after the last touch-and-go', () => {
    expect(approaches).toEqual(['00:14:48', '00:38:31', '01:05:22', '01:27:01', '01:36:39'])
  })

  it('logs its one go-around from the approach (00:20:52, low point 00:20:38), and the three touch-and-goes after a touchdown', () => {
    expect(result.goArounds.map((g) => `${g.at} ${g.goAround.kind}`)).toEqual([
      '00:20:52 approach',
      '00:47:20 afterTouchdown',
      '01:12:03 afterTouchdown',
      '01:34:03 afterTouchdown'
    ])
    expect(hms(result.goArounds[0].goAround.atMs)).toBe('00:20:38')
  })
})

describe('no false go-around on the other committed captures', () => {
  it('the EGLL to EGCC short hop: one approach, no go-around', () => {
    const r = replay('short-hop-egll-egcc.ndjson')
    expect(r.changes.filter((c) => c.endsWith('> approach'))).toHaveLength(1)
    expect(r.goArounds).toEqual([])
  })

  it('the VFR short hop: its approach starts from near-and-low, no go-around', () => {
    const r = replay('tier2-vfr-no-ofp-short-hop.ndjson')
    expect(r.changes.filter((c) => c.endsWith('> approach'))).toHaveLength(1)
    expect(r.goArounds).toEqual([])
  })
})

describe('flight 258 (EGLL, ILS 09L via LAM, A380): Approach starts at the first fix of the approach', () => {
  /** The approach's legs as cached in the pilot's database, as fixes: LAM, LAM30, LA34A, GWC40, CF09L, FF09L, RW09L. */
  const legs = JSON.parse(readFileSync(fixturePath('egll-ils-09l-lam-legs.json'), 'utf8')) as NavdataLeg[]
  const fixes = approachFixesFromLegs(legs)
  const inDescent = { ...INITIAL_PHASE_STATE, phase: 'descent' as const }

  it('starts on passing LAM, 1 nm out at 13:20:08 (7,386 ft; the box arrived at 13:18:02 and is not a signal), and lands at 13:34:17', () => {
    const result = replay('approach-iaf-egll.ndjson', inDescent, fixes)
    expect(result.changes).toEqual([
      '13:20:08 descent > approach',
      '13:34:17 approach > landing',
      '13:35:05 landing > taxi'
    ])
    expect(result.goArounds).toEqual([])
  })

  it('with no approach selected it starts as before, on the box once the aircraft is below 8,000 ft: 13:19:29, 39 s earlier', () => {
    expect(replay('approach-iaf-egll.ndjson', inDescent).changes).toEqual([
      '13:19:29 descent > approach',
      '13:34:17 approach > landing',
      '13:35:05 landing > taxi'
    ])
  })

  it('with the approach only suggested by WingLog, the box still counts and starts it at 13:19:29, 39 s before LAM (D4)', () => {
    expect(replay('approach-iaf-egll.ndjson', inDescent, fixes, false).changes[0]).toBe(
      '13:19:29 descent > approach'
    )
  })

  it('with legs unknown (an empty list) it is the same as with none selected', () => {
    expect(replay('approach-iaf-egll.ndjson', inDescent, approachFixesFromLegs([])).changes[0]).toBe(
      '13:19:29 descent > approach'
    )
  })
})
