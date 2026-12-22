/** Screen bounds for fitting routes and placing globe labels. */

import {
  MAX_ZOOM,
  MIN_ZOOM,
  blendRotation,
  greatCircleMidpoint,
  isVisible,
  prepareArc,
  projectArc,
  projectPoint,
  rotationFor,
  type GlobeRotation,
  type LonLat,
  type ScreenPoint
} from './globe-geometry'
import { listSideSpace } from './list-layout'
import { CURRENT_RING_PX, placeLabel } from './draw-globe'

export interface GlobeBounds {
  left: number
  top: number
  right: number
  bottom: number
}

export interface GlobeFit {
  rotation: GlobeRotation
  zoom: number
  cx: number
  cy: number
  destinationOnly: boolean
}

/**
 * @param box The globe's box in the rendered page.
 * @returns Its clear rectangle, excluding the wide list and any beside-list totals.
 */
export function clearGlobeBounds(box: HTMLElement): GlobeBounds {
  const bounds = box.getBoundingClientRect()
  const page = box.closest('[data-testid="list-page"]')
  const list = page?.querySelector('[data-testid="list-column"]')?.getBoundingClientRect()
  const count = page?.querySelector('[data-testid="list-count-card"]')?.getBoundingClientRect()
  const overlapsList = list && list.top < bounds.bottom && list.bottom > bounds.top
  const besideList = overlapsList && list.right < bounds.right - 32
  const top = besideList
    ? count && count.left >= list.right
      ? count.bottom - bounds.top
      : 0
    : overlapsList
      ? list.bottom - bounds.top
      : 0
  return {
    left: besideList ? list.right - bounds.left + 8 : 8,
    top: top + 8,
    right: box.clientWidth - 8,
    bottom: box.clientHeight - 8
  }
}

/**
 * @param box The globe's box in the rendered page.
 * @returns Where a selected route or airport is framed: the clear rectangle, kept beside the list on a very wide page.
 */
export function fittingGlobeBounds(box: HTMLElement): GlobeBounds {
  const clear = clearGlobeBounds(box)
  return { ...clear, right: clear.right - listSideSpace(box.clientWidth) }
}

/**
 * @param point The point on screen.
 * @param bounds The containing rectangle.
 * @returns Whether the point lies within the rectangle.
 */
export function insideGlobeBounds([x, y]: ScreenPoint, bounds: GlobeBounds): boolean {
  return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom
}

/**
 * @param bounds The visible part of the globe's box.
 * @param radius The globe radius at normal zoom.
 * @param zoom The current zoom.
 * @param a The departure, or the airport for a single-point focus.
 * @param b The destination for a route.
 * @returns A framed route or airport. A route that cannot fit falls back to its destination.
 */
export function fitGlobe(bounds: GlobeBounds, radius: number, zoom: number, a: LonLat, b?: LonLat): GlobeFit {
  const cx = (bounds.left + bounds.right) / 2
  const cy = (bounds.top + bounds.bottom) / 2
  const destination = b ?? a
  const pointRotation = rotationFor(destination)
  const pointFit = (pointZoom: number, destinationOnly: boolean): GlobeFit => {
    const {
      point: [x, y]
    } = projectPoint(destination, { cx: 0, cy: 0, r: radius * pointZoom, rotation: pointRotation })
    return { rotation: pointRotation, zoom: pointZoom, cx: cx - x, cy: cy - y, destinationOnly }
  }
  const arc = b ? prepareArc(a, b) : null
  if (!arc || !b || radius <= 0) return pointFit(zoom, false)

  const rotation = rotationFor(greatCircleMidpoint(a, b))
  const unitFrame = { cx: 0, cy: 0, r: 1, rotation }
  const points = projectArc(arc, unitFrame).flat()
  const [start, end] = [projectPoint(a, unitFrame), projectPoint(b, unitFrame)]
  if (points.length !== arc.points.length || !isVisible(start.z) || !isVisible(end.z)) {
    return pointFit(zoom, true)
  }

  // Leave room to anchor each endpoint label to either side of its dot.
  const labelMargin = 48
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const fitZoom = Math.min(
    zoom,
    MAX_ZOOM,
    (bounds.right - bounds.left - 2 * labelMargin) / ((maxX - minX) * radius),
    (bounds.bottom - bounds.top - 2 * labelMargin) / ((maxY - minY) * radius)
  )
  if (fitZoom < MIN_ZOOM) {
    return pointFit(MIN_ZOOM, true)
  }
  return {
    rotation,
    zoom: fitZoom,
    destinationOnly: false,
    cx: cx - ((minX + maxX) / 2) * radius * fitZoom,
    cy: cy - ((minY + maxY) / 2) * radius * fitZoom
  }
}

/**
 * @param box The globe box.
 * @returns Home's glass panels in canvas coordinates.
 */
export function homeGlobeObstacles(box: HTMLElement): GlobeBounds[] {
  const page = box.closest('[data-home-globe-page]')
  if (!page) return []
  const canvas = box.getBoundingClientRect()
  return Array.from(page.querySelectorAll('[data-home-globe-panel]'), (panel) => {
    const rect = panel.getBoundingClientRect()
    return {
      left: rect.left - canvas.left - 4,
      right: rect.right - canvas.left + 4,
      top: rect.top - canvas.top - 4,
      bottom: rect.bottom - canvas.top + 4
    }
  })
}

/** The room a four-letter code takes beside its dot, and how finely the view is turned towards a covered airport. */
const CODE_WIDTH_PX = 40
const CLEARING_STEPS = 40

/**
 * @param point Where the current airport's dot is drawn.
 * @param bounds The part of the box that can be seen.
 * @param obstacles The glass panels over it.
 * @returns True when the whole ring shows and its code has somewhere to go.
 */
export function airportClear(
  [x, y]: ScreenPoint,
  bounds: GlobeBounds,
  obstacles: readonly GlobeBounds[]
): boolean {
  const ring = CURRENT_RING_PX + 1
  const box = { left: x - ring, top: y - ring, right: x + ring, bottom: y + ring }
  if (
    !insideGlobeBounds([box.left, box.top], bounds) ||
    !insideGlobeBounds([box.right, box.bottom], bounds)
  )
    return false
  const covered = obstacles.some(
    (other) =>
      box.left < other.right &&
      box.right > other.left &&
      box.top < other.bottom &&
      box.bottom > other.top
  )
  return !covered && placeLabel([x, y], CODE_WIDTH_PX, 1, bounds, obstacles) !== null
}

/**
 * The opening view, turned towards the current airport only as far as it takes to bring it out from behind the panels.
 *
 * @param opening The opening view.
 * @param current The current airport.
 * @param frame The globe's centre and radius.
 * @param bounds The part of the box that can be seen.
 * @param obstacles The glass panels over it.
 * @returns The rotation to draw: `opening` when the airport is already clear.
 */
export function clearingRotation(
  opening: GlobeRotation,
  current: LonLat,
  frame: { cx: number; cy: number; r: number },
  bounds: GlobeBounds,
  obstacles: readonly GlobeBounds[]
): GlobeRotation {
  const centred: GlobeRotation = [-current[0], -current[1]]
  for (let step = 0; step <= CLEARING_STEPS; step++) {
    const rotation = blendRotation(opening, centred, step / CLEARING_STEPS)
    const { point, z } = projectPoint(current, { ...frame, rotation })
    if (isVisible(z) && airportClear(point, bounds, obstacles)) return rotation
  }
  return opening
}
