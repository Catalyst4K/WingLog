import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BeyondAtcState } from '@shared/ipc'
import { EMPTY_BEYONDATC_STATE } from '@shared/beyondatc-state'
import { boxConfirmsLevel, levelLabelToFeet, pickLevelLabel, requestAltitude } from './altitude-request'

// Real Actions lists, captured live (Fenix A320, cleared FL380 — winglog-backend's
// docs/beyondatc-notes.md, "requesting a new cruise altitude"). The cleared-level box is the
// `Climb` box seen on the VHHH-ZJSY flight.
const CRUISE_ACTIONS = [
  'Call Ready for Descent',
  'Request Approach Change',
  'Request Runway Change',
  'Request Altitude Change',
  'Request Direct to Fix',
  'Submit Turbulence Pirep',
  'Submit Icing Pirep',
  'Radio Check'
]
const LEVEL_ACTIONS = ['Cancel Altitude Change', 'FL320', 'FL340', 'FL360', 'FL380', 'Say Again']
// The list BeyondATC left repeating for seven hours over China (flight 262, 2026-11-06): 36,000 ft is 10,973 m, so 11000m (36,089 ft)
// is within tolerance of it, and 10400m is the 34,121 ft step.
const METRIC_LEVEL_ACTIONS = [
  'Cancel Altitude Change',
  '9800m',
  '10400m',
  '11000m',
  '11600m',
  '12200m',
  '13100m',
  'Say Again'
]

/** Stands in for BeyondAtcService: replays BeyondATC's responses to each set_action. */
class FakeBeyondAtc extends EventEmitter {
  state: BeyondAtcState = { ...EMPTY_BEYONDATC_STATE, actions: CRUISE_ACTIONS }
  sent: string[] = []
  respond = true
  /** The title of the cleared-level box after the request. */
  boxTitle = 'Climb'
  /** The level list BeyondATC offers after "Request Altitude Change". */
  levels = LEVEL_ACTIONS
  /** The cleared level BeyondATC's box shows after the request. */
  answer = (label: string): string => label

  getState(): BeyondAtcState {
    return this.state
  }
  setAction(label: string): void {
    this.sent.push(label)
    if (!this.respond) return
    setTimeout(() => {
      if (label === 'Request Altitude Change') {
        this.setState({ actions: this.levels })
      } else if (label === 'Cancel Altitude Change') {
        this.setState({ actions: CRUISE_ACTIONS })
      } else {
        this.setState({
          actions: CRUISE_ACTIONS,
          infoBoxes: [{ title: this.boxTitle, info: this.answer(label) }],
          infoBoxesAt: Date.now()
        })
      }
    }, 1000)
  }
  private setState(change: Partial<BeyondAtcState>): void {
    this.state = { ...this.state, ...change }
    this.emit('state', this.state)
  }
}

describe('levelLabelToFeet / pickLevelLabel / boxConfirmsLevel', () => {
  it('reads FL labels, and metric ones in either notation', () => {
    expect(levelLabelToFeet('FL380')).toBe(38000)
    expect(levelLabelToFeet('11300m')).toBeCloseTo(37073, 0)
    expect(levelLabelToFeet('11,300 m')).toBeCloseTo(37073, 0)
    expect(levelLabelToFeet('11 300m')).toBeCloseTo(37073, 0)
    expect(levelLabelToFeet('9500m')).toBeCloseTo(31168, 0)
    expect(levelLabelToFeet('Say Again')).toBeNull()
  })

  it('picks the offered level matching the target, or nothing', () => {
    expect(pickLevelLabel(LEVEL_ACTIONS, 36000)).toBe('FL360')
    expect(pickLevelLabel(LEVEL_ACTIONS, 40000)).toBeNull()
    // A SimBrief metric step (11,300 m) against BeyondATC's metric label over China —
    // "11,300m".
    expect(pickLevelLabel(['Cancel Altitude Change', '10,700m', '11,300m', '11,900m'], 11300 / 0.3048)).toBe(
      '11,300m'
    )
    expect(pickLevelLabel(['Cancel Altitude Change', '10700m', '11300m'], 11300 / 0.3048)).toBe('11300m')
  })

  it('confirms from a cleared-level box that changed after the request', () => {
    const boxes = (info: string, at: number): BeyondAtcState => ({
      ...EMPTY_BEYONDATC_STATE,
      infoBoxes: [{ title: 'Climb', info }],
      infoBoxesAt: at
    })
    expect(boxConfirmsLevel(boxes('FL360', 2000), 'FL360', 1000)).toBe(true)
    expect(boxConfirmsLevel(boxes('FL340', 2000), 'FL360', 1000)).toBe(false)
    // Already showing before the request: not an answer to it.
    expect(boxConfirmsLevel(boxes('FL360', 500), 'FL360', 1000)).toBe(false)
    // A metric box against a metric label (China).
    expect(boxConfirmsLevel(boxes('11,300m', 2000), '11,300m', 1000)).toBe(true)
    expect(
      boxConfirmsLevel(
        {
          ...EMPTY_BEYONDATC_STATE,
          infoBoxes: [{ title: 'Center Frequency', info: '133.2' }],
          infoBoxesAt: 2000
        },
        'FL360',
        1000
      )
    ).toBe(false)
  })
})

describe('requestAltitude', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('runs the real two-step flow and reports granted (live capture, 2026-10-01)', async () => {
    const atc = new FakeBeyondAtc()
    const result = requestAltitude(atc, 36000)
    await vi.advanceTimersByTimeAsync(3000)

    expect(await result).toEqual({ outcome: 'granted', label: 'FL360' })
    expect(atc.sent).toEqual(['Request Altitude Change', 'FL360'])
  })

  it('cancels when the wanted level is not offered (FL400 above the A320 list)', async () => {
    const atc = new FakeBeyondAtc()
    const result = requestAltitude(atc, 40000)
    await vi.advanceTimersByTimeAsync(3000)

    expect(await result).toEqual({ outcome: 'notOffered', label: null })
    expect(atc.sent).toEqual(['Request Altitude Change', 'Cancel Altitude Change'])
  })

  it('is unavailable when BeyondATC is not offering the request', async () => {
    const atc = new FakeBeyondAtc()
    atc.state = { ...atc.state, actions: ['Radio Check'] }
    expect(await requestAltitude(atc, 36000)).toEqual({ outcome: 'unavailable', label: null })
    expect(atc.sent).toEqual([])
  })

  it('gives up if the level list never appears', async () => {
    const atc = new FakeBeyondAtc()
    atc.respond = false
    const result = requestAltitude(atc, 36000)
    await vi.advanceTimersByTimeAsync(65_000)
    expect(await result).toMatchObject({ outcome: 'noMenu', label: null })
  })

  it('waits out a busy frequency: the list 26 s on is still used (flight 262, 2026-11-06)', async () => {
    const atc = new FakeBeyondAtc()
    atc.respond = false
    const result = requestAltitude(atc, 36000)
    await vi.advanceTimersByTimeAsync(26_000)
    atc.respond = true
    atc.state = { ...atc.state, actions: LEVEL_ACTIONS }
    atc.emit('state', atc.state)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await result).toEqual({ outcome: 'granted', label: 'FL360' })
  })

  it('closes a level list that turns up after it gave up, so BeyondATC stops asking', async () => {
    const atc = new FakeBeyondAtc()
    atc.respond = false
    const result = requestAltitude(atc, 36000)
    await vi.advanceTimersByTimeAsync(65_000)
    expect(await result).toMatchObject({ outcome: 'noMenu', label: null })
    atc.sent.length = 0
    // The list arrives two minutes late.
    await vi.advanceTimersByTimeAsync(60_000)
    atc.state = { ...atc.state, actions: METRIC_LEVEL_ACTIONS }
    atc.emit('state', atc.state)
    expect(atc.sent).toEqual(['Cancel Altitude Change'])
    // Only the once, even if BeyondATC lists it again.
    atc.emit('state', atc.state)
    expect(atc.sent).toEqual(['Cancel Altitude Change'])
  })

  it('stops watching for a late list after three minutes', async () => {
    const atc = new FakeBeyondAtc()
    atc.respond = false
    const result = requestAltitude(atc, 36000)
    await vi.advanceTimersByTimeAsync(65_000)
    await result
    atc.sent.length = 0
    await vi.advanceTimersByTimeAsync(200_000)
    atc.state = { ...atc.state, actions: METRIC_LEVEL_ACTIONS }
    atc.emit('state', atc.state)
    expect(atc.sent).toEqual([])
  })

  it('uses a level list that is already open instead of reporting unavailable (flight 262, metric China list)', async () => {
    const atc = new FakeBeyondAtc()
    atc.state = { ...atc.state, actions: METRIC_LEVEL_ACTIONS }
    const result = requestAltitude(atc, 10400 / 0.3048)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await result).toEqual({ outcome: 'granted', label: '10400m' })
    expect(atc.sent).toEqual(['10400m'])
  })

  it('a newer request is not cancelled by the earlier one’s late-list watch', async () => {
    const atc = new FakeBeyondAtc()
    atc.respond = false
    const first = requestAltitude(atc, 36000)
    await vi.advanceTimersByTimeAsync(65_000)
    ;(await first).stopWatching?.()
    atc.respond = true
    atc.sent.length = 0
    const second = requestAltitude(atc, 36000)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await second).toEqual({ outcome: 'granted', label: 'FL360' })
    expect(atc.sent).toEqual(['Request Altitude Change', 'FL360'])
  })

  it('takes the Climb To Altitude "11,300m" box as the answer to a metric request (flight 456)', async () => {
    const atc = new FakeBeyondAtc()
    atc.state = { ...atc.state, actions: [...CRUISE_ACTIONS] }
    atc.answer = () => '11,300m'
    atc.boxTitle = 'Climb To Altitude'
    // BeyondATC's level list over China (flight 456's capture): metric labels without a comma, the box with one.
    atc.levels = ['Cancel', '10100m', '11300m', '11900m', '12500m']
    const result = requestAltitude(atc, 11300 / 0.3048)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await result).toEqual({ outcome: 'granted', label: '11300m' })
    expect(atc.sent).toEqual(['Request Altitude Change', '11300m'])
  })

  it('ends as granted, without asking, when the retry finds the level already cleared (flight 456, 08:33)', async () => {
    const atc = new FakeBeyondAtc()
    // The menu of 08:33:20: no altitude request offered; the cleared-level box shows the level wanted.
    atc.state = {
      ...atc.state,
      actions: ['Call Ready for Descent', 'Change Cruise Level..', 'Request Direct to Fix..', 'Radio Check'],
      infoBoxes: [{ title: 'Climb To Altitude', info: '11,300m' }],
      infoBoxesAt: 1
    }
    expect(await requestAltitude(atc, 37073)).toEqual({
      outcome: 'granted',
      label: null,
      alreadyCleared: true
    })
    expect(atc.sent).toEqual([])
  })

  it('stays unavailable when the level is not the cleared one', async () => {
    const atc = new FakeBeyondAtc()
    atc.state = {
      ...atc.state,
      actions: ['Radio Check'],
      infoBoxes: [{ title: 'Maintain', info: '10,700m' }],
      infoBoxesAt: 1
    }
    expect(await requestAltitude(atc, 37073)).toEqual({ outcome: 'unavailable', label: null })
  })

  it('reports no answer when the box shows a different level', async () => {
    const atc = new FakeBeyondAtc()
    atc.answer = () => 'FL340'
    const result = requestAltitude(atc, 36000)
    await vi.advanceTimersByTimeAsync(40_000)
    expect(await result).toEqual({ outcome: 'noAnswer', label: 'FL360' })
  })
})
