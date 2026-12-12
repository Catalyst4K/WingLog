/**
 * `npm run sim -- step-climb`: flight 456's capture (or WINGLOG_SIM_FLIGHT's) replayed through the real step-climb controller,
 * BeyondATC service and tracking, with what the step climb did compared with what it did live. Reads WingLog's captures, database
 * and main.log read-only; writes release/sim/metric-step-climb/index.html (gitignored: it shows a real flight). Not part of `npm test`:
 * it needs the capture.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { it, vi } from 'vitest'
import { boxClearedLevelFt } from '../../src/shared/atc-info-boxes'
import { requestAltitude } from '../../src/main/beyondatc/altitude-request'
import { StepClimbController } from '../../src/main/beyondatc/step-climb'
import { getFlight } from '../../src/main/db/flight-repo'
import { parseFlightFixture } from '../../src/main/sim/flight-fixture'
import type { SimTelemetry } from '../../src/shared/ipc'
import { runScenario } from '../scenarios/harness'
import { listCaptures } from './auto-finish'
import { METRES_PER_FOOT } from '../../src/shared/units'
import { openUserDb, userDataDir } from './local-data'
import { writeReport } from './report'
import {
  liveStepClimbEvents,
  thin,
  type AltitudeSample,
  type StepClimbEvent,
  type StepClimbFindings
} from './step-climb'
import { stepClimbReport } from './step-climb-report'

/** The replay runs far faster than the flight, so the request's own waits never run out: only the capture's events answer it. */
const NO_TIMEOUT = { menuMs: 3_600_000, answerMs: 3_600_000 }
const SAMPLE_EVERY_MS = 30_000

it('replays the step climb through a recorded flight', async () => {
  const flightId = Number(process.env.WINGLOG_SIM_FLIGHT ?? 456)
  const dir = userDataDir()
  const { db: userDb, close } = openUserDb()
  try {
    const live = getFlight(userDb, flightId)
    const path = listCaptures(dir).find((p) => p.includes(`flight-${flightId}-`))
    if (!live || !path) throw new Error(`Flight ${flightId} needs a logbook row and a capture in ${dir}`)
    const capture = parseFlightFixture(readFileSync(path, 'utf8'))
    const capturedAtMs = Date.parse(capture.header.capturedAt)

    const replay: StepClimbEvent[] = []
    const samples: AltitudeSample[] = []
    let endMs = 0
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(capturedAtMs)
    await runScenario(capture, {
      depIcao: live.depIcao,
      arrIcao: live.arrIcao,
      setClock: (ms) => vi.setSystemTime(ms),
      attach: ({ sim, beyondAtc, controller }) => {
        const stepClimb = new StepClimbController({
          getSession: () => beyondAtc,
          getActive: () => controller.getActive(),
          // The scenario's own flight has no OFP: the logbook's copy of this flight's is the plan the pilot flew.
          getOfpJson: () => live.ofpJson,
          request: (session, ft) => requestAltitude(session, ft, NO_TIMEOUT),
          now: Date.now,
          log: (line) =>
            replay.push({ atMs: Date.now() - capturedAtMs, text: line.replace('[step-climb] ', '') })
        })
        stepClimb.setEnabled(true)
        let clearedFt: number | null = null
        sim.on('telemetry', (t: SimTelemetry) => {
          stepClimb.onTelemetry(t)
          clearedFt = boxClearedLevelFt(beyondAtc.getState().infoBoxes) ?? clearedFt
          const atMs = Date.now() - capturedAtMs
          endMs = atMs
          samples.push({ atMs, altitudeFt: t.pressureAltitudeM / METRES_PER_FOOT, clearedFt })
        })
      }
    })
    vi.useRealTimers()

    const mainLog = join(dir, 'logs', 'main.log')
    const oldLog = join(dir, 'logs', 'main.old.log')
    const logText = [oldLog, mainLog]
      .filter(existsSync)
      .map((p) => readFileSync(p, 'utf8'))
      .join('\n')
    const findings: StepClimbFindings = {
      flightId,
      route: `${live.depIcao} to ${live.arrIcao}`,
      aircraft: capture.header.aircraftType,
      capturedAtMs,
      endMs,
      samples: thin(samples, SAMPLE_EVERY_MS),
      replay,
      live: liveStepClimbEvents(logText, capturedAtMs, endMs)
    }
    // The scenario's flight is a new one in a scratch database: show the logbook's number.
    for (const e of replay) e.text = e.text.replace(/^flight \d+:/, `flight ${flightId}:`)
    const page = writeReport('metric-step-climb', stepClimbReport(findings), {
      ...findings,
      samples: undefined
    })
    process.stdout.write(`step-climb report: ${page}\n`)
  } finally {
    close()
  }
})
