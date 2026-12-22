import { describe, expect, it } from 'vitest'
import { drawGlobe, type GlobeScene } from './draw-globe'
import { prepareArc, rotationFor, weightBand, type LonLat } from './globe-geometry'
import { globePalette } from './globe-palette'
import { LAND } from './globe-land'

const EGLL: LonLat = [-0.4619, 51.4706]
const VHHH: LonLat = [113.915, 22.3089]
const WSSS: LonLat = [103.994, 1.35019]
const KJFK: LonLat = [-73.7789, 40.6398]

/** One call made on the recording context, or one property set on it. */
type Entry = { call: string; args: unknown[] } | { set: string; value: unknown }

/**
 * A 2D context that records what is drawn: each method call, and each property set (the colour, width or alpha at the time).
 *
 * @returns The context and its record.
 */
function recordingContext(): { ctx: CanvasRenderingContext2D; log: Entry[] } {
  const log: Entry[] = []
  const gradient = { addColorStop: (...args: unknown[]) => log.push({ call: 'addColorStop', args }) }
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get: (_target, key: string) => {
      if (key in state) return state[key]
      if (key === 'createRadialGradient')
        return (...args: unknown[]) => {
          log.push({ call: key, args })
          return gradient
        }
      return (...args: unknown[]) => {
        log.push({ call: key, args })
      }
    },
    set: (_target, key: string, value: unknown) => {
      state[key] = value
      log.push({ set: key, value })
      return true
    }
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log }
}

/** The values a property was set to, in order. */
function setsOf(log: Entry[], key: string): unknown[] {
  return log.flatMap((entry) => ('set' in entry && entry.set === key ? [entry.value] : []))
}

/** The calls of one method, in order. */
function callsOf(log: Entry[], key: string): unknown[][] {
  return log.flatMap((entry) => ('call' in entry && entry.call === key ? [entry.args] : []))
}

function scene(overrides: Partial<GlobeScene> = {}): GlobeScene {
  const route = (a: LonLat, b: LonLat, flights: number) => {
    const arc = prepareArc(a, b)
    if (!arc) throw new Error('no arc')
    return { arc, band: weightBand(flights) }
  }
  return {
    frame: { cx: 490, cy: 444, r: 400, rotation: rotationFor([62, 26]) },
    land: LAND,
    routes: [route(EGLL, VHHH, 9), route(VHHH, WSSS, 1)],
    planned: null,
    airports: [
      { position: VHHH, label: 'VHHH', isCurrent: true },
      { position: WSSS, label: null, isCurrent: false },
      { position: KJFK, label: 'KJFK', isCurrent: false }
    ],
    ...overrides
  }
}

describe('drawGlobe', () => {
  it('draws the glow, the shaded sea and the darkened edge in the theme’s colours', () => {
    const { ctx, log } = recordingContext()
    drawGlobe(ctx, { width: 1280, height: 824 }, scene(), globePalette(false))
    expect(callsOf(log, 'clearRect')[0]).toEqual([0, 0, 1280, 824])
    expect(callsOf(log, 'createRadialGradient')).toHaveLength(3)
    const stops = callsOf(log, 'addColorStop').map((args) => args[1])
    expect(stops).toEqual(expect.arrayContaining(['#cfe4f2', '#86afcf', 'rgba(60, 90, 115, 0.28)']))
    // Land in the land colour with its coast, through d3's path drawing straight onto the context.
    expect(setsOf(log, 'fillStyle')).toContain('#f1eee6')
    expect(setsOf(log, 'strokeStyle')).toContain('#8fa6b6')
    expect(callsOf(log, 'lineTo').length).toBeGreaterThan(500)
  })

  it.each([false, true])(
    'fades the glow to its own colour at no strength, never to grey (dark: %s)',
    (dark) => {
      const { ctx, log } = recordingContext()
      const palette = globePalette(dark)
      drawGlobe(ctx, { width: 1280, height: 824 }, scene(), palette)
      // The glow is the first gradient drawn: its two stops come first.
      const [inner, outer] = callsOf(log, 'addColorStop').map((args) => String(args[1]))
      expect(inner).toBe(palette.halo)
      expect(outer).toBe(dark ? 'rgba(61, 125, 191, 0)' : 'rgba(156, 196, 228, 0)')
    }
  )

  it('draws each route’s pale edging under its ink line, heavier for the route flown more', () => {
    const { ctx, log } = recordingContext()
    drawGlobe(ctx, { width: 1280, height: 824 }, scene({ airports: [] }), globePalette(false))
    const strokes = log.filter(
      (entry) => 'set' in entry && (entry.set === 'strokeStyle' || entry.set === 'lineWidth')
    )
    const pairs: [unknown, unknown][] = []
    for (let i = 0; i + 1 < strokes.length; i++) {
      const a = strokes[i]
      const b = strokes[i + 1]
      if ('set' in a && 'set' in b && a.set === 'strokeStyle' && b.set === 'lineWidth')
        pairs.push([a.value, b.value])
    }
    const inkWidths = pairs.filter(([colour]) => colour === '#161512').map(([, width]) => width as number)
    const edgeWidths = pairs
      .filter(([colour]) => colour === 'rgba(255, 254, 251, 0.9)')
      .map(([, width]) => width as number)
    // Once (band 0) and nine times (band 4): two ink widths, lightest first, each with a wider edging.
    expect(inkWidths).toEqual([0.9, 0.9 + 4 * 0.38])
    expect(edgeWidths).toEqual([0.9 + 1.7, 0.9 + 4 * 0.38 + 1.7])
  })

  it('draws the planned flight dashed in magenta, and the dash is cleared after', () => {
    const { ctx, log } = recordingContext()
    drawGlobe(
      ctx,
      { width: 1280, height: 824 },
      scene({ planned: prepareArc(EGLL, VHHH, 1.15) }),
      globePalette(true)
    )
    expect(callsOf(log, 'setLineDash')).toEqual([[[7, 5]], [[]]])
    expect(setsOf(log, 'strokeStyle')).toContain('#e26aae')
  })

  it('labels the airports that have a label, rings the current one, and leaves out those round the back', () => {
    const { ctx, log } = recordingContext()
    drawGlobe(ctx, { width: 1280, height: 824 }, scene({ routes: [] }), globePalette(false))
    // Looking at 62°E, New York is round the back: only Hong Kong's label is drawn.
    expect(callsOf(log, 'fillText').map((args) => args[0])).toEqual(['VHHH'])
    // A ring (7 px) for the current airport, a labelled dot (3.6 px) for it and a plain one (2.2 px) for Singapore.
    const radii = callsOf(log, 'arc').map((args) => args[2])
    expect(radii).toEqual(expect.arrayContaining([7, 3.6, 2.2]))
  })

  it('draws the highlighted route bold in ink over its edging, and none when there is no highlight', () => {
    const widthsOf = (highlight: GlobeScene['highlight']): unknown[] => {
      const { ctx, log } = recordingContext()
      drawGlobe(
        ctx,
        { width: 1280, height: 824 },
        scene({ routes: [], airports: [], highlight }),
        globePalette(false)
      )
      return setsOf(log, 'lineWidth')
    }
    expect(widthsOf(prepareArc(VHHH, WSSS))).toEqual(expect.arrayContaining([2.6, 2.6 + 1.7]))
    expect(widthsOf(null)).not.toContain(2.6)
  })

  it('draws scheduled routes dashed in the plan colour, and the one a row rests on solid in it', () => {
    const { ctx, log } = recordingContext()
    const palette = globePalette(false)
    const arc = prepareArc(EGLL, VHHH)!
    drawGlobe(
      ctx,
      { width: 1280, height: 824 },
      scene({
        routes: [{ arc, band: 0, scheduled: true }],
        airports: [],
        highlight: prepareArc(VHHH, WSSS),
        highlightScheduled: true
      }),
      palette
    )
    expect(callsOf(log, 'setLineDash')).toEqual([[[5, 4]], [[]]])
    expect(setsOf(log, 'strokeStyle').filter((colour) => colour === palette.plan)).toHaveLength(2)
    expect(setsOf(log, 'strokeStyle')).not.toContain(palette.ink)
  })

  it('draws each line of a label under the last', () => {
    const { ctx, log } = recordingContext()
    drawGlobe(
      ctx,
      { width: 1280, height: 824 },
      scene({ routes: [], airports: [{ position: VHHH, label: 'VHHH\nB-HSL\nF-WWTD', isCurrent: false }] }),
      globePalette(false)
    )
    const lines = callsOf(log, 'fillText')
    expect(lines.map((args) => args[0])).toEqual(['VHHH', 'B-HSL', 'F-WWTD'])
    const ys = lines.map((args) => args[2] as number)
    expect(ys[1] - ys[0]).toBe(13)
    expect(ys[2] - ys[1]).toBe(13)
  })
})
