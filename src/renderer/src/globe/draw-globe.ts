/**
 * Draws one frame of the route globe on a canvas (docs globe-look.md for the globe itself, home-page.md for what is on it): its shadow and
 * glow, the sea, the land through d3-geo's orthographic projection with its terrain, all lit from the upper left; then the routes in six
 * weight bands (each band's pale edging, then its lines), the planned flight as a dashed magenta arc, and the airports with a few labels.
 * No ground shadows.
 */

import { geoOrthographic, geoPath, type GeoPermissibleObjects } from 'd3-geo'
import {
  WEIGHT_BANDS,
  isVisible,
  projectArc,
  projectPoint,
  type GlobeFrame,
  type LonLat,
  type PreparedArc,
  type ScreenPoint
} from './globe-geometry'
import { insideGlobeBounds, type GlobeBounds } from './globe-bounds'
import type { GlobePalette } from './globe-palette'

/** A route as drawn: its prepared arc and its weight band. */
export interface DrawnRoute {
  arc: PreparedArc
  band: number
  scheduled?: boolean
}

/** An airport as drawn: a dot, labelled when `label` is set (each line of it under the last), ringed when it is the current location. */
export interface DrawnAirport {
  position: LonLat
  label: string | null
  isCurrent: boolean
  shared?: boolean
}

/** The canvas's size, in CSS pixels. */
interface CanvasSize {
  width: number
  height: number
}

/** Everything one frame shows. */
export interface GlobeScene {
  frame: GlobeFrame
  land: GeoPermissibleObjects
  /** Draws the terrain, clipped to the land; absent, or drawing nothing, for flat land. */
  drawRelief?: (
    ctx: CanvasRenderingContext2D,
    frame: GlobeFrame,
    size: CanvasSize,
    palette: GlobePalette
  ) => void
  routes: readonly DrawnRoute[]
  planned: PreparedArc | null
  /** One route drawn bold over the others: the row a list rests on (docs glass-lists.md, board 22); null for none. */
  highlight?: PreparedArc | null
  /** True when that route is a scheduled one: drawn in the plan's colour rather than ink. */
  highlightScheduled?: boolean
  airports: readonly DrawnAirport[]
  labelBounds?: GlobeBounds
  labelObstacles?: readonly GlobeBounds[]
  quietRoutes?: boolean
  destinationOnly?: boolean
}

/** Where the light falls, as a share of the radius left of and above the centre, and how far it spreads over the sea. */
const LIGHT_X = 0.4
const LIGHT_Y = 0.5
const SEA_LIGHT_SPREAD = 1.7
/** Where the shading away from the light starts and is strongest, as a share of the radius from the light. */
const SHADE_START = 0.85
const SHADE_END = 1.65
/** The glow: its centre towards the light, where it starts inside the globe's edge and how far it reaches, as shares of the radius. */
const GLOW = { x: -0.03, y: -0.04, start: 0.95, reach: 1.055 }
/** The shadow on the sky, the same way, away from the light. */
const SHADOW = { x: 0.05, y: 0.07, start: 0.9, reach: 1.13 }
/** The edge line's gradient runs between these, as shares of the radius from the centre. */
const RIM_LIT = { x: -0.7, y: -0.8 }
const RIM_FAR = { x: 0.6, y: 0.7 }
const RIM_WIDTH_PX = 1.5

const COAST_WIDTH_PX = 0.8
/** A route's line width in its lightest band, and how much each band adds, in pixels; its edging is this much wider. */
const ROUTE_WIDTH_PX = 0.9
const ROUTE_WIDTH_PER_BAND_PX = 0.38
const ROUTE_EDGE_EXTRA_PX = 1.7
const ROUTE_OPACITY = 0.85
const ROUTE_EDGE_OPACITY = 0.7
const PLANNED_WIDTH_PX = 2.4
const PLANNED_DASH_PX = [7, 5]
/** The scheduled routes' dashes, and how strongly they show under the one a row rests on (board 07). */
const SCHEDULED_DASH_PX = [5, 4]
const SCHEDULED_OPACITY = 0.75
const HIGHLIGHT_WIDTH_PX = 2.6
/** An airport's dot, a labelled one's, and the ring round the current location, in pixels. */
const AIRPORT_DOT_PX = 2.2
const LABELLED_DOT_PX = 3.6
export const CURRENT_RING_PX = 7
const LABEL_FONT = "700 12.5px 'Fira Mono', monospace"
const LABEL_HALO_PX = 3.5
const LABEL_GAP = 8
/** The step between a label's lines, in pixels. */
const LABEL_LINE_PX = 13

/**
 * Draws a frame. The canvas is expected to be scaled already for the device pixel ratio, so everything here is in CSS pixels.
 *
 * @param ctx The canvas's 2D context.
 * @param size The canvas's size in CSS pixels.
 * @param scene What to draw.
 * @param palette The colours of the theme and the hour.
 * @returns Where the current airport's code was written, or null when it wasn't.
 */
export function drawGlobe(
  ctx: CanvasRenderingContext2D,
  size: CanvasSize,
  scene: GlobeScene,
  palette: GlobePalette
): GlobeBounds | null {
  ctx.clearRect(0, 0, size.width, size.height)
  drawSphere(ctx, size, scene, palette)
  drawRoutes(ctx, scene, palette)
  return drawAirports(
    ctx,
    scene,
    palette,
    scene.labelBounds ?? { left: 0, top: 0, right: size.width, bottom: size.height }
  )
}

/**
 * The globe itself: its shadow and glow on the sky, the sea, the land with its terrain, the shading and the edge line.
 *
 * @param ctx The context.
 * @param size The canvas's size in CSS pixels.
 * @param scene The frame, the land and the terrain.
 * @param palette The colours.
 */
function drawSphere(
  ctx: CanvasRenderingContext2D,
  size: CanvasSize,
  scene: GlobeScene,
  palette: GlobePalette
): void {
  const { cx, cy, r } = scene.frame
  drawHalo(ctx, scene.frame, SHADOW, palette.shadow, palette.shadowClear)
  drawHalo(ctx, scene.frame, GLOW, palette.glow, palette.glowClear)

  const litX = cx - r * LIGHT_X
  const litY = cy - r * LIGHT_Y
  const sea = ctx.createRadialGradient(litX, litY, 0, litX, litY, r * SEA_LIGHT_SPREAD)
  sea.addColorStop(0, palette.seaLit)
  sea.addColorStop(1, palette.seaDeep)
  ctx.fillStyle = sea
  circle(ctx, cx, cy, r)
  ctx.fill()

  drawLand(ctx, size, scene, palette)

  const shade = ctx.createRadialGradient(litX, litY, r * SHADE_START, litX, litY, r * SHADE_END)
  shade.addColorStop(0, palette.shadeClear)
  shade.addColorStop(1, palette.shade)
  ctx.fillStyle = shade
  circle(ctx, cx, cy, r)
  ctx.fill()

  const rim = ctx.createLinearGradient(
    cx + r * RIM_LIT.x,
    cy + r * RIM_LIT.y,
    cx + r * RIM_FAR.x,
    cy + r * RIM_FAR.y
  )
  rim.addColorStop(0, palette.rimLit)
  rim.addColorStop(1, palette.rimFar)
  ctx.strokeStyle = rim
  ctx.lineWidth = RIM_WIDTH_PX
  ctx.stroke()
}

/**
 * A soft ring of light or shadow round the globe, stronger on one side. The globe is drawn over its middle.
 *
 * @param ctx The context.
 * @param frame Where the globe is.
 * @param ring The ring's centre from the globe's, and where it starts and ends, as shares of the radius.
 * @param ring.x How far right of the globe's centre.
 * @param ring.y How far below it.
 * @param ring.start Where the ring starts to fade.
 * @param ring.reach Where it has gone.
 * @param colour Its colour against the globe.
 * @param clear The same colour at no strength.
 */
function drawHalo(
  ctx: CanvasRenderingContext2D,
  frame: GlobeFrame,
  ring: { x: number; y: number; start: number; reach: number },
  colour: string,
  clear: string
): void {
  const { r } = frame
  const x = frame.cx + r * ring.x
  const y = frame.cy + r * ring.y
  const halo = ctx.createRadialGradient(x, y, r * ring.start, x, y, r * ring.reach)
  halo.addColorStop(0, colour)
  halo.addColorStop(1, clear)
  ctx.fillStyle = halo
  circle(ctx, x, y, r * ring.reach)
  ctx.fill()
}

/**
 * The land, its coast and its terrain. The terrain is clipped to the land: it holds small islands the outlines leave out, which would show
 * as specks in the sea.
 *
 * @param ctx The context.
 * @param size The canvas's size in CSS pixels.
 * @param scene The frame, the land and the terrain.
 * @param palette The colours.
 */
function drawLand(
  ctx: CanvasRenderingContext2D,
  size: CanvasSize,
  scene: GlobeScene,
  palette: GlobePalette
): void {
  const { cx, cy, r, rotation } = scene.frame
  const projection = geoOrthographic()
    .scale(r)
    .translate([cx, cy])
    .rotate(rotation)
    .clipAngle(90)
    .precision(0.3)
  ctx.beginPath()
  geoPath(projection, ctx)(scene.land)
  ctx.fillStyle = palette.land
  ctx.fill()
  ctx.strokeStyle = palette.coast
  ctx.lineWidth = COAST_WIDTH_PX
  ctx.lineJoin = 'round'
  ctx.stroke()
  if (scene.drawRelief) {
    ctx.save()
    ctx.clip()
    scene.drawRelief(ctx, scene.frame, size, palette)
    ctx.restore()
  }
}

/**
 * The routes, band by band from the lightest, each band's edging under its lines; then the highlighted route and the planned flight on
 * top.
 *
 * @param ctx The context.
 * @param scene The frame, the routes and the planned flight.
 * @param palette The colours.
 */
function drawRoutes(ctx: CanvasRenderingContext2D, scene: GlobeScene, palette: GlobePalette): void {
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (let band = 0; band < WEIGHT_BANDS; band++) {
    const parts = scene.routes
      .filter((route) => route.band === band && !route.scheduled)
      .flatMap((route) => projectArc(route.arc, scene.frame))
    if (parts.length === 0) continue
    const width = ROUTE_WIDTH_PX + band * ROUTE_WIDTH_PER_BAND_PX
    strokeParts(
      ctx,
      parts,
      palette.routeEdge,
      width + ROUTE_EDGE_EXTRA_PX,
      scene.quietRoutes ? 0.18 : ROUTE_EDGE_OPACITY
    )
    strokeParts(ctx, parts, palette.ink, width, scene.quietRoutes ? 0.32 : ROUTE_OPACITY)
  }
  const scheduled = scene.routes
    .filter((route) => route.scheduled)
    .flatMap((route) => projectArc(route.arc, scene.frame))
  if (scheduled.length) {
    ctx.setLineDash(SCHEDULED_DASH_PX)
    strokeParts(ctx, scheduled, palette.plan, ROUTE_WIDTH_PX, SCHEDULED_OPACITY)
    ctx.setLineDash([])
  }
  if (scene.highlight) {
    const parts = projectArc(scene.highlight, scene.frame)
    strokeParts(ctx, parts, palette.routeEdge, HIGHLIGHT_WIDTH_PX + ROUTE_EDGE_EXTRA_PX, ROUTE_EDGE_OPACITY)
    strokeParts(ctx, parts, scene.highlightScheduled ? palette.plan : palette.ink, HIGHLIGHT_WIDTH_PX, 1)
  }
  if (scene.planned) {
    ctx.setLineDash(PLANNED_DASH_PX)
    strokeParts(ctx, projectArc(scene.planned, scene.frame), palette.plan, PLANNED_WIDTH_PX, 1)
    ctx.setLineDash([])
  }
}

/**
 * @param ctx The canvas context.
 * @param scene The frame and airports.
 * @param palette The colours.
 * @param bounds The clear area for text.
 * @returns Where the current airport's code was written, or null when it wasn't.
 */
function drawAirports(
  ctx: CanvasRenderingContext2D,
  scene: GlobeScene,
  palette: GlobePalette,
  bounds: GlobeBounds
): GlobeBounds | null {
  ctx.font = LABEL_FONT
  ctx.textBaseline = 'alphabetic'
  const visible = scene.airports.flatMap((airport) => {
    const { point, z } = projectPoint(airport.position, scene.frame)
    return isVisible(z) ? [{ airport, point }] : []
  })
  for (const {
    airport,
    point: [x, y]
  } of visible) {
    if (airport.isCurrent || airport.shared) {
      circle(ctx, x, y, airport.isCurrent ? CURRENT_RING_PX : 5)
      ctx.strokeStyle = palette.ink
      ctx.lineWidth = 1.4
      ctx.stroke()
    }
    circle(ctx, x, y, airport.label || airport.isCurrent ? LABELLED_DOT_PX : AIRPORT_DOT_PX)
    ctx.fillStyle = palette.ink
    ctx.fill()
    ctx.strokeStyle = palette.labelHalo
    ctx.lineWidth = 1.2
    ctx.stroke()
  }

  const occupied = [...(scene.labelObstacles ?? [])]
  let currentLabel: GlobeBounds | null = null
  const destination = scene.destinationOnly ? scene.highlight?.points.at(-1) : undefined
  const byPriority = visible
    .filter(({ airport }) => !destination || samePosition(destination, airport.position))
    .sort((a, b) => Number(b.airport.isCurrent) - Number(a.airport.isCurrent))
  for (const { airport, point } of byPriority) {
    if (!airport.label || !insideGlobeBounds(point, bounds)) continue
    const lines = airport.label.split('\n')
    const width = Math.max(...lines.map((line) => ctx.measureText(line)?.width ?? line.length * 8))
    const place = placeLabel(point, width, lines.length, bounds, occupied)
    if (!place) continue
    occupied.push(place)
    if (airport.isCurrent) currentLabel = place
    lines.forEach((line, index) => {
      const lx = place.left + 2
      const ly = place.top + 12 + index * LABEL_LINE_PX
      ctx.strokeStyle = palette.labelHalo
      ctx.lineWidth = LABEL_HALO_PX
      ctx.strokeText(line, lx, ly)
      ctx.fillStyle = palette.ink
      ctx.fillText(line, lx, ly)
    })
  }
  return currentLabel
}

/**
 * @param a One airport position.
 * @param b Another airport position.
 * @returns Whether the positions represent the same dot.
 */
function samePosition(a: LonLat, b: LonLat): boolean {
  return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6
}

/**
 * @param point The airport's dot.
 * @param width Measured label width.
 * @param lines Number of lines.
 * @param bounds Area clear of the glass panels and canvas edges.
 * @param occupied Rectangles already reserved for text or panels.
 * @returns The first usable label anchor, or null if none fits.
 */
export function placeLabel(
  [x, y]: ScreenPoint,
  width: number,
  lines: number,
  bounds: GlobeBounds,
  occupied: readonly GlobeBounds[]
): GlobeBounds | null {
  const w = width + 4
  const h = lines * LABEL_LINE_PX + 4
  const anchors = [
    [x + LABEL_GAP, y - h - 2],
    [x - LABEL_GAP - w, y - h - 2],
    [x + LABEL_GAP, y + 3],
    [x - LABEL_GAP - w, y + 3]
  ] as const
  for (const [left, top] of anchors) {
    const candidate = { left, top, right: left + w, bottom: top + h }
    if (
      !insideGlobeBounds([left, top], bounds) ||
      !insideGlobeBounds([candidate.right, candidate.bottom], bounds)
    )
      continue
    if (
      !occupied.some(
        (other) =>
          left < other.right &&
          candidate.right > other.left &&
          top < other.bottom &&
          candidate.bottom > other.top
      )
    )
      return candidate
  }
  return null
}

/**
 * Strokes lines of points in one colour, width and opacity.
 *
 * @param ctx The context.
 * @param parts Each line's points.
 * @param colour The colour.
 * @param widthPx The width, in pixels.
 * @param opacity The opacity, 0 to 1.
 */
function strokeParts(
  ctx: CanvasRenderingContext2D,
  parts: readonly ScreenPoint[][],
  colour: string,
  widthPx: number,
  opacity: number
): void {
  ctx.beginPath()
  for (const part of parts) {
    ctx.moveTo(part[0][0], part[0][1])
    for (let i = 1; i < part.length; i++) ctx.lineTo(part[i][0], part[i][1])
  }
  ctx.globalAlpha = opacity
  ctx.strokeStyle = colour
  ctx.lineWidth = widthPx
  ctx.stroke()
  ctx.globalAlpha = 1
}

/**
 * Starts a path that is one circle.
 *
 * @param ctx The context.
 * @param x The centre's x, in pixels.
 * @param y The centre's y, in pixels.
 * @param radius The radius, in pixels.
 */
function circle(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
}
