import { act, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ListGlobe } from './ListGlobe'
import type { GlobeLayout } from './RouteGlobe'
import type { LonLat } from './globe-geometry'
import { useListFocus } from './use-list-focus'

const EGLL: LonLat = [-0.4619, 51.4706]
const KJFK: LonLat = [-73.7781, 40.6398]
const VHHH: LonLat = [113.915, 22.3089]
// Turn targets that keep London on the visible side, so its label shows where the globe is.
const EAST: LonLat = [25, 45]
const WEST: LonLat = [-45, 35]
const LAYOUT = (): GlobeLayout => ({ cx: 300, cy: 300, r: 250 })

/** A 2D context that records where each label is drawn, so a test can see the globe has turned. */
function recordingContext(): { ctx: CanvasRenderingContext2D; labelX: (text: string) => number | undefined } {
  const at = new Map<string, number>()
  const gradient = { addColorStop: () => {} }
  const ctx = new Proxy(
    {},
    {
      get: (target: Record<string, unknown>, key: string) => {
        if (key in target) return target[key]
        if (key === 'clearRect') return () => at.clear()
        if (key === 'fillText') return (text: string, x: number) => at.set(text, x)
        if (key === 'createRadialGradient' || key === 'createLinearGradient') return () => gradient
        return () => {}
      },
      set: (target: Record<string, unknown>, key: string, value: unknown) => {
        target[key] = value
        return true
      }
    }
  )
  return { ctx: ctx as unknown as CanvasRenderingContext2D, labelX: (text) => at.get(text) }
}

let frames: FrameRequestCallback[]
let now: number
let context: ReturnType<typeof recordingContext>
let reduced: boolean
let animate: ReturnType<typeof vi.fn>

/** Runs the animation frames that are waiting, each at the time given. */
function runFrames(atMs: number): void {
  now = atMs
  // The frame that moves the view asks for a draw, which the browser runs in the next frame: run it too, at the same time.
  for (let pass = 0; pass < 2; pass++) {
    const waiting = frames
    frames = []
    act(() => waiting.forEach((frame) => frame(atMs)))
  }
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  frames = []
  now = 0
  reduced = false
  animate = vi.fn()
  context = recordingContext()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => context.ctx as unknown as ReturnType<HTMLCanvasElement['getContext']>
  )
  HTMLCanvasElement.prototype.animate = animate as unknown as typeof HTMLCanvasElement.prototype.animate
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: reduced, addEventListener: () => {}, removeEventListener: () => {} }))
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (HTMLCanvasElement.prototype as { animate?: unknown }).animate
})

function globe(turnTo: { centre: LonLat } | null) {
  return (
    <ListGlobe
      routes={[{ a: EGLL, b: KJFK, flights: 2 }]}
      planned={null}
      airports={[{ position: EGLL, label: 'EGLL', isCurrent: false }]}
      openingCentre={[-30, 40]}
      layout={LAYOUT}
      label="1 route on the globe"
      turnTo={turnTo}
    />
  )
}

describe('ListGlobe', () => {
  it('turns to a place over 450 ms, easing out, and then holds still', () => {
    const { rerender } = render(globe(null))
    runFrames(0)
    const before = context.labelX('EGLL')
    rerender(globe({ centre: EAST }))
    runFrames(0)
    expect(context.labelX('EGLL')).toBe(before)
    runFrames(225)
    const midway = context.labelX('EGLL')
    expect(midway).not.toBe(before)
    runFrames(450)
    const end = context.labelX('EGLL')
    expect(end).not.toBe(midway)
    // Nothing is waiting once it is over: the globe isn't redrawn on its own.
    expect(frames).toHaveLength(0)
  })

  it('bends a second turn from where the globe is, not from where the first began', () => {
    const { rerender } = render(globe(null))
    runFrames(0)
    rerender(globe({ centre: EAST }))
    runFrames(0)
    runFrames(200)
    const midway = context.labelX('EGLL')
    rerender(globe({ centre: WEST }))
    runFrames(200)
    expect(context.labelX('EGLL')).toBe(midway)
  })

  it('does not turn with reduced motion: it shows the new view at once and crossfades over 120 ms', () => {
    reduced = true
    const { rerender } = render(globe(null))
    runFrames(0)
    const before = context.labelX('EGLL')
    rerender(globe({ centre: EAST }))
    runFrames(0)
    expect(context.labelX('EGLL')).not.toBe(before)
    expect(animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], 120)
    expect(frames).toHaveLength(0)
  })

  it('lets go of a turn when the person zooms or drags, so it does not fight them', () => {
    const { rerender, getByRole } = render(globe(null))
    runFrames(0)
    rerender(globe({ centre: EAST }))
    runFrames(0)
    runFrames(100)
    const wheel = new WheelEvent('wheel', { deltaY: -120, cancelable: true })
    act(() => {
      getByRole('img', { name: '1 route on the globe' }).dispatchEvent(wheel)
    })
    // The frame already asked for still runs, but it asks for no more turning.
    runFrames(150)
    runFrames(200)
    const held = context.labelX('EGLL')
    runFrames(400)
    expect(context.labelX('EGLL')).toBe(held)
  })

  it('turns nothing when it is given nothing to turn to', () => {
    render(globe(null))
    runFrames(0)
    expect(animate).not.toHaveBeenCalled()
    expect(frames).toHaveLength(0)
  })
})

describe('useListFocus', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('gives the globe a place only once a row has been rested on for 150 ms', () => {
    const { result } = renderHook(() => useListFocus())
    act(() => result.current.rowHandlers('a', EGLL).onPointerEnter())
    act(() => vi.advanceTimersByTime(149))
    expect(result.current.turnTo).toBeNull()
    act(() => vi.advanceTimersByTime(1))
    expect(result.current.turnTo).toEqual({ key: 'a', centre: EGLL })
    expect(result.current.pinnedKey).toBe('a')
  })

  it('gives a new turn to the pinned row after the globe was moved by hand (L1)', () => {
    const { result } = renderHook(() => useListFocus())
    act(() => result.current.rowHandlers('a', EGLL).onPointerEnter())
    act(() => vi.advanceTimersByTime(150))
    const first = result.current.turnTo
    act(() => result.current.rowHandlers('a', EGLL).onPointerLeave())
    act(() => result.current.onGlobeMoved())
    act(() => result.current.rowHandlers('a', EGLL).onPointerEnter())
    act(() => vi.advanceTimersByTime(150))
    expect(result.current.turnTo).toEqual({ key: 'a', centre: EGLL })
    expect(result.current.turnTo).not.toBe(first) // a new object: the globe turns again
  })

  it('turns nothing when rows are swept past without resting', () => {
    const { result } = renderHook(() => useListFocus())
    const rows: [string, LonLat][] = [
      ['a', EGLL],
      ['b', KJFK],
      ['c', VHHH],
      ['d', EGLL],
      ['e', KJFK]
    ]
    for (const [key, centre] of rows) {
      act(() => result.current.rowHandlers(key, centre).onPointerEnter())
      act(() => vi.advanceTimersByTime(20))
    }
    act(() => result.current.rowHandlers('e', KJFK).onPointerLeave())
    act(() => vi.advanceTimersByTime(1_000))
    expect(result.current.turnTo).toBeNull()
  })

  it('keeps the globe on the last row rested on when the pointer leaves the list', () => {
    const { result } = renderHook(() => useListFocus())
    act(() => result.current.rowHandlers('a', EGLL).onPointerEnter())
    act(() => vi.advanceTimersByTime(150))
    act(() => result.current.rowHandlers('a', EGLL).onPointerLeave())
    act(() => vi.advanceTimersByTime(1_000))
    expect(result.current.turnTo?.key).toBe('a')
    expect(result.current.pinnedKey).toBe('a')
  })

  it('follows keyboard focus the same way', () => {
    const { result } = renderHook(() => useListFocus())
    act(() => result.current.rowHandlers('b', KJFK).onFocus())
    act(() => vi.advanceTimersByTime(150))
    expect(result.current.turnTo).toEqual({ key: 'b', centre: KJFK })
    act(() => result.current.rowHandlers('b', KJFK).onBlur())
    expect(result.current.pinnedKey).toBe('b')
  })

  it('cancels a rest in progress when it unmounts', () => {
    const { result, unmount } = renderHook(() => useListFocus())
    act(() => result.current.rowHandlers('a', EGLL).onPointerEnter())
    unmount()
    expect(() => vi.advanceTimersByTime(500)).not.toThrow()
  })
})

describe('ListGlobe markup', () => {
  it('names the globe for assistive technology', () => {
    const { getByRole } = render(globe(null))
    expect(getByRole('img', { name: '1 route on the globe' })).toBeInTheDocument()
  })
})
