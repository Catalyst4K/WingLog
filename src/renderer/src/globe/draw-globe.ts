/**
 * Draws one frame of the route globe on a canvas (docs home-page.md, step 2, D3, and the boards' round 2 look): the glow, the shaded sea,
 * the graticule and land through d3-geo's orthographic projection, the darkened edge, then the routes in six weight bands (each band's
 * pale edging, then its lines), the planned flight as a dashed magenta arc, and the airports with a few labels. No ground shadows.
 */

import { geoGraticule10, geoOrthographic, geoPath, type GeoPermissibleObjects } from 'd3-geo'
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

/** Everything one frame shows. */
export interface GlobeScene {
  frame: GlobeFrame
  land: GeoPermissibleObjects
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

/** The glow reaches this far past the globe's edge, as a multiple of its radius. */
const HALO_REACH = 1.066
/** Where the glow starts inside it, as a share of its reach. */
const HALO_START = 0.938
/** Where the sea is lit from, as a share of the radius left of and above the centre, and how far its light spreads. */
const SEA_LIGHT_X = 0.35
const SEA_LIGHT_Y = 0.4
const SEA_LIGHT_SPREAD = 1.45
/** Where the edge starts darkening, as a share of the radius. */
const LIMB_START = 0.72

const GRATICULE_WIDTH_PX = 0.8
const COAST_WIDTH_PX = 0.7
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
 * @param palette The theme's colours.
 * @returns Where the current airport's code was written, or null when it wasn't.
 */
export function drawGlobe(
  ctx: CanvasRenderingContext2D,
  size: { width: number; height: number },
  scene: GlobeScene,
  palette: GlobePalette
): GlobeBounds | null {
  ctx.clearRect(0, 0, size.width, size.height)
  drawSphere(ctx, scene, palette)
  drawRoutes(ctx, scene, palette)
  return drawAirports(
    ctx,
    scene,
    palette,
    scene.labelBounds ?? { left: 0, top: 0, right: size.width, bottom: size.height }
  )
}

/**
 * The glow, the shaded sea, the graticule, the land and the darkened edge.
 *
 * @param ctx The context.
 * @param scene The frame and the land.
 * @param palette The colours.
 */
function drawSphere(ctx: CanvasRenderingContext2D, scene: GlobeScene, palette: GlobePalette): void {
  const { cx, cy, r, rotation } = scene.frame
  const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * HALO_REACH)
  halo.addColorStop(HALO_START, palette.halo)
  // Fades to the glow's own colour: fading to clear black greys it on the way, which shows as a ring in light mode.
  halo.addColorStop(1, palette.halo.replace(/[\d.]+\)$/, '0)'))
  ctx.fillStyle = halo
  circle(ctx, cx, cy, r * HALO_REACH)
  ctx.fill()

  const litX = cx - r * SEA_LIGHT_X
  const litY = cy - r * SEA_LIGHT_Y
  const sea = ctx.createRadialGradient(litX, litY, 0, litX, litY, r * SEA_LIGHT_SPREAD)
  sea.addColorStop(0, palette.seaLit)
  sea.addColorStop(1, palette.seaDeep)
  ctx.fillStyle = sea
  circle(ctx, cx, cy, r)
  ctx.fill()

  const projection = geoOrthographic()
    .scale(r)
    .translate([cx, cy])
    .rotate(rotation)
    .clipAngle(90)
    .precision(0.3)
  const path = geoPath(projection, ctx)
  ctx.beginPath()
  path(geoGraticule10())
  ctx.strokeStyle = palette.graticule
  ctx.lineWidth = GRATICULE_WIDTH_PX
  ctx.stroke()

  ctx.beginPath()
  path(scene.land)
  ctx.fillStyle = palette.land
  ctx.fill()
  ctx.strokeStyle = palette.coast
  ctx.lineWidth = COAST_WIDTH_PX
  ctx.lineJoin = 'round'
  ctx.stroke()

  const limb = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
  limb.addColorStop(LIMB_START, 'rgba(0, 0, 0, 0)')
  limb.addColorStop(1, palette.limb)
  ctx.fillStyle = limb
  circle(ctx, cx, cy, r)
  ctx.fill()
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
