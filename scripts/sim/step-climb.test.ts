import { describe, expect, it } from 'vitest'
import {
  liveStepClimbEvents,
  requestOutcomes,
  thin,
  type AltitudeSample,
  type StepClimbEvent
} from './step-climb'

const LOG = [
  '[2026-12-11 08:31:20.303] [info]  [step-climb] requesting 37073 ft (next step KAMUD)',
  '[2026-12-11 08:31:25.000] [info]  [beyondatc] something else',
  '[2026-12-11 08:33:20.500] [info]  [step-climb] request 37100 ft: unavailable, dropped',
  '[2026-12-11 09:59:59.000] [info]  [step-climb] after the capture'
].join('\r\n')

describe('liveStepClimbEvents', () => {
  const capturedAtMs = new Date(2026, 11, 11, 8, 30, 0, 0).getTime()

  it('keeps the step-climb lines inside the capture, in ms into it, reading the log in local time', () => {
    expect(liveStepClimbEvents(LOG, capturedAtMs, 600_000)).toEqual([
      { atMs: 80_303, text: 'requesting 37073 ft (next step KAMUD)' },
      { atMs: 200_500, text: 'request 37100 ft: unavailable, dropped' }
    ])
  })

  it('drops lines before the capture started', () => {
    expect(liveStepClimbEvents(LOG, new Date(2026, 11, 11, 8, 32, 0, 0).getTime(), 600_000)).toHaveLength(1)
  })
})

describe('requestOutcomes', () => {
  const events: StepClimbEvent[] = [
    { atMs: 1, text: 'requesting 33000 ft' },
    { atMs: 2, text: 'request 33000 ft: granted' },
    { atMs: 3, text: 'request 37100 ft: noAnswer' },
    { atMs: 4, text: 'request 37100 ft: unavailable, dropped' }
  ]

  it('reads each request end, with whether the level was dropped', () => {
    expect(requestOutcomes(events)).toEqual([
      { atMs: 2, altitudeFt: 33000, outcome: 'granted', dropped: false },
      { atMs: 3, altitudeFt: 37100, outcome: 'noAnswer', dropped: false },
      { atMs: 4, altitudeFt: 37100, outcome: 'unavailable', dropped: true }
    ])
  })
})

describe('thin', () => {
  const sample = (atMs: number): AltitudeSample => ({ atMs, altitudeFt: 1000, clearedFt: null })

  it('keeps one sample per gap, and always the first and the last', () => {
    const samples = [0, 400, 900, 1000, 1500, 1600].map(sample)
    expect(thin(samples, 1000).map((s) => s.atMs)).toEqual([0, 1000, 1600])
  })

  it('handles no samples', () => {
    expect(thin([], 1000)).toEqual([])
  })
})
