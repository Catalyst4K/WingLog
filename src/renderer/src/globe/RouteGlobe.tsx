/**
 * The route globe (docs home-page.md, step 2, D3): every logbook route as an arc over a shaded globe, drawn with d3-geo on a canvas, with
 * no network needed. Drag turns it (the tilt fixed), scrolling zooms within limits, a double-click goes back to the opening view. Home
 * puts it behind its glass; `glass-lists.md` puts the same component behind Fleet, the Schedule and the Logbook, so it knows nothing of
 * any page: the page gives it the routes, the airports, the opening view and where it sits.
 */

import { useRedrawOnScreenChange } from './use-redraw-on-screen-change'
import { useEffect, useMemo, useRef } from 'react'
import { useDarkTheme } from '../flight-map/use-dark-theme'
import { drawGlobe, type DrawnAirport, type DrawnRoute } from './draw-globe'
import {
  dragRotation,
  prepareArc,
  projectPoint,
  rotationFor,
  weightBand,
  wheelZoom,
  type GlobeRotation,
  type LonLat
} from './globe-geometry'
import { globePalette } from './globe-palette'
import {
  clearGlobeBounds,
  type GlobeBounds,
  clearingRotation,
  fittingGlobeBounds,
  fitGlobe,
  homeGlobeObstacles,
  type GlobeFit
} from './globe-bounds'
import { LAND } from './globe-land'
import { FADE_MS, TURN_MS, easeOutCubic, turnAt } from './globe-turn'

/** A route on the globe: an airport pair, both directions as one, and how often it has been flown. */
export interface GlobeRoute {
  a: LonLat
  b: LonLat
  flights: number
  scheduled?: boolean
}

/** An airport on the globe: a dot, with its code beside it when `label` is set, ringed when it is the current location. */
export interface GlobeAirport {
  position: LonLat
  label: string | null
  isCurrent: boolean
  shared?: boolean
}

/** Where the globe sits in its box at the opening zoom: its centre and radius, in CSS pixels. */
export interface GlobeLayout {
  cx: number
  cy: number
  r: number
}

/** How far the pointer must move, in pixels, before a press counts as a drag (so a click doesn't fade a page's glass). */
const DRAG_THRESHOLD_PX = 3

interface GlobeView {
  rotation: GlobeRotation
  zoom: number
  centreOffset?: { x: number; y: number }
  destinationOnly?: boolean
}

/** The planned flight's arc stands a little higher than the routes, so it reads above them. */
const PLANNED_LIFT = 1.15

/**
 * The globe, filling its box.
 *
 * @param props The routes, the planned flight, the airports, where it opens, where it sits, its accessible name, and the drag
 *   callbacks a page uses to fade its glass.
 * @returns The element.
 */
export function RouteGlobe(props: {
  routes: readonly GlobeRoute[]
  /** The flight planned or under way, drawn as a dashed magenta arc; null for none. */
  planned: { a: LonLat; b: LonLat } | null
  /** One route drawn bold over the others (the flight a list rests on); null or absent for none. */
  highlight?: { a: LonLat; b: LonLat } | null
  /** True when that route is a scheduled one, drawn in the plan's magenta. */
  highlightScheduled?: boolean
  airports: readonly GlobeAirport[]
  /** Where the view looks at the start, and after a double-click. */
  openingCentre: LonLat
  /** Where the globe sits for a box of the given size, in CSS pixels. */
  layout: (width: number, height: number) => GlobeLayout
  /** What the globe shows, for assistive technology. */
  label: string
  /** True where the wheel must scroll the page: then only Ctrl with the wheel (a trackpad pinch) zooms. */
  zoomNeedsCtrl?: boolean
  /**
   * A place to turn to (a list's row at rest, `glass-lists.md`): the globe turns to it, or fades to it for a person who asked for reduced
   * motion. A new object turns again, even to the same place. Null or absent turns nothing.
   */
  turnTo?: { centre: LonLat } | null
  /** Fit the selected route or airport in the uncovered part of a list page. */
  fitSelection?: boolean
  routeCaption?: string
  quietRoutes?: boolean
  /** Called when a drag starts and when it ends. */
  onDragStart?: () => void
  onDragEnd?: () => void
  /** Called when the pilot moves the view themselves (a drag, or the double-click back to the opening view); a zoom keeps the centre. */
  onMovedByHand?: () => void
  className?: string
}): React.JSX.Element {
  const boxRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dark = useDarkTheme()
  const [openingLon, openingLat] = props.openingCentre
  const view = useRef<GlobeView>({ rotation: rotationFor(props.openingCentre), zoom: 1 })

  const routes = useMemo<DrawnRoute[]>(
    () =>
      props.routes.flatMap((route) => {
        const arc = prepareArc(route.a, route.b)
        return arc ? [{ arc, band: weightBand(route.flights), scheduled: route.scheduled }] : []
      }),
    [props.routes]
  )
  const planned = useMemo(
    () => (props.planned ? prepareArc(props.planned.a, props.planned.b, PLANNED_LIFT) : null),
    [props.planned]
  )
  const highlightA = props.highlight?.a
  const highlightB = props.highlight?.b
  const highlight = useMemo(
    () => (highlightA && highlightB ? prepareArc(highlightA, highlightB) : null),
    [highlightA, highlightB]
  )
  const airports = props.airports as readonly DrawnAirport[]

  // Everything a frame reads, kept current for the drawing, which runs outside React's renders.
  const latest = useRef({
    routes,
    planned,
    highlight,
    airports,
    dark,
    layout: props.layout,
    openingLon,
    openingLat,
    quietRoutes: props.quietRoutes,
    highlightScheduled: props.highlightScheduled
  })
  useEffect(() => {
    latest.current = {
      routes,
      planned,
      highlight,
      airports,
      dark,
      layout: props.layout,
      openingLon,
      openingLat,
      quietRoutes: props.quietRoutes,
      highlightScheduled: props.highlightScheduled
    }
  })

  // True once the pilot (or a list's row) has turned or zoomed the globe: the opening view is theirs from then on.
  const moved = useRef(false)

  // One frame at a time: a request while one is waiting changes nothing, since the frame reads everything when it is drawn.
  const frame = useRef<{ waiting: boolean; id: number }>({ waiting: false, id: 0 })
  const requestDraw = useRef(() => {})
  useEffect(() => {
    // The same object for the component's life, never a rendered node.
    const waiting = frame.current
    requestDraw.current = () => {
      if (waiting.waiting) return
      waiting.waiting = true
      waiting.id = requestAnimationFrame(() => {
        waiting.waiting = false
        if (!moved.current) view.current = clearOfPanels(boxRef.current, view.current, latest.current)
        paint(canvasRef.current, boxRef.current, view.current, latest.current)
      })
    }
    return () => {
      if (waiting.waiting) cancelAnimationFrame(waiting.id)
      waiting.waiting = false
      requestDraw.current = () => {}
    }
  }, [])

  useRedrawOnScreenChange(requestDraw)

  // A new opening view (the data arriving) starts from it, unless the user has already turned or zoomed the globe: a sync that moves
  // the logbook's middle mustn't take the view from them. Anything else that changes is just drawn again.
  // The zoom the pilot chose: a long route may be fitted smaller, and the next row starts from this again.
  const chosenZoom = useRef(1)
  useEffect(() => {
    if (moved.current) return
    view.current = { rotation: rotationFor([openingLon, openingLat]), zoom: 1 }
    requestDraw.current()
  }, [openingLon, openingLat])
  useEffect(
    () => requestDraw.current(),
    [routes, planned, highlight, airports, dark, props.layout, props.quietRoutes, props.highlightScheduled]
  )

  // A turn to a place a page asked for: from the view as it is now (so a second turn mid-way bends from there), over 450 ms, easing out;
  // with reduced motion, no turning, a 120 ms crossfade instead. A drag or a wheel turn takes over from it.
  const cancelTurn = useRef(() => {})
  const refit = useRef<(() => void) | null>(null)
  const selected = props.turnTo
  const [fromLon, fromLat] = highlightA ?? []
  const [toLon, toLat] = highlightB ?? []
  const fitSelection = props.fitSelection
  useEffect(() => {
    if (!selected) return undefined
    moved.current = true
    const start = view.current
    const target = (): GlobeView => {
      const box = boxRef.current
      if (!fitSelection || !box?.clientWidth || !box.clientHeight) {
        return { rotation: rotationFor(selected.centre), zoom: chosenZoom.current }
      }
      const layout = latest.current.layout(box.clientWidth, box.clientHeight)
      const from: LonLat =
        fromLon !== undefined && fromLat !== undefined ? [fromLon, fromLat] : selected.centre
      const to: LonLat | undefined = toLon !== undefined && toLat !== undefined ? [toLon, toLat] : undefined
      const fitted = fitGlobe(fittingGlobeBounds(box), layout.r, chosenZoom.current, from, to)
      return fittedView(fitted, layout)
    }
    const finish = (): void => {
      view.current = target()
      requestDraw.current()
    }
    return animateSelection(canvasRef.current, start, target, finish, {
      view,
      cancelTurn,
      refit,
      requestDraw
    })
  }, [selected, fitSelection, fromLon, fromLat, toLon, toLat])

  useCanvasSize(boxRef, canvasRef, () => {
    refit.current?.()
    requestDraw.current()
  })
  useWheelZoom(canvasRef, (event) => {
    if (props.zoomNeedsCtrl && !event.ctrlKey) return
    event.preventDefault()
    cancelTurn.current()
    refit.current = null
    props.onMovedByHand?.()
    moved.current = true
    chosenZoom.current = wheelZoom(view.current.zoom, event.deltaY)
    view.current = { ...view.current, zoom: chosenZoom.current, destinationOnly: false }
    requestDraw.current()
  })
  const drag = useGlobeDrag({
    radius: () => currentRadius(boxRef.current, props.layout, view.current.zoom),
    rotation: () => view.current.rotation,
    onTurn: (rotation) => {
      cancelTurn.current()
      refit.current = null
      moved.current = true
      props.onMovedByHand?.()
      view.current = { ...view.current, rotation, destinationOnly: false }
      requestDraw.current()
    },
    onDragStart: props.onDragStart,
    onDragEnd: props.onDragEnd
  })

  return (
    <div ref={boxRef} className={props.className ?? 'absolute inset-0'}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={props.label}
        data-testid="route-globe"
        data-highlight={props.highlight ? 'true' : 'false'}
        className="peer block size-full cursor-grab touch-none active:cursor-grabbing"
        {...drag}
        onDoubleClick={() => {
          props.onMovedByHand?.()
          cancelTurn.current()
          refit.current = null
          moved.current = false
          chosenZoom.current = 1
          view.current = { rotation: rotationFor([openingLon, openingLat]), zoom: 1 }
          requestDraw.current()
        }}
      />
      {props.routeCaption && (
        <span className="glass-panel pointer-events-none absolute top-(--globe-caption-top) right-[var(--list-inset,1rem)] hidden max-w-[calc(100%-2rem)] px-2 py-1 font-mono text-sm peer-data-[destination-only=true]:block">
          {props.routeCaption}
        </span>
      )}
    </div>
  )
}

/**
 * @param fit The fitted view.
 * @param layout The globe's ordinary layout.
 * @returns The view, with offsets relative to the current layout.
 */
function fittedView(fit: GlobeFit, layout: GlobeLayout): GlobeView {
  return {
    rotation: fit.rotation,
    zoom: fit.zoom,
    destinationOnly: fit.destinationOnly,
    centreOffset: { x: fit.cx - layout.cx, y: fit.cy - layout.cy }
  }
}

/**
 * @param canvas The canvas used for the reduced-motion fade.
 * @param start The view when the turn begins.
 * @param target Computes the framed destination.
 * @param finish Draws the final view and supports later resizes.
 * @param refs The drawing, cancellation and resize refs.
 * @returns Cleanup for the animation.
 */
function animateSelection(
  canvas: HTMLCanvasElement | null,
  start: GlobeView,
  target: () => GlobeView,
  finish: () => void,
  refs: {
    view: React.RefObject<GlobeView>
    cancelTurn: React.RefObject<() => void>
    refit: React.RefObject<(() => void) | null>
    requestDraw: React.RefObject<() => void>
  }
): () => void {
  const settle = (): void => {
    finish()
    refs.refit.current = finish
  }
  if (prefersReducedMotion()) {
    settle()
    canvas?.animate?.([{ opacity: 0 }, { opacity: 1 }], FADE_MS)
    return () => {
      refs.refit.current = null
    }
  }
  const end = target()
  const startMs = performance.now()
  const turn = { from: start.rotation, to: end.rotation, startMs }
  let id = 0
  let stopped = false
  const step = (): void => {
    if (stopped) return
    const now = performance.now()
    const { rotation, done } = turnAt(turn, now)
    if (done) {
      settle()
      return
    }
    const progress = easeOutCubic((now - startMs) / TURN_MS)
    const offset = (axis: 'x' | 'y'): number => {
      const from = start.centreOffset?.[axis] ?? 0
      return from + ((end.centreOffset?.[axis] ?? 0) - from) * progress
    }
    refs.view.current = {
      rotation,
      zoom: start.zoom + (end.zoom - start.zoom) * progress,
      centreOffset: { x: offset('x'), y: offset('y') }
    }
    refs.requestDraw.current()
    id = requestAnimationFrame(step)
  }
  const stop = (): void => {
    stopped = true
    cancelAnimationFrame(id)
    refs.refit.current = null
  }
  id = requestAnimationFrame(step)
  refs.cancelTurn.current = stop
  return stop
}

/**
 * @returns Whether the person has asked their system for reduced motion.
 */
function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * The opening view, adjusted so no glass panel covers the current airport (Home only: the list pages have no such panels). Worked out from
 * the opening view each time, so a wider window goes back to it.
 *
 * @param box The globe's box, if mounted.
 * @param view The view so far.
 * @param latest The airports, the layout and the opening view.
 * @param latest.airports The airports.
 * @param latest.layout Where the globe sits.
 * @param latest.openingLon The opening view's longitude.
 * @param latest.openingLat Its latitude.
 * @returns The view to draw.
 */
function clearOfPanels(
  box: HTMLDivElement | null,
  view: GlobeView,
  latest: {
    airports: readonly DrawnAirport[]
    layout: (width: number, height: number) => GlobeLayout
    openingLon: number
    openingLat: number
  }
): GlobeView {
  const current = latest.airports.find((airport) => airport.isCurrent)
  if (!box || !current) return view
  const obstacles = homeGlobeObstacles(box)
  if (obstacles.length === 0) return view
  const rotation = clearingRotation(
    rotationFor([latest.openingLon, latest.openingLat]),
    current.position,
    latest.layout(box.clientWidth, box.clientHeight),
    clearGlobeBounds(box),
    obstacles
  )
  return { ...view, rotation }
}

/**
 * Draws the globe on the canvas as it is now: sized to its box and the device pixel ratio.
 *
 * @param canvas The canvas, if mounted.
 * @param box Its box, if mounted.
 * @param view The rotation and zoom.
 * @param latest The routes, the planned arc, the airports, the theme and the layout.
 * @param latest.routes The routes, prepared.
 * @param latest.planned The planned arc, prepared.
 * @param latest.highlight The highlighted route, prepared.
 * @param latest.highlightScheduled Whether that route is a scheduled one.
 * @param latest.airports The airports.
 * @param latest.dark Whether the dark theme is on.
 * @param latest.layout Where the globe sits.
 */
function paint(
  canvas: HTMLCanvasElement | null,
  box: HTMLDivElement | null,
  view: GlobeView,
  latest: {
    routes: readonly DrawnRoute[]
    planned: DrawnRoute['arc'] | null
    highlight: DrawnRoute['arc'] | null
    airports: readonly DrawnAirport[]
    dark: boolean
    quietRoutes?: boolean
    highlightScheduled?: boolean
    layout: (width: number, height: number) => GlobeLayout
  }
): void {
  if (!canvas || !box) return
  // The view as drawn, for the end-to-end tests to watch a turn (a canvas shows nothing else they can read).
  canvas.dataset.destinationOnly = String(view.destinationOnly ?? false)
  canvas.dataset.view = view.rotation.map((n) => n.toFixed(1)).join(' ')
  canvas.dataset.zoom = view.zoom.toFixed(2)
  const width = box.clientWidth
  const height = box.clientHeight
  const ratio = window.devicePixelRatio || 1
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  const { cx, cy, r } = latest.layout(width, height)
  const frame = {
    cx: cx + (view.centreOffset?.x ?? 0),
    cy: cy + (view.centreOffset?.y ?? 0),
    r: r * view.zoom,
    rotation: view.rotation
  }
  markCurrent(canvas, latest.airports, frame)
  const labelBounds = clearGlobeBounds(box)
  if (view.destinationOnly) box.style.setProperty('--globe-caption-top', `${labelBounds.top}px`)
  const currentLabel = drawGlobe(
    ctx,
    { width, height },
    {
      frame,
      labelBounds,
      labelObstacles: homeGlobeObstacles(box),
      quietRoutes: latest.quietRoutes,
      destinationOnly: view.destinationOnly,
      land: LAND,
      routes: latest.routes,
      planned: latest.planned,
      highlight: latest.highlight,
      highlightScheduled: latest.highlightScheduled,
      airports: latest.airports
    },
    globePalette(latest.dark)
  )
  noteCurrentLabel(canvas, currentLabel)
}

/**
 * Notes where the current airport is drawn, for the end-to-end tests.
 *
 * @param canvas The canvas.
 * @param airports The airports.
 * @param frame The globe's centre, radius and rotation.
 */
function markCurrent(
  canvas: HTMLCanvasElement,
  airports: readonly DrawnAirport[],
  frame: Parameters<typeof projectPoint>[1]
): void {
  const current = airports.find((airport) => airport.isCurrent)
  if (!current) return
  const { point } = projectPoint(current.position, frame)
  canvas.dataset.current = point.map((n) => n.toFixed(1)).join(' ')
}

/**
 * Notes where the current airport's code was written, for the end-to-end tests.
 *
 * @param canvas The canvas.
 * @param label Its box, or null when it wasn't written.
 */
function noteCurrentLabel(canvas: HTMLCanvasElement, label: GlobeBounds | null): void {
  canvas.dataset.currentLabel = label ? [label.left, label.top, label.right, label.bottom].join(' ') : ''
}

/**
 * The globe's radius on screen now.
 *
 * @param box The globe's box, if mounted.
 * @param layout Where the globe sits.
 * @param zoom The zoom.
 * @returns The radius, in pixels.
 */
function currentRadius(
  box: HTMLDivElement | null,
  layout: (width: number, height: number) => GlobeLayout,
  zoom: number
): number {
  if (!box) return 1
  return layout(box.clientWidth, box.clientHeight).r * zoom
}

/**
 * Draws again whenever the globe's box changes size.
 *
 * @param boxRef The box.
 * @param canvasRef The canvas in it.
 * @param onResize Draws the globe again.
 */
function useCanvasSize(
  boxRef: React.RefObject<HTMLDivElement | null>,
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  onResize: () => void
): void {
  const latest = useRef(onResize)
  useEffect(() => {
    latest.current = onResize
  })
  useEffect(() => {
    const box = boxRef.current
    if (!box || !canvasRef.current) return undefined
    latest.current()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => latest.current())
    observer.observe(box)
    // Home's panels cover part of the globe, and one can grow after it is drawn (the next flight arriving).
    box
      .closest('[data-home-globe-page]')
      ?.querySelectorAll('[data-home-globe-panel]')
      .forEach((panel) => observer.observe(panel))
    return () => observer.disconnect()
  }, [boxRef, canvasRef])
}

/**
 * Zooms on a scroll over the canvas. Listened for directly, not through React, whose wheel listener can't stop the page scrolling too.
 *
 * @param canvasRef The canvas.
 * @param onZoom Called with each wheel event, to zoom (and stop the page scrolling) or to let it scroll.
 */
function useWheelZoom(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  onZoom: (event: WheelEvent) => void
): void {
  const latest = useRef(onZoom)
  useEffect(() => {
    latest.current = onZoom
  })
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const onWheel = (event: WheelEvent): void => latest.current(event)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [canvasRef])
}

/**
 * Turning the globe by dragging it. A press becomes a drag once the pointer has moved a few pixels; the drag callbacks fire then and when
 * it is let go.
 *
 * @param options The globe's radius and rotation now, what to do with a new rotation, and the drag callbacks.
 * @param options.radius The radius on screen now, in pixels.
 * @param options.rotation The rotation now.
 * @param options.onTurn Takes the new rotation.
 * @param options.onDragStart Called when a drag starts.
 * @param options.onDragEnd Called when it ends.
 * @returns The pointer handlers for the canvas.
 */
function useGlobeDrag(options: {
  radius: () => number
  rotation: () => GlobeRotation
  onTurn: (rotation: GlobeRotation) => void
  onDragStart?: () => void
  onDragEnd?: () => void
}): Pick<
  React.CanvasHTMLAttributes<HTMLCanvasElement>,
  'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel'
> {
  const press = useRef<{ id: number; x: number; y: number; dragging: boolean } | null>(null)
  const end = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    const current = press.current
    if (!current || current.id !== event.pointerId) return
    press.current = null
    if (current.dragging) options.onDragEnd?.()
  }
  return {
    onPointerDown: (event) => {
      if (event.button !== 0) return
      press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false }
      event.currentTarget.setPointerCapture?.(event.pointerId)
    },
    onPointerMove: (event) => {
      const current = press.current
      if (!current || current.id !== event.pointerId) return
      const dx = event.clientX - current.x
      const dy = event.clientY - current.y
      if (!current.dragging) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
        current.dragging = true
        options.onDragStart?.()
      }
      options.onTurn(dragRotation(options.rotation(), dx, dy, options.radius()))
      current.x = event.clientX
      current.y = event.clientY
    },
    onPointerUp: end,
    onPointerCancel: end
  }
}
