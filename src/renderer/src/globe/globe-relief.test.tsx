import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GlobeRelief, reliefWindow } from './globe-relief'

const FRAME = { cx: 300, cy: 300, r: 250, rotation: [0, 0] as [number, number] }
const SIZE = { width: 600, height: 600 }
const STRENGTH = { reliefShadow: 1, reliefHighlight: 1 }

describe('reliefWindow', () => {
  it('is the globe’s own square when all of it shows, in device pixels', () => {
    expect(reliefWindow(FRAME, SIZE, 2)).toEqual({
      left: 100,
      top: 100,
      width: 1000,
      height: 1000,
      ball: { x: 0, y: 0, side: 1000 }
    })
  })

  it('is no larger than the canvas when the globe is zoomed past it, the globe’s square reaching out of it', () => {
    expect(reliefWindow({ cx: 300, cy: 320, r: 750 }, SIZE, 1)).toEqual({
      left: 0,
      top: 0,
      width: 600,
      height: 600,
      // 450 px off the left; its bottom is at 1070, 470 below the canvas.
      ball: { x: -450, y: -470, side: 1500 }
    })
  })

  it('is null for a globe off the canvas', () => {
    expect(reliefWindow({ cx: -300, cy: 300, r: 250 }, SIZE, 1)).toBeNull()
  })
})

/** A WebGL2 context that accepts everything; `overrides` make one call fail. */
function fakeGl(overrides: Record<string, unknown> = {}): WebGL2RenderingContext {
  return new Proxy(overrides, {
    get: (target, key: string) => {
      if (key in target) return target[key]
      if (key === 'getParameter') return () => 8192
      if (key === key.toUpperCase()) return key
      return vi.fn(() => ({}))
    }
  }) as unknown as WebGL2RenderingContext
}

describe('GlobeRelief', () => {
  let image: { onload: () => void; onerror: () => void; naturalWidth: number }
  let canvas: HTMLCanvasElement
  let gl: WebGL2RenderingContext | null
  const page = { drawImage: vi.fn() }
  const logged = vi.fn(() => Promise.resolve())

  beforeEach(() => {
    gl = fakeGl()
    image = { onload: () => {}, onerror: () => {}, naturalWidth: 4096 }
    vi.stubGlobal(
      'Image',
      vi.fn(function () {
        return image
      })
    )
    canvas = document.createElement('canvas')
    vi.spyOn(document, 'createElement').mockReturnValue(canvas)
    vi.spyOn(canvas, 'getContext').mockImplementation(
      () => gl as unknown as ReturnType<HTMLCanvasElement['getContext']>
    )
    vi.stubGlobal('winglog', { appLogRendererError: logged })
    page.drawImage.mockClear()
    logged.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const draw = (relief: GlobeRelief): boolean =>
    relief.draw(page as unknown as CanvasRenderingContext2D, FRAME, SIZE, STRENGTH)

  it('draws nothing until the picture is here, then tells its listeners and draws', () => {
    const relief = new GlobeRelief()
    const listener = vi.fn()
    const stop = relief.onChange(listener)
    expect(draw(relief)).toBe(false)
    image.onload()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(draw(relief)).toBe(true)
    expect(page.drawImage).toHaveBeenCalledWith(canvas, 50, 50, 500, 500)
    stop()
    image.onload()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('hands the graphics card the globe’s square, its rotation in radians and the theme’s strengths', () => {
    const viewport = vi.fn()
    const uniform2f = vi.fn()
    gl = fakeGl({ viewport, uniform2f, getUniformLocation: (_program: unknown, name: string) => name })
    const relief = new GlobeRelief()
    image.onload()
    relief.draw(
      page as unknown as CanvasRenderingContext2D,
      { cx: 300, cy: 320, r: 750, rotation: [-90, 45] },
      SIZE,
      { reliefShadow: 1.9, reliefHighlight: 2.6 }
    )
    expect(viewport).toHaveBeenCalledWith(-450, -470, 1500, 1500)
    expect(uniform2f.mock.calls).toEqual([
      ['rotation', -Math.PI / 2, Math.PI / 4],
      ['strength', 1.9, 2.6]
    ])
  })

  it.each([
    ['there is no WebGL2', () => null],
    ['the graphics card takes no picture this large', () => fakeGl({ getParameter: () => 2048 })],
    [
      'the shaders do not link',
      () => fakeGl({ getProgramParameter: () => false, getProgramInfoLog: () => 'bad shader' })
    ]
  ])('leaves the land flat and logs it when %s', (_why, context) => {
    gl = context()
    const relief = new GlobeRelief()
    image.onload()
    expect(draw(relief)).toBe(false)
    expect(page.drawImage).not.toHaveBeenCalled()
    expect(logged).toHaveBeenCalledTimes(1)
  })

  it('leaves the land flat and logs it when the picture does not load', () => {
    const relief = new GlobeRelief()
    image.onerror()
    expect(draw(relief)).toBe(false)
    expect(logged).toHaveBeenCalledTimes(1)
  })

  it('goes flat when the graphics card drops the context, and comes back with it', () => {
    const relief = new GlobeRelief()
    const listener = vi.fn()
    relief.onChange(listener)
    image.onload()
    const lost = new Event('webglcontextlost', { cancelable: true })
    canvas.dispatchEvent(lost)
    expect(lost.defaultPrevented).toBe(true)
    expect(draw(relief)).toBe(false)
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(draw(relief)).toBe(true)
    expect(listener).toHaveBeenCalledTimes(3)
  })
})
