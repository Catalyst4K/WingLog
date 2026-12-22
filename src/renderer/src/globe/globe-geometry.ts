/**
 * The route globe's geometry, kept apart from drawing so it can be tested (docs home-page.md, step 2, D3): where the globe opens, how it
 * turns and zooms, and each route as an arc lifted off the surface, higher the longer the flight, flattening onto the surface near the
 * globe's edge so a route round the back meets the edge on the ground.
 *
 * A route's great-circle points are worked out once (`prepareArc`); a frame only rotates and projects them (`projectArc`).
 */

import { geoDistance, geoInterpolate, geoRotation } from 'd3-geo'

/** A position as d3 takes it: [longitude, latitude], in degrees. */
export type LonLat = [number, number]

/** The globe's rotation as d3's `rotate` takes it: [lambda, phi], in degrees. The globe never rolls. */
export type GlobeRotation = [number, number]

/** A point on the screen: [x, y], in CSS pixels. */
export type ScreenPoint = [number, number]

/** How much of the centre's latitude the view leans towards it: the globe is seen from the side, never from over a pole. */
export const TILT = 0.55

/** The current location's share of the opening view; the rest is the middle of the logbook's airports. */
const CURRENT_SHARE_OF_VIEW = 0.35

/** The opening view's latitude is held within this, in degrees, either side of the equator. */
const OPENING_LAT_LIMIT_DEG = 35

/** Where the globe opens with nothing to go by: 0°E 30°N. */
export const DEFAULT_CENTRE: LonLat = [0, 30]

/** The latitude the view can be dragged to, in degrees (the view looks at -phi). */
const VIEW_LAT_MIN_DEG = -60
const VIEW_LAT_MAX_DEG = 75

/** How far the globe can be zoomed out and in, as a multiple of its size at the opening view. */
export const MIN_ZOOM = 0.7
export const MAX_ZOOM = 3

/** How fast a scroll zooms: the zoom changes by e^(-delta × this) for a wheel delta in pixels. */
const ZOOM_PER_WHEEL_PX = 0.0015

/** Points on each route's great circle: 48 steps, as the prototype measured. */
export const ARC_STEPS = 48

/** A route's lift at its middle, as a share of the globe's radius: a floor, plus this much more for a flight half way round the world. */
const LIFT_FLOOR = 0.02
const LIFT_PER_HALF_WORLD = 0.11

/** A point counts as on the near side once it is this far towards the viewer (the unit sphere's z). */
const VISIBLE_Z = 0.02

/** Below this depth an arc's lift fades to nothing, so it meets the globe's edge on the ground. */
const FLATTEN_BELOW_Z = 0.3

/** How many weight bands the routes are drawn in, and the flights at which a route reaches the heaviest. */
export const WEIGHT_BANDS = 6
const HEAVIEST_AT_FLIGHTS = 12

const RAD_PER_DEG = Math.PI / 180
const DEG_PER_RAD = 180 / Math.PI

/**
 * Turns a position into a unit vector on the sphere.
 *
 * @param position [longitude, latitude] in degrees.
 * @returns [x, y, z].
 */
function toVector([lon, lat]: LonLat): [number, number, number] {
  const cosLat = Math.cos(lat * RAD_PER_DEG)
  return [
    cosLat * Math.cos(lon * RAD_PER_DEG),
    cosLat * Math.sin(lon * RAD_PER_DEG),
    Math.sin(lat * RAD_PER_DEG)
  ]
}

/**
 * Turns a vector back into a position.
 *
 * @param vector [x, y, z], not necessarily of unit length.
 * @returns [longitude, latitude] in degrees, or null for the zero vector.
 */
function toLonLat([x, y, z]: [number, number, number]): LonLat | null {
  const length = Math.hypot(x, y, z)
  if (length < 1e-9) return null
  return [Math.atan2(y, x) * DEG_PER_RAD, Math.asin(z / length) * DEG_PER_RAD]
}

/**
 * The middle of a set of airports: the normalised mean of their positions on the sphere, each weighted.
 *
 * @param points Each airport's position and weight (its flights).
 * @returns The middle, or null with no weight at all, or when the points cancel out.
 */
export function weightedMiddle(points: readonly { position: LonLat; weight: number }[]): LonLat | null {
  const sum: [number, number, number] = [0, 0, 0]
  for (const { position, weight } of points) {
    if (weight <= 0) continue
    const v = toVector(position)
    sum[0] += v[0] * weight
    sum[1] += v[1] * weight
    sum[2] += v[2] * weight
  }
  return toLonLat(sum)
}

/**
 * The middle of a route along the great circle, where a list's globe turns to for a flight (docs glass-lists.md).
 *
 * @param a One end.
 * @param b The other end.
 * @returns The point halfway between them; `a` itself when they are the same airport.
 */
export function greatCircleMidpoint(a: LonLat, b: LonLat): LonLat {
  return geoInterpolate(a, b)(0.5)
}

/**
 * Where the globe opens: the current location blended 35:65 with the middle of the logbook's airports, its latitude held between -35
 * and 35. With only one of them, that one; with neither, 0°E 30°N.
 *
 * @param middle The middle of the logbook's airports, or null for an empty logbook.
 * @param current The current location, or null when there is none.
 * @returns The centre of the opening view.
 */
export function openingCentre(middle: LonLat | null, current: LonLat | null): LonLat {
  let centre: LonLat | null
  if (middle && current) {
    const m = toVector(middle)
    const c = toVector(current)
    const share = CURRENT_SHARE_OF_VIEW
    centre = toLonLat([
      c[0] * share + m[0] * (1 - share),
      c[1] * share + m[1] * (1 - share),
      c[2] * share + m[2] * (1 - share)
    ])
  } else {
    centre = middle ?? current
  }
  if (!centre) return DEFAULT_CENTRE
  return [centre[0], clamp(centre[1], -OPENING_LAT_LIMIT_DEG, OPENING_LAT_LIMIT_DEG)]
}

/**
 * The rotation that shows a centre, leaning towards its latitude by the tilt.
 *
 * @param centre Where the view looks.
 * @returns The rotation.
 */
export function rotationFor(centre: LonLat): GlobeRotation {
  return [-centre[0], -centre[1] * TILT]
}

/**
 * A rotation part of the way from one view to another, the longitude going the short way round.
 *
 * @param from The rotation at 0.
 * @param to The rotation at 1.
 * @param share How far along, 0 to 1.
 * @returns The rotation in between.
 */
export function blendRotation(from: GlobeRotation, to: GlobeRotation, share: number): GlobeRotation {
  return [wrapDegrees(from[0] + wrapDegrees(to[0] - from[0]) * share), from[1] + (to[1] - from[1]) * share]
}

/**
 * Turns the globe by a drag, the latitude held so the view never goes over a pole.
 *
 * @param rotation The rotation when the drag moved.
 * @param dx How far the pointer moved right, in pixels.
 * @param dy How far it moved down, in pixels.
 * @param radiusPx The globe's radius on screen, in pixels: a drag the width of the globe turns it about half way round.
 * @returns The new rotation.
 */
export function dragRotation(
  rotation: GlobeRotation,
  dx: number,
  dy: number,
  radiusPx: number
): GlobeRotation {
  const degPerPx = DEG_PER_RAD / Math.max(radiusPx, 1)
  const lambda = wrapDegrees(rotation[0] + dx * degPerPx)
  const phi = clamp(rotation[1] - dy * degPerPx, -VIEW_LAT_MAX_DEG, -VIEW_LAT_MIN_DEG)
  return [lambda, phi]
}

/**
 * Zooms by a scroll, within limits.
 *
 * @param zoom The zoom now.
 * @param deltaY The wheel's vertical delta, in pixels (down zooms out).
 * @returns The new zoom.
 */
export function wheelZoom(zoom: number, deltaY: number): number {
  return clamp(zoom * Math.exp(-deltaY * ZOOM_PER_WHEEL_PX), MIN_ZOOM, MAX_ZOOM)
}

/** A route ready to draw: its great-circle points and how high its middle lifts. */
export interface PreparedArc {
  points: LonLat[]
  /** The lift at the middle, as a share of the globe's radius. */
  lift: number
}

/**
 * Works out a route's great-circle points once.
 *
 * @param a One end.
 * @param b The other.
 * @param liftScale A multiple of the usual lift (the planned flight is drawn a little higher, above the routes).
 * @returns The points and the lift, or null for a route that starts and ends at the same place.
 */
export function prepareArc(a: LonLat, b: LonLat, liftScale = 1): PreparedArc | null {
  const distance = geoDistance(a, b)
  if (distance < 1e-6) return null
  const along = geoInterpolate(a, b)
  const points: LonLat[] = []
  for (let i = 0; i <= ARC_STEPS; i++) points.push(along(i / ARC_STEPS))
  return { points, lift: (LIFT_FLOOR + (LIFT_PER_HALF_WORLD * distance) / Math.PI) * liftScale }
}

/** Where the globe is drawn: its centre and radius in pixels, and its rotation. */
export interface GlobeFrame {
  cx: number
  cy: number
  r: number
  rotation: GlobeRotation
}

/**
 * Projects a position onto the globe as it is turned.
 *
 * @param position Where.
 * @param frame The globe's place and rotation.
 * @returns The point on screen and how far it faces the viewer (z, from -1 behind to 1 in front).
 */
export function projectPoint(position: LonLat, frame: GlobeFrame): { point: ScreenPoint; z: number } {
  const [lon, lat] = geoRotation(frame.rotation)(position)
  const cosLat = Math.cos(lat * RAD_PER_DEG)
  const x = cosLat * Math.sin(lon * RAD_PER_DEG)
  const y = Math.sin(lat * RAD_PER_DEG)
  const z = cosLat * Math.cos(lon * RAD_PER_DEG)
  return { point: [frame.cx + frame.r * x, frame.cy - frame.r * y], z }
}

/**
 * Whether a projected point is on the near side of the globe.
 *
 * @param z How far it faces the viewer.
 * @returns True when it is drawn.
 */
export function isVisible(z: number): boolean {
  return z > VISIBLE_Z
}

/**
 * Projects a route as lifted off the turned globe: only its near-side parts, each a line of points; the lift flattens to nothing near
 * the edge.
 *
 * @param arc The route's points and lift.
 * @param frame The globe's place and rotation.
 * @returns The visible parts, each at least two points long.
 */
export function projectArc(arc: PreparedArc, frame: GlobeFrame): ScreenPoint[][] {
  const parts: ScreenPoint[][] = []
  let current: ScreenPoint[] = []
  const last = arc.points.length - 1
  arc.points.forEach((position, i) => {
    const { point, z } = projectPoint(position, frame)
    if (!isVisible(z)) {
      if (current.length > 1) parts.push(current)
      current = []
      return
    }
    const lift = arc.lift * Math.sin((Math.PI * i) / last) * Math.min(1, z / FLATTEN_BELOW_Z)
    const k = 1 + lift
    current.push([frame.cx + (point[0] - frame.cx) * k, frame.cy + (point[1] - frame.cy) * k])
  })
  if (current.length > 1) parts.push(current)
  return parts
}

/**
 * The weight band a route is drawn in: stronger the more often it has been flown.
 *
 * @param flights How often the route has been flown.
 * @returns A band from 0 (once) to 5 (twelve times or more).
 */
export function weightBand(flights: number): number {
  const capped = clamp(flights, 1, HEAVIEST_AT_FLIGHTS)
  return Math.min(WEIGHT_BANDS - 1, Math.floor(((capped - 1) * WEIGHT_BANDS) / HEAVIEST_AT_FLIGHTS))
}

/**
 * Keeps a value within limits.
 *
 * @param value The value.
 * @param min The lowest it may be.
 * @param max The highest it may be.
 * @returns The value, held within the limits.
 */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Wraps an angle into -180 to 180 degrees.
 *
 * @param degrees The angle.
 * @returns The same direction, within -180 to 180.
 */
function wrapDegrees(degrees: number): number {
  return ((((degrees + 180) % 360) + 360) % 360) - 180
}
