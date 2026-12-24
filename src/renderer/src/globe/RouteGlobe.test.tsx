import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouteGlobe, type GlobeLayout } from './RouteGlobe'
import type { LonLat } from './globe-geometry'
import * as globeLand from './globe-land'
import { globeRelief } from './globe-relief'
import { BackgroundMinute } from '../sky/background-minute'

const EGLL: LonLat = [-0.4619, 51.4706]
const VHHH: LonLat = [113.915, 22.3089]
const LAYOUT = (): GlobeLayout => ({ cx: 300, cy: 300, r: 250 })

/** A 2D context that counts frames (each starts with a clear) and keeps the labels drawn; every other call does nothing. */
function countingContext(): { ctx: CanvasRenderingContext2D; frames: () => number; labels: string[] } {
  let frames = 0
  const labels: string[] = []
  const gradient = { addColorStop: () => {} }
  const ctx = new Proxy(
    {},
    {
      get: (target: Record<string, unknown>, key: string) => {
        if (key in target) return target[key]
        if (key === 'clearRect') return () => frames++
        if (key === 'fillText') return (text: string) => labels.push(text)
        if (key === 'createRadialGradient' || key === 'createLinearGradient') return () => gradient
        return () => {}
      },
      set: (target: Record<string, unknown>, key: string, value: unknown) => {
        target[key] = value
        return true
      }
    }
  )
  return { ctx: ctx as unknown as CanvasRenderingContext2D, frames: () => frames, labels }
}

let context: ReturnType<typeof countingContext>

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  context = countingContext()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => context.ctx as unknown as ReturnType<HTMLCanvasElement['getContext']>
  )
  // Frames are drawn at once, so a test can count them.
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => {
    draw(0)
    return 1
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderGlobe(props: Partial<React.ComponentProps<typeof RouteGlobe>> = {}) {
  const onDragStart = vi.fn()
  const onDragEnd = vi.fn()
  render(
    <RouteGlobe
      routes={[{ a: EGLL, b: VHHH, flights: 3 }]}
      planned={null}
      airports={[
        { position: EGLL, label: 'EGLL', isCurrent: false },
        { position: VHHH, label: 'VHHH', isCurrent: true }
      ]}
      openingCentre={[62, 26]}
      layout={LAYOUT}
      label="2 routes on the globe"
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      {...props}
    />
  )
  return { canvas: screen.getByRole('img', { name: '2 routes on the globe' }), onDragStart, onDragEnd }
}

describe('RouteGlobe', () => {
  it('draws the globe on a canvas named for assistive technology, with its airports’ labels', () => {
    renderGlobe()
    expect(context.frames()).toBeGreaterThan(0)
    expect(context.labels).toEqual(expect.arrayContaining(['EGLL', 'VHHH']))
  })

  it('turns with a drag: the drag callbacks fire once it has moved, and when it is let go', () => {
    const { canvas, onDragStart, onDragEnd } = renderGlobe()
    const before = context.frames()
    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 101, clientY: 100 })
    expect(onDragStart).not.toHaveBeenCalled()
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 140, clientY: 110 })
    expect(onDragStart).toHaveBeenCalledTimes(1)
    expect(context.frames()).toBeGreaterThan(before)
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(onDragEnd).toHaveBeenCalledTimes(1)
  })

  it('says when the pilot moves the view by hand: a drag that turns it, or the double-click back to the opening view; a press does not', () => {
    const onMovedByHand = vi.fn()
    const { canvas } = renderGlobe({ onMovedByHand })
    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(onMovedByHand).not.toHaveBeenCalled()
    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 140, clientY: 110 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(onMovedByHand).toHaveBeenCalled()
    onMovedByHand.mockClear()
    fireEvent.doubleClick(canvas)
    expect(onMovedByHand).toHaveBeenCalledTimes(1)
  })

  it('treats a press without moving as a click: no drag, so a page’s glass doesn’t fade', () => {
    const { canvas, onDragStart, onDragEnd } = renderGlobe()
    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(onDragStart).not.toHaveBeenCalled()
    expect(onDragEnd).not.toHaveBeenCalled()
  })

  it('ignores a right-button press and another pointer’s moves', () => {
    const { canvas, onDragStart } = renderGlobe()
    fireEvent.pointerDown(canvas, { pointerId: 1, button: 2, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 200, clientY: 100 })
    fireEvent.pointerDown(canvas, { pointerId: 2, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(canvas, { pointerId: 3, clientX: 200, clientY: 100 })
    fireEvent.pointerCancel(canvas, { pointerId: 3 })
    expect(onDragStart).not.toHaveBeenCalled()
  })

  it('zooms on a scroll and goes back to the opening view on a double-click, drawing each', () => {
    const { canvas } = renderGlobe()
    const before = context.frames()
    const wheel = new WheelEvent('wheel', { deltaY: -120, cancelable: true })
    act(() => {
      canvas.dispatchEvent(wheel)
    })
    expect(wheel.defaultPrevented).toBe(true)
    fireEvent.doubleClick(canvas)
    expect(context.frames()).toBe(before + 2)
  })

  it('goes back to the pilot’s zoom after a long route needed a smaller one', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {}
    }))
    const globe = (b: LonLat): React.JSX.Element => (
      <RouteGlobe
        routes={[]}
        planned={null}
        airports={[]}
        openingCentre={EGLL}
        layout={() => ({ cx: 300, cy: 300, r: 430 })}
        label="globe"
        fitSelection
        highlight={{ a: EGLL, b }}
        turnTo={{ centre: b }}
      />
    )
    const EGCC: LonLat = [-2.27, 53.35]
    const { rerender } = render(globe(EGCC))
    const canvas = screen.getByRole('img', { name: 'globe' })
    expect(canvas.dataset.zoom).toBe('1.00')
    rerender(globe(VHHH))
    expect(Number(canvas.dataset.zoom)).toBeLessThan(1)
    rerender(globe(EGCC))
    expect(canvas.dataset.zoom).toBe('1.00')
  })

  it('names every airport again once the pilot moves a globe showing only the destination', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {}
    }))
    const SYDNEY: LonLat = [151.18, -33.95]
    const { canvas } = renderGlobe({
      fitSelection: true,
      layout: () => ({ cx: 300, cy: 300, r: 900 }),
      highlight: { a: EGLL, b: SYDNEY },
      turnTo: { centre: SYDNEY }
    })
    expect(canvas.dataset.destinationOnly).toBe('true')
    act(() => {
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, cancelable: true }))
    })
    expect(canvas.dataset.destinationOnly).toBe('false')
  })

  it('leaves a plain scroll to the page where zoom needs Ctrl, and zooms with Ctrl', () => {
    const { canvas } = renderGlobe({ zoomNeedsCtrl: true })
    const before = context.frames()
    const plain = new WheelEvent('wheel', { deltaY: -120, cancelable: true })
    act(() => {
      canvas.dispatchEvent(plain)
    })
    expect(plain.defaultPrevented).toBe(false)
    expect(context.frames()).toBe(before)
    const pinch = new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, cancelable: true })
    act(() => {
      canvas.dispatchEvent(pinch)
    })
    expect(pinch.defaultPrevented).toBe(true)
    expect(context.frames()).toBe(before + 1)
  })

  it('turns to a new opening view only until the user has moved the globe', () => {
    const props = {
      routes: [],
      planned: null,
      airports: [],
      layout: LAYOUT,
      label: 'globe'
    }
    const { rerender } = render(<RouteGlobe {...props} openingCentre={[0, 30]} />)
    const canvas = screen.getByRole('img', { name: 'globe' })
    let before = context.frames()
    rerender(<RouteGlobe {...props} openingCentre={[60, 30]} />)
    expect(context.frames()).toBe(before + 1)

    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 160, clientY: 100 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    before = context.frames()
    rerender(<RouteGlobe {...props} openingCentre={[100, 20]} />)
    expect(context.frames()).toBe(before)
  })

  it('draws a planned flight and the new routes when they change', () => {
    const { rerender } = render(
      <RouteGlobe
        routes={[]}
        planned={null}
        airports={[]}
        openingCentre={[0, 30]}
        layout={LAYOUT}
        label="globe"
      />
    )
    const before = context.frames()
    rerender(
      <RouteGlobe
        routes={[{ a: EGLL, b: VHHH, flights: 1 }]}
        planned={{ a: EGLL, b: VHHH }}
        airports={[]}
        openingCentre={[0, 30]}
        layout={LAYOUT}
        label="globe"
      />
    )
    expect(context.frames()).toBeGreaterThan(before)
  })

  it('draws again in the new colours as the hour moves on, and keeps the pilot’s view', () => {
    const globe = (minute: number): React.JSX.Element => (
      <BackgroundMinute.Provider value={minute}>
        <RouteGlobe
          routes={[]}
          planned={null}
          airports={[]}
          openingCentre={[0, 30]}
          layout={LAYOUT}
          label="globe"
        />
      </BackgroundMinute.Provider>
    )
    const { rerender } = render(globe(780))
    const canvas = screen.getByRole('img', { name: 'globe' })
    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 160, clientY: 100 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    const view = canvas.dataset.view
    const before = context.frames()
    rerender(globe(1140))
    expect(context.frames()).toBe(before + 1)
    expect(canvas.dataset.view).toBe(view)
  })

  it('draws again when the terrain is ready, and says whether it drew it', () => {
    let ready = (): void => {}
    vi.spyOn(globeRelief(), 'onChange').mockImplementation((listener) => {
      ready = listener
      return () => {}
    })
    const draw = vi.spyOn(globeRelief(), 'draw').mockReturnValue(false)
    const { canvas } = renderGlobe()
    expect(canvas.dataset.relief).toBe('false')
    draw.mockReturnValue(true)
    const before = context.frames()
    act(() => ready())
    expect(context.frames()).toBe(before + 1)
    expect(canvas.dataset.relief).toBe('true')
  })

  /** The line points of each frame drawn from here on: with no routes, all but none are the coast's. */
  function countPointsPerFrame(): number[] {
    const points: number[] = []
    const { clearRect } = context.ctx
    context.ctx.clearRect = (...args) => {
      points.push(0)
      clearRect(...args)
    }
    context.ctx.lineTo = () => points[points.length - 1]++
    return points
  }

  const ZOOMED_IN = { layout: () => ({ cx: 300, cy: 300, r: 750 }), routes: [] }

  it('draws the plain coastlines until the finer ones a large globe needs have loaded', async () => {
    const points = countPointsPerFrame()
    renderGlobe(ZOOMED_IN)
    const plain = points[0]
    expect(plain).toBeGreaterThan(500)
    await waitFor(() => expect(points.at(-1)).toBeGreaterThan(plain * 3))
  })

  it('keeps the plain coastlines, and logs it once, when the finer ones do not load', async () => {
    vi.spyOn(globeLand, 'loadFineLand').mockRejectedValue(new Error('missing'))
    const logged = vi.fn(() => Promise.resolve())
    vi.stubGlobal('winglog', { appLogRendererError: logged })
    const points = countPointsPerFrame()
    const { canvas } = renderGlobe(ZOOMED_IN)
    await waitFor(() => expect(logged).toHaveBeenCalledTimes(1))
    fireEvent.doubleClick(canvas)
    expect(points.at(-1)).toBe(points[0])
    expect(logged).toHaveBeenCalledTimes(1)
  })

  it('draws nothing where the canvas has no 2D context', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const before = context.frames()
    renderGlobe()
    expect(context.frames()).toBe(before)
  })
})
