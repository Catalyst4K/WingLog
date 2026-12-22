import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetLazyValues } from '@shared/lazy'
import { resetUiMemory } from './ui-memory'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SimTelemetry, TrackPoint } from '@shared/ipc'
import type { TaxiRoute } from '@shared/live'
import type { Waypoint } from '@shared/route'
import i18n from './i18n'
import type { FlightMapProps } from './FlightMap'
import { lineToDraw } from './use-taxi-route-highlight'

/**
 * The named layer's row in the PC map's Layers panel, opening the panel first if it is closed (glass-map-pages.md step 1).
 *
 * @param name The layer's name, as the row says it.
 * @returns The row.
 */
async function layerRow(name: string): Promise<HTMLElement> {
  const open = screen.queryByRole('switch', { name })
  if (open) return open
  await userEvent.click(screen.getByRole('button', { name: 'Layers' }))
  return screen.findByRole('switch', { name })
}

/**
 * Switches the named layer to its other state.
 *
 * @param name The layer's name.
 */
async function toggleLayer(name: string): Promise<void> {
  await userEvent.click(await layerRow(name))
}

/** The mocked maplibre-gl Map's real shape — deliberately not the real library's own `Map`
 *  type, which has none of the extra test surface (sources/layers/handlers,
 *  fireStyleLoad) this fake exposes for assertions. */
interface FakeMapInstance {
  controls: { opts?: { unit?: string } }[]
  addControl: ReturnType<typeof vi.fn>
  removeControl: ReturnType<typeof vi.fn>
  getLayer: (id: string) => unknown
  styleLayers: unknown[]
  getStyle: ReturnType<typeof vi.fn>
  setLayerZoomRange: ReturnType<typeof vi.fn>
  setPaintProperty: ReturnType<typeof vi.fn>
  container: HTMLElement
  style: string
  center: unknown
  zoom: number
  handlers: Record<string, ((e?: { originalEvent?: unknown }) => void)[]>
  sources: Record<string, { setData: ReturnType<typeof vi.fn> }>
  layers: Record<
    string,
    { paint?: Record<string, unknown>; layout?: Record<string, unknown>; filter?: unknown }
  >
  setFilter: ReturnType<typeof vi.fn>
  dragPan: { enable: ReturnType<typeof vi.fn>; disable: ReturnType<typeof vi.fn> }
  keyboard: {
    enable: ReturnType<typeof vi.fn>
    disable: ReturnType<typeof vi.fn>
    disableRotation: ReturnType<typeof vi.fn>
  }
  scrollZoom: { enable: ReturnType<typeof vi.fn>; disable: ReturnType<typeof vi.fn> }
  touchZoomRotate: {
    enable: ReturnType<typeof vi.fn>
    disable: ReturnType<typeof vi.fn>
    disableRotation: ReturnType<typeof vi.fn>
  }
  doubleClickZoom: { enable: ReturnType<typeof vi.fn>; disable: ReturnType<typeof vi.fn> }
  fitBounds: ReturnType<typeof vi.fn>
  jumpTo: ReturnType<typeof vi.fn>
  easeTo: ReturnType<typeof vi.fn>
  zoomIn: ReturnType<typeof vi.fn>
  zoomOut: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
  setLayoutProperty: ReturnType<typeof vi.fn>
  once: ReturnType<typeof vi.fn>
  getCenter(): { toArray: () => [number, number] }
  getZoom(): number
  fireStyleLoad(): void
}

interface FakeMarkerInstance {
  setLngLat: ReturnType<typeof vi.fn>
  getLngLat(): { lng: number; lat: number }
  setRotation: ReturnType<typeof vi.fn>
  addTo: ReturnType<typeof vi.fn>
  getElement(): HTMLElement
  remove(): this
}

// FlightMap renders a real maplibre-gl map, which needs a real canvas/WebGL context that
// jsdom doesn't provide (docs/plans/test-coverage.md's open question for this file). The
// approach taken here — per the plan's own suggested carve-out — is to mock 'maplibre-gl'
// with a minimal fake Map/Marker whose surface matches exactly what FlightMap.tsx calls
// (on/off/addSource/addLayer/getSource/setLayoutProperty/fitBounds/jumpTo/easeTo/zoom
// in/out/remove, plus the dragPan/keyboard/scrollZoom/touchZoomRotate/doubleClickZoom
// handler objects mapInteraction's effect drives), so the component can mount for real in
// jsdom and every branch of its effects can be exercised and asserted on. The remaining
// maplibre-gl internals (real tile fetching, WebGL rendering, worker startup) are exactly
// the part that would need a real browser to test, and add no business logic of their own
// to verify — the fake Map's `container` is the *real* container div FlightMap renders, so
// Marker.addTo/.remove faithfully reflect real DOM attachment (`.isConnected`), matching
// production behavior for the branches that check it.
//
// The module-level `liveCameraState`/`workerReady` singletons in FlightMap.tsx are meant to
// survive a real remount (that's their whole purpose - see the file's own comment) but that
// makes them leak between *tests* in this file unless each test gets a fresh module
// instance. `vi.resetModules()` + a dynamic import per test gives every test its own fresh
// copy of both, and a fresh instance of this maplibre-gl mock (whose factory re-runs on
// every fresh import), so no test's map interactions can affect another's.
vi.mock('maplibre-gl', () => {
  class FakeSource {
    setData = vi.fn().mockResolvedValue(undefined)
  }

  class FakeLngLatBounds {
    constructor(
      public sw: unknown,
      public ne: unknown
    ) {}
    extend(): this {
      return this
    }
  }

  const markerInstances: FakeMarker[] = []

  class FakeMarker {
    private el: HTMLElement
    constructor(opts: { element: HTMLElement }) {
      this.el = opts.element
      markerInstances.push(this)
    }
    private at = { lng: 0, lat: 0 }
    setLngLat = vi.fn((coords: [number, number]) => {
      this.at = { lng: coords[0], lat: coords[1] }
    })
    getLngLat(): { lng: number; lat: number } {
      return this.at
    }
    setRotation = vi.fn()
    getElement(): HTMLElement {
      return this.el
    }
    addTo = vi.fn((map: FakeMap): this => {
      map.container.appendChild(this.el)
      return this
    })
    remove(): this {
      this.el.remove()
      return this
    }
  }

  const instances: FakeMap[] = []

  class FakeMap {
    container: HTMLElement
    style: string
    center: unknown
    zoom: number
    handlers: Record<string, ((e?: { originalEvent?: unknown }) => void)[]> = {}
    sources: Record<string, FakeSource> = {}
    layers: Record<
      string,
      { paint?: Record<string, unknown>; layout?: Record<string, unknown>; filter?: unknown }
    > = {}
    dragPan = { enable: vi.fn(), disable: vi.fn() }
    keyboard = { enable: vi.fn(), disable: vi.fn(), disableRotation: vi.fn() }
    // .disable() before .enable() forces MapLibre's own handlers to actually re-apply
    // options that would otherwise no-op while already enabled (map-controls.md,
    // live-verification entry) — both real methods, not just.enable, so the
    // fake must expose both.
    scrollZoom = { enable: vi.fn(), disable: vi.fn() }
    touchZoomRotate = { enable: vi.fn(), disable: vi.fn(), disableRotation: vi.fn() }
    doubleClickZoom = { enable: vi.fn(), disable: vi.fn() }
    fitBounds = vi.fn()
    jumpTo = vi.fn()
    easeTo = vi.fn()
    zoomIn = vi.fn()
    zoomOut = vi.fn()
    remove = vi.fn()
    images = new Set<string>()
    hasImage = (id: string): boolean => this.images.has(id)
    addImage = vi.fn((id: string) => {
      this.images.add(id)
    })
    setLayoutProperty = vi.fn()
    setFilter = vi.fn((id: string, filter: unknown) => {
      if (this.layers[id]) this.layers[id]!.filter = filter
    })
    controls: unknown[] = []
    addControl = vi.fn((control: unknown) => {
      this.controls.push(control)
    })
    removeControl = vi.fn((control: unknown) => {
      this.controls = this.controls.filter((c) => c !== control)
    })
    getLayer(id: string): unknown {
      return this.layers[id]
    }
    // The hosted base style's own layers (map-labels.ts reads these on every style.load).
    styleLayers: unknown[] = []
    getStyle = vi.fn(() => ({ layers: this.styleLayers }))
    setLayerZoomRange = vi.fn()
    setPaintProperty = vi.fn()

    constructor(options: { container: HTMLElement; style: string; center: unknown; zoom: number }) {
      this.container = options.container
      this.style = options.style
      this.center = options.center
      this.zoom = options.zoom
      instances.push(this)
    }
    on(event: string, cb: () => void): void {
      ;(this.handlers[event] ??= []).push(cb)
    }
    once = vi.fn((event: string, cb: () => void): void => {
      ;(this.handlers[event] ??= []).push(cb)
    })
    off(): void {}
    addSource(id: string): void {
      this.sources[id] = new FakeSource()
    }
    addLayer(def: {
      id: string
      paint?: Record<string, unknown>
      layout?: Record<string, unknown>
      filter?: unknown
    }): void {
      this.layers[def.id] = def
    }
    getSource(id: string): FakeSource | undefined {
      return this.sources[id]
    }
    getCenter(): { toArray: () => [number, number] } {
      return { toArray: () => [0, 0] }
    }
    getZoom(): number {
      return this.zoom
    }
    fireStyleLoad(): void {
      this.handlers['style.load']?.forEach((cb) => cb())
    }
  }

  return {
    Map: FakeMap,
    Marker: FakeMarker,
    LngLatBounds: FakeLngLatBounds,
    GeoJSONSource: class {},
    ScaleControl: class {
      constructor(public opts?: { unit?: string }) {}
    },
    setWorkerUrl: vi.fn(),
    __instances: instances,
    __markerInstances: markerInstances
  }
})

const ROUTE_SOURCE_ID = 'planned-route'
const ROUTE_APPROXIMATE_LAYER_ID = 'planned-route-approximate'
const TRAIL_SOURCE_ID = 'breadcrumb-trail'
const TRAIL_TIP_SOURCE_ID = 'breadcrumb-trail-tip'
const WAYPOINT_SOURCE_ID = 'planned-waypoints'
// fitBoundsTo's zoom for a lone coordinate.
const SINGLE_POINT_ZOOM = 12
const FOLLOW_ZOOM_GROUND = 15
// point()'s default 1,000 m is below 10,000 ft: the lowest airborne band (follow-zoom.ts).
const FOLLOW_ZOOM_LOW = 11

function point(overrides: Partial<TrackPoint> = {}): TrackPoint {
  return {
    id: 1,
    flightId: 1,
    tsUtc: '2026-01-01T00:00:00.000Z',
    latitude: 51,
    longitude: -0.5,
    altitudeM: 1000,
    pressureAltitudeM: null,
    altitudeAglM: 1000,
    indicatedAirspeedMs: 100,
    machSpeed: 0.3,
    groundSpeedMs: 110,
    verticalSpeedMs: 0,
    headingTrueDeg: 90,
    pitchDeg: 0,
    bankDeg: 0,
    phase: 'cruise',
    onGround: false,
    fuelKg: 1000,
    gForce: 1,
    windSpeedMs: 0,
    windDirectionDeg: 0,
    resumeSegment: 0,
    simRate: 1,
    excludedReason: null,
    ...overrides
  }
}

const WAYPOINT: Waypoint = { ident: 'ABC', lon: -0.5, lat: 51, altitudeFt: 5000, segment: 'enroute' }

// Fresh module graph per test (see the vi.mock comment above) — dynamic import both the
// component and the mocked maplibre-gl module so every test gets its own liveCameraState/
// workerReady singletons and its own __instances array.
async function loadFlightMap(): Promise<{
  FlightMap: typeof import('./FlightMap').FlightMap
  instances: FakeMapInstance[]
  markerInstances: FakeMarkerInstance[]
}> {
  // Fresh module graph every call (not just every test) — some tests call renderReady more
  // than once to compare two independent mounts (e.g. light vs dark theme), and each of
  // those needs its own liveCameraState/workerReady singletons.
  resetUiMemory()
  resetLazyValues()
  const mod = await import('./FlightMap')
  const maplibre = (await import('maplibre-gl')) as unknown as {
    __instances: FakeMapInstance[]
    __markerInstances: FakeMarkerInstance[]
  }
  // vi.resetModules() does not re-invoke this vi.mock factory in practice (confirmed live:
  // without this, __instances keeps accumulating every FakeMap ever constructed across the
  // whole file, not just this call) — clear it explicitly rather than relying on a fresh
  // array, so `instances` always starts empty for this call regardless.
  maplibre.__instances.length = 0
  maplibre.__markerInstances.length = 0
  return {
    FlightMap: mod.FlightMap,
    instances: maplibre.__instances,
    markerInstances: maplibre.__markerInstances
  }
}

/** Renders FlightMap, waits for the (mocked) map to be constructed, then fires
 *  'style.load' — the point at which the real component adds every source/layer and flips
 *  mapReady, matching maplibre-gl's own event (see FlightMap.tsx's comment on why
 *  'style.load' rather than 'load' is used). */
async function renderReady(
  props: FlightMapProps
): ReturnType<typeof loadFlightMap> extends Promise<infer T>
  ? Promise<T & { map: FakeMapInstance; rerender: (props: FlightMapProps) => void }>
  : never {
  const { FlightMap, instances, markerInstances } = await loadFlightMap()
  const { rerender } = render(<FlightMap {...props} />)
  await waitFor(() => expect(instances.length).toBe(1))
  const map = instances[0]
  await act(async () => {
    map.fireStyleLoad()
  })
  return {
    FlightMap,
    instances,
    markerInstances,
    map,
    rerender: (next: FlightMapProps) => rerender(<FlightMap {...next} />)
  } as never
}

beforeEach(() => {
  resetUiMemory()
  resetLazyValues()
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ blob: () => Promise.resolve(new Blob()) } as unknown as Response)
  )
  // The real animation loop (FlightMap.tsx's live-mode marker interpolation) schedules
  // requestAnimationFrame recursively until `t` reaches 1 — jsdom has no real frame clock,
  // so a `now` far in the future collapses that to exactly one synchronous call with t
  // already saturated at 1, exercising the step function's body without an infinite loop
  // or needing to fake a real animation timeline.
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    cb(performance.now() + 1_000_000)
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = vi.fn(() => 'blob:mock')
    }
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.classList.remove('dark')
})

describe('FlightMap', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('renders its map controls and telemetry readout in the active i18next language, not a hardcoded English string', async () => {
    await i18n.changeLanguage('de')
    await renderReady({ route: [], trackPoints: [], live: true, telemetry: null })
    expect(screen.getByRole('button', { name: 'Zentrierung auf Flugzeug stoppen' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Vergrößern' })).toBeInTheDocument()
    expect(screen.getByText(/Geschwindigkeit: k\. A\./)).toBeInTheDocument()
  })

  it('constructs the map once the worker is ready and adds every source/layer on style.load', async () => {
    const { map } = await renderReady({ route: [], trackPoints: [], live: true })
    expect(Object.keys(map.sources)).toEqual(
      expect.arrayContaining([ROUTE_SOURCE_ID, TRAIL_SOURCE_ID, TRAIL_TIP_SOURCE_ID, WAYPOINT_SOURCE_ID])
    )
    expect(Object.keys(map.layers)).toEqual(
      expect.arrayContaining([
        ROUTE_SOURCE_ID,
        ROUTE_APPROXIMATE_LAYER_ID,
        TRAIL_SOURCE_ID,
        TRAIL_TIP_SOURCE_ID,
        `${WAYPOINT_SOURCE_ID}-fix`,
        `${WAYPOINT_SOURCE_ID}-label`,
        'aeroway-taxiway-label'
      ])
    )
  })

  it('registers a moveend listener only in live mode, to persist camera state across remounts', async () => {
    const live = await renderReady({ route: [], trackPoints: [], live: true })
    expect(live.map.handlers['moveend']?.length ?? 0).toBe(1)

    const notLive = await renderReady({ route: [], trackPoints: [], live: false })
    expect(notLive.map.handlers['moveend'] ?? []).toHaveLength(0)
  })

  it('records camera state on moveend, and keeps a zoom the user chose (no forced FOLLOW_ZOOM) for the first live track point', async () => {
    const live = await renderReady({ route: [], trackPoints: [], live: true })
    // A wheel/pinch zoom (originalEvent set), then the moveend that records the camera.
    live.map.handlers['zoomend']![0]!({ originalEvent: {} })
    expect(() => live.map.handlers['moveend']![0]!()).not.toThrow()

    // The first live track point arriving now sees the user's zoom (set just above, in this
    // same module instance) and keeps it, only re-centring.
    await act(async () => {
      live.rerender({ route: [], trackPoints: [point()], live: true })
    })
    expect(live.map.jumpTo).toHaveBeenCalledWith({ center: [point().longitude, point().latitude] })
  })

  describe('Track map memory and zoom (Callum, 2026-09-30)', () => {
    const ROUTE: [number, number][] = [
      [113.9, 22.3],
      [-112.0, 33.4]
    ]

    /** Renders, unmounts, and renders again with the same module instance — what switching
     *  away from Track and back actually does (App.tsx only mounts the active tab). */
    async function mountTwice(
      first: FlightMapProps,
      between: (map: FakeMapInstance) => void,
      second: FlightMapProps
    ): Promise<{ firstMap: FakeMapInstance; secondMap: FakeMapInstance }> {
      const { FlightMap, instances } = await loadFlightMap()
      const view = render(<FlightMap {...first} />)
      await waitFor(() => expect(instances.length).toBe(1))
      const firstMap = instances[0]!
      await act(async () => firstMap.fireStyleLoad())
      between(firstMap)
      view.unmount()
      render(<FlightMap {...second} />)
      await waitFor(() => expect(instances.length).toBe(2))
      const secondMap = instances[1]!
      await act(async () => secondMap.fireStyleLoad())
      return { firstMap, secondMap }
    }

    it('coming back to Track keeps the remembered view instead of re-fitting the same route', async () => {
      const props = { route: ROUTE, trackPoints: [], live: true }
      const { firstMap, secondMap } = await mountTwice(props, (map) => map.handlers['moveend']![0]!(), props)
      expect(firstMap.fitBounds).toHaveBeenCalledTimes(1)
      expect(secondMap.fitBounds).not.toHaveBeenCalled()
    })

    it("under a Logbook flight's sheet, frames the flight clear of what the page covers, and again only when that changes", async () => {
      const cover = { top: 0, right: 64, bottom: 340, left: 600 }
      const props = {
        route: ROUTE,
        trackPoints: [],
        live: false,
        page: true,
        sheet: { bottomPx: 300, cover }
      }
      const { map, rerender } = await renderReady(props)
      expect(map.fitBounds).toHaveBeenCalledTimes(1)
      expect(map.fitBounds.mock.calls[0]![1]).toMatchObject({
        padding: { top: 40, right: 104, bottom: 380, left: 640 }
      })
      // A new object with the same numbers frames nothing again; a new size does.
      rerender({ ...props, sheet: { bottomPx: 300, cover: { ...cover } } })
      expect(map.fitBounds).toHaveBeenCalledTimes(1)
      rerender({ ...props, sheet: { bottomPx: 200, cover: { ...cover, bottom: 240 } } })
      expect(map.fitBounds).toHaveBeenCalledTimes(2)
      expect(map.fitBounds.mock.calls[1]![1]).toMatchObject({ padding: { bottom: 280 } })
    })

    it('a genuinely new route is still fitted', async () => {
      const { secondMap } = await mountTwice(
        { route: ROUTE, trackPoints: [], live: true },
        (map) => map.handlers['moveend']![0]!(),
        { route: [ROUTE[0]!, [151.2, -33.9]], trackPoints: [], live: true }
      )
      expect(secondMap.fitBounds).toHaveBeenCalledTimes(1)
    })

    it('while following an aircraft, frames the aircraft rather than the whole route', async () => {
      const { map } = await renderReady({
        route: ROUTE,
        trackPoints: [point({ onGround: true })],
        live: true
      })
      expect(map.fitBounds).not.toHaveBeenCalled()
      expect(map.jumpTo).toHaveBeenCalledWith({ center: [-0.5, 51], zoom: FOLLOW_ZOOM_GROUND })
    })

    it("doesn't remember a zoom the map picked itself — the aircraft is framed at ground zoom, not the route overview (2026-10-02)", async () => {
      const { secondMap } = await mountTwice(
        { route: ROUTE, trackPoints: [], live: true },
        (map) => map.handlers['moveend']![0]!(), // the route fit's own moveend, no user zoom
        { route: ROUTE, trackPoints: [point({ onGround: true })], live: true }
      )
      expect(secondMap.jumpTo).toHaveBeenCalledWith({ center: [-0.5, 51], zoom: FOLLOW_ZOOM_GROUND })
    })

    it('keeps a zoom chosen with the zoom buttons across a tab switch', async () => {
      const user = userEvent.setup()
      const { FlightMap, instances } = await loadFlightMap()
      const view = render(<FlightMap route={[]} trackPoints={[]} live />)
      await waitFor(() => expect(instances.length).toBe(1))
      await act(async () => instances[0]!.fireStyleLoad())
      await user.click(screen.getByRole('button', { name: 'Zoom in' }))
      instances[0]!.handlers['moveend']![0]!()
      view.unmount()

      render(<FlightMap route={[]} trackPoints={[point({ onGround: true })]} live />)
      await waitFor(() => expect(instances.length).toBe(2))
      await act(async () => instances[1]!.fireStyleLoad())
      expect(instances[1]!.jumpTo).toHaveBeenCalledWith({ center: [-0.5, 51] })
    })

    it("doesn't frame the route while the flight's track is still loading — no flash before jumping to the aircraft (2026-10-02)", async () => {
      const { map, rerender } = await renderReady({
        route: ROUTE,
        trackPoints: [],
        live: true,
        trackLoading: true
      })
      expect(map.fitBounds).not.toHaveBeenCalled()

      await act(async () => {
        rerender({ route: ROUTE, trackPoints: [point({ onGround: true })], live: true, trackLoading: false })
      })
      expect(map.fitBounds).not.toHaveBeenCalled()
      expect(map.jumpTo).toHaveBeenCalledWith({ center: [-0.5, 51], zoom: FOLLOW_ZOOM_GROUND })
    })

    it('frames the route once loading finds no flight to follow', async () => {
      const { map, rerender } = await renderReady({
        route: ROUTE,
        trackPoints: [],
        live: true,
        trackLoading: true
      })
      await act(async () => {
        rerender({ route: ROUTE, trackPoints: [], live: true, trackLoading: false })
      })
      expect(map.fitBounds).toHaveBeenCalledTimes(1)
    })

    it('saves the camera where it actually is when leaving Track mid-pan, not the last finished move (2026-10-02)', async () => {
      const { secondMap } = await mountTwice(
        { route: ROUTE, trackPoints: [point()], live: true },
        (map) => {
          map.handlers['moveend']![0]!() // a finished move at [0, 0]…
          // …then an easeTo still in flight when the user switches tab.
          map.getCenter = () => ({ toArray: () => [113.5, 22.1] })
        },
        { route: ROUTE, trackPoints: [], live: true, trackLoading: true }
      )
      expect(secondMap.center).toEqual([113.5, 22.1])
    })

    describe('hidden until the aircraft is framed, so Track never shows a stale view then jumps (2026-10-02)', () => {
      const container = (map: FakeMapInstance): HTMLElement => map.container

      it('stays hidden while the flight loads, and appears once the tiles at the aircraft are drawn', async () => {
        const { map, rerender } = await renderReady({
          route: ROUTE,
          trackPoints: [],
          live: true,
          trackLoading: true
        })
        expect(container(map)).toHaveAttribute('data-framed', 'false')
        expect(container(map)).toHaveClass('opacity-0')

        await act(async () => {
          rerender({ route: ROUTE, trackPoints: [point()], live: true, trackLoading: false })
        })
        expect(map.jumpTo).toHaveBeenCalledWith({ center: [-0.5, 51], zoom: FOLLOW_ZOOM_LOW })
        expect(container(map)).toHaveAttribute('data-framed', 'false') // tiles still loading
        await act(async () => map.handlers['idle']!.forEach((cb) => cb()))
        expect(container(map)).toHaveAttribute('data-framed', 'true')
        expect(container(map)).not.toHaveClass('opacity-0')
      })

      it('shows straight away with no flight to follow, with follow off, and on the Logbook map', async () => {
        const noFlight = await renderReady({ route: ROUTE, trackPoints: [], live: true })
        expect(container(noFlight.map)).toHaveAttribute('data-framed', 'true')
        const logbook = await renderReady({ route: ROUTE, trackPoints: [point()], live: false })
        expect(container(logbook.map)).toHaveAttribute('data-framed', 'true')
      })

      it('never stays hidden for more than a moment if the aircraft never gets framed', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        try {
          const { map } = await renderReady({ route: ROUTE, trackPoints: [], live: true, trackLoading: true })
          expect(container(map)).toHaveAttribute('data-framed', 'false')
          await act(async () => {
            vi.advanceTimersByTime(1500)
          })
          expect(container(map)).toHaveAttribute('data-framed', 'true')
        } finally {
          vi.useRealTimers()
        }
      })
    })

    it('remembers "Center on aircraft" being switched off across a tab switch', async () => {
      const user = userEvent.setup()
      const { FlightMap, instances } = await loadFlightMap()
      const view = render(<FlightMap route={[]} trackPoints={[]} live />)
      await waitFor(() => expect(instances.length).toBe(1))
      await act(async () => instances[0]!.fireStyleLoad())
      await user.click(screen.getByRole('button', { name: 'Stop centering on aircraft' }))
      view.unmount()
      render(<FlightMap route={[]} trackPoints={[]} live />)
      expect(await screen.findByRole('button', { name: 'Center on aircraft' })).toHaveAttribute(
        'aria-pressed',
        'false'
      )
    })

    it('steps the zoom out by altitude band in the climb and back in on descent, once per band (2026-10-02)', async () => {
      // Real YBBN-VHHH levels: climb-out, through 10,000 ft, FL150, initial cruise FL380.
      const at = (id: number, ft: number): TrackPoint =>
        point({ id, altitudeM: ft * 0.3048, pressureAltitudeM: ft * 0.3048 })
      const climb = [at(1, 3_000)]
      const { map, rerender } = await renderReady({ route: [], trackPoints: climb, live: true })
      map.easeTo.mockClear()
      const zoomEases = (): unknown[] =>
        map.easeTo.mock.calls.map((c) => c[0]).filter((arg) => 'zoom' in (arg as object))

      async function fly(ft: number): Promise<void> {
        climb.push(at(climb.length + 1, ft))
        await act(async () => {
          rerender({ route: [], trackPoints: [...climb], live: true })
        })
      }

      await fly(8_000)
      await fly(10_300) // within 500 ft of the band edge: no change yet
      expect(zoomEases()).toEqual([])
      await fly(11_000)
      expect(zoomEases()).toEqual([{ zoom: 10, duration: 1000 }])
      await fly(15_000) // same band: a zoom the user set here is left alone
      await fly(38_000)
      expect(zoomEases()).toEqual([
        { zoom: 10, duration: 1000 },
        { zoom: 9, duration: 1000 }
      ])
      await fly(24_000) // descending below FL250 by more than the margin
      expect(zoomEases().at(-1)).toEqual({ zoom: 10, duration: 1000 })
    })

    it('zooms out at takeoff and back in at touchdown while following', async () => {
      const { map, rerender } = await renderReady({
        route: [],
        trackPoints: [point({ id: 1, onGround: true })],
        live: true
      })
      map.easeTo.mockClear()

      await act(async () => {
        rerender({
          route: [],
          trackPoints: [point({ id: 1, onGround: true }), point({ id: 2, onGround: false })],
          live: true
        })
      })
      expect(map.easeTo).toHaveBeenCalledWith({ zoom: FOLLOW_ZOOM_LOW, duration: 1000 })

      map.easeTo.mockClear()
      await act(async () => {
        rerender({
          route: [],
          trackPoints: [
            point({ id: 1, onGround: true }),
            point({ id: 2, onGround: false }),
            point({ id: 3, onGround: true })
          ],
          live: true
        })
      })
      expect(map.easeTo).toHaveBeenCalledWith({ zoom: FOLLOW_ZOOM_GROUND, duration: 1000 })
    })
  })

  it('uses the light style by default and the dark style when the document is in dark mode', async () => {
    const light = await renderReady({ route: [], trackPoints: [], live: false })
    expect(light.map.style).toBe('https://tiles.openfreemap.org/styles/positron')

    document.documentElement.classList.add('dark')
    const dark = await renderReady({ route: [], trackPoints: [], live: false })
    expect(dark.map.style).toBe('https://tiles.openfreemap.org/styles/dark')
    // Waypoint/taxiway label colors are picked once, alongside the style, from the same
    // dark flag — confirms the real-complaint fix (dark-on-dark label halos) is wired up.
    expect(dark.map.layers[`${WAYPOINT_SOURCE_ID}-label`].paint?.['text-color']).toBe('#bdb8ad')
    expect(dark.map.layers['aeroway-taxiway-label'].paint?.['text-color']).toBe('#a29e94')
    expect(light.map.layers[`${WAYPOINT_SOURCE_ID}-label`].paint?.['text-color']).toBe('#1c1b19')
  })

  it('draws the plan thin, dashed and magenta beneath a thick solid ink track, and the estimated stretches like the recorded ones', async () => {
    const { map } = await renderReady({ route: [], trackPoints: [], live: true })
    const plan = { 'line-color': '#b3146f', 'line-width': 1.5, 'line-dasharray': [6, 4] }
    expect(map.layers[ROUTE_SOURCE_ID].paint).toEqual(plan)
    expect(map.layers[ROUTE_APPROXIMATE_LAYER_ID].paint).toEqual(plan)
    const flown = { 'line-color': '#1c1b19', 'line-width': 3 }
    expect(map.layers[TRAIL_SOURCE_ID].paint).toEqual(flown)
    expect(map.layers[TRAIL_TIP_SOURCE_ID].paint).toEqual(flown)
    expect(map.layers['estimated-trail'].paint).toEqual(flown)
    // The plan is added first, so it lies beneath the track.
    const order = Object.keys(map.layers)
    expect(order.indexOf(ROUTE_SOURCE_ID)).toBeLessThan(order.indexOf(TRAIL_SOURCE_ID))
  })

  it('draws the fixes by shape and size alone: a triangle en route, a larger one for a procedure, a ring with a dot for an approach', async () => {
    const { map } = await renderReady({ route: [], trackPoints: [], live: true })
    const fixes = map.layers[`${WAYPOINT_SOURCE_ID}-fix`]
    expect(fixes.paint).toEqual({ 'icon-color': '#5e594f' })
    expect(fixes.layout?.['icon-image']).toEqual([
      'match',
      ['get', 'segment'],
      'sid',
      'fix-procedure',
      'star',
      'fix-procedure',
      'approach',
      'fix-approach',
      'fix-enroute'
    ])
  })

  describe('map language and declutter (docs/plans/map-language-and-declutter.md)', () => {
    const TWO_LINE = [
      'case',
      ['has', 'name:nonlatin'],
      ['concat', ['get', 'name:latin'], '\n', ['get', 'name:nonlatin']],
      ['get', 'name']
    ]
    const STYLE_LAYERS = [
      {
        id: 'label_village',
        type: 'symbol',
        'source-layer': 'place',
        minzoom: 9,
        filter: ['==', ['get', 'class'], 'village'],
        layout: { 'text-field': TWO_LINE }
      },
      {
        id: 'label_city',
        type: 'symbol',
        'source-layer': 'place',
        minzoom: 3,
        filter: ['==', ['get', 'class'], 'city'],
        layout: { 'text-field': TWO_LINE }
      }
    ]

    /** Renders, seeds the base style's layers, then fires style.load like maplibre would. */
    async function renderWithStyle(
      props: Partial<FlightMapProps>
    ): ReturnType<typeof loadFlightMap> extends Promise<infer T>
      ? Promise<T & { map: FakeMapInstance; rerender: (next: FlightMapProps) => void }>
      : never {
      const { FlightMap, instances, markerInstances } = await loadFlightMap()
      const base: FlightMapProps = { route: [], trackPoints: [], live: false, ...props }
      const { rerender } = render(<FlightMap {...base} />)
      await waitFor(() => expect(instances.length).toBe(1))
      const map = instances[0]
      map.styleLayers = STYLE_LAYERS
      await act(async () => {
        map.fireStyleLoad()
      })
      return {
        FlightMap,
        instances,
        markerInstances,
        map,
        rerender: (next: FlightMapProps) => rerender(<FlightMap {...next} />)
      } as never
    }

    const textFieldCalls = (map: FakeMapInstance): unknown[][] =>
      map.setLayoutProperty.mock.calls.filter((c) => c[1] === 'text-field')

    it('collapses the two-line labels to English by default and pushes village labels to a later zoom', async () => {
      const { map } = await renderWithStyle({})

      const rewritten = textFieldCalls(map).map((c) => c[0])
      expect(rewritten).toEqual(expect.arrayContaining(['label_village', 'label_city']))
      expect(textFieldCalls(map)[0]?.[2]).toEqual([
        'coalesce',
        ['get', 'name:en'],
        ['get', 'name_en'],
        ['get', 'name:latin'],
        ['get', 'name']
      ])
      // village 9 -> 10, keeping the style's own maxzoom (unset -> 24); the city is untouched.
      expect(map.setLayerZoomRange).toHaveBeenCalledWith('label_village', 10, 24)
      expect(map.setLayerZoomRange).not.toHaveBeenCalledWith(
        'label_city',
        expect.anything(),
        expect.anything()
      )
    })

    it('updates the loaded map when App language changes, including the Chinese script', async () => {
      await i18n.changeLanguage('zh-CN')
      const { map, instances } = await renderWithStyle({ mapLanguage: 'app' })
      expect(textFieldCalls(map)[0]?.[2]).toEqual([
        'coalesce',
        ['get', 'name:zh-Hans'],
        ['get', 'name:zh'],
        ['get', 'name'],
        ['get', 'name:latin']
      ])

      await act(async () => {
        await i18n.changeLanguage('zh-HK')
      })
      expect(textFieldCalls(map).at(-1)?.[2]).toEqual([
        'coalesce',
        ['get', 'name:zh-Hant'],
        ['get', 'name:zh'],
        ['get', 'name'],
        ['get', 'name:latin']
      ])
      expect(instances).toHaveLength(1)
    })

    it('uses the chosen language, and re-applies on every style load (a theme switch drops the changes)', async () => {
      const { map } = await renderWithStyle({ mapLanguage: 'de' })
      expect(textFieldCalls(map)[0]?.[2]).toEqual([
        'coalesce',
        ['get', 'name:de'],
        ['get', 'name:latin'],
        ['get', 'name']
      ])

      const before = textFieldCalls(map).length
      await act(async () => {
        map.fireStyleLoad()
      })
      expect(textFieldCalls(map).length).toBeGreaterThan(before)
    })

    it('follows a language change while the map is open', async () => {
      const { map, rerender } = await renderWithStyle({ mapLanguage: 'en' })
      map.setLayoutProperty.mockClear()

      rerender({ route: [], trackPoints: [], live: false, mapLanguage: 'fr' })

      await waitFor(() =>
        expect(textFieldCalls(map)[0]?.[2]).toEqual([
          'coalesce',
          ['get', 'name:fr'],
          ['get', 'name:latin'],
          ['get', 'name']
        ])
      )
    })

    it('leaves the map alone, without throwing, when the style cannot be read', async () => {
      const { FlightMap, instances } = await loadFlightMap()
      render(<FlightMap route={[]} trackPoints={[]} live={false} />)
      await waitFor(() => expect(instances.length).toBe(1))
      instances[0].getStyle.mockImplementation(() => {
        throw new Error('style not ready')
      })
      await act(async () => {
        instances[0].fireStyleLoad()
      })
      expect(textFieldCalls(instances[0])).toEqual([])
      // Its own layers still got added — the failure was contained.
      expect(instances[0].layers[ROUTE_SOURCE_ID]).toBeDefined()
    })
  })

  describe('VFR overlay (docs/plans/map-language-and-declutter.md, Part C)', () => {
    const AIRFIELDS = [
      { icao: 'EGLL', name: 'Heathrow', type: 'large_airport', latitude: 51.4706, longitude: -0.4619 },
      { icao: 'EGKB', name: 'Biggin Hill', type: 'small_airport', latitude: 51.3308, longitude: 0.0325 },
      { icao: 'EGLW', name: 'London Heliport', type: 'heliport', latitude: 51.4697, longitude: -0.1791 }
    ]
    const TELEMETRY = { latitude: 51.4787, longitude: -0.2956 } as SimTelemetry

    // A factory, not a promise: a rejected promise created up front would be "unhandled"
    // until the component under test attached its own handler.
    function stubWinglog(
      list: () => Promise<unknown> = () => Promise.resolve(AIRFIELDS)
    ): ReturnType<typeof vi.fn> {
      const airportListAirfields = vi.fn().mockImplementation(list)
      ;(window as unknown as { winglog: unknown }).winglog = { airportListAirfields }
      return airportListAirfields
    }

    const VFR_LAYERS = [
      'vfr-airfields-major',
      'vfr-airfields-major-label',
      'vfr-airfields-small',
      'vfr-airfields-small-label',
      'vfr-airfields-minor',
      'vfr-airfields-minor-label',
      'vfr-range-rings-line',
      'vfr-range-rings-label',
      'vfr-recent-trail'
    ]

    const layer = 'VFR overlay'

    it('is off by default: nothing loaded, no layers, no scale bar', async () => {
      const list = stubWinglog()
      const { map } = await renderReady({ route: [], trackPoints: [], live: true })

      expect(await layerRow(layer)).toHaveAttribute('aria-checked', 'false')
      expect(list).not.toHaveBeenCalled()
      expect(map.layers['vfr-airfields-major']).toBeUndefined()
      expect(map.controls).toEqual([])
    })

    it("offers no overlay on a finished flight's static map", async () => {
      stubWinglog()
      await renderReady({ route: [], trackPoints: [], live: false })
      await userEvent.click(screen.getByRole('button', { name: 'Layers' }))
      expect(await screen.findByRole('switch', { name: 'Taxi chart' })).toBeInTheDocument()
      expect(screen.queryByRole('switch', { name: 'VFR overlay' })).not.toBeInTheDocument()
    })

    it('switching it on loads the airfields once and adds every layer, under the route, with a nautical scale bar', async () => {
      const list = stubWinglog()
      const { map } = await renderReady({
        route: [],
        trackPoints: [point()],
        live: true,
        telemetry: TELEMETRY
      })

      await toggleLayer(layer)

      await waitFor(() => expect(list).toHaveBeenCalledTimes(1))
      for (const id of VFR_LAYERS) expect(map.layers[id], id).toBeDefined()
      await waitFor(() => expect(map.sources['vfr-airfields'].setData).toHaveBeenCalled())
      const airfieldData = map.sources['vfr-airfields'].setData.mock.calls.at(-1)?.[0] as {
        features: unknown[]
      }
      expect(airfieldData.features).toHaveLength(3)
      expect(map.addControl).toHaveBeenCalledTimes(1)
      expect(map.controls[0]?.opts).toEqual({ unit: 'nautical' })
      expect(await layerRow(layer)).toHaveAttribute('aria-checked', 'true')
    })

    it('only shows small strips and heliports at closer zooms than airports', async () => {
      stubWinglog()
      const { map } = await renderReady({ route: [], trackPoints: [point()], live: true })
      await toggleLayer(layer)
      await waitFor(() => expect(map.layers['vfr-airfields-minor']).toBeDefined())

      const minzoom = (id: string): number => (map.layers[id] as unknown as { minzoom: number }).minzoom
      expect(minzoom('vfr-airfields-major')).toBeLessThan(minzoom('vfr-airfields-small'))
      expect(minzoom('vfr-airfields-small')).toBeLessThan(minzoom('vfr-airfields-minor'))
      expect(minzoom('vfr-airfields-major')).toBeLessThan(minzoom('vfr-airfields-major-label'))
    })

    it('draws three range rings and the last-10-minutes trail around the aircraft', async () => {
      stubWinglog()
      const points = [0, 4, 8, 12, 16].map((m, i) =>
        point({
          id: i + 1,
          tsUtc: new Date(Date.UTC(2026, 0, 1, 12, m)).toISOString(),
          longitude: -0.5 + i * 0.01
        })
      )
      const { map } = await renderReady({ route: [], trackPoints: points, live: true, telemetry: TELEMETRY })
      await toggleLayer(layer)

      await waitFor(() => expect(map.sources['vfr-range-rings'].setData).toHaveBeenCalled())
      const rings = map.sources['vfr-range-rings'].setData.mock.calls.at(-1)?.[0] as {
        features: { geometry: { type: string } }[]
      }
      expect(rings.features.filter((f) => f.geometry.type === 'LineString')).toHaveLength(3)
      const trail = map.sources['vfr-recent-trail'].setData.mock.calls.at(-1)?.[0] as {
        geometry: { coordinates: unknown[][] }
      }
      // Newest is minute 16 -> only minutes 8, 12 and 16 fall inside the 10-minute window.
      expect(trail.geometry.coordinates[0]).toHaveLength(3)
    })

    it('draws the rings and the trail head where the marker is drawn, not at the newest point or the telemetry', async () => {
      stubWinglog()
      const points = [0, 4, 8].map((m, i) =>
        point({
          id: i + 1,
          tsUtc: new Date(Date.UTC(2026, 0, 1, 12, m)).toISOString(),
          longitude: -0.5 + i * 0.01
        })
      )
      const { map, markerInstances: markers } = await renderReady({
        route: [],
        trackPoints: points,
        live: true,
        telemetry: TELEMETRY
      })
      await toggleLayer(layer)
      // The marker is part-way along the last leg (the animation has not finished).
      ;(markers[0].setLngLat as (coords: [number, number]) => void)([-0.485, 51.4])
      await waitFor(() => {
        const trail = map.sources['vfr-recent-trail'].setData.mock.calls.at(-1)?.[0] as {
          geometry: { coordinates: number[][][] }
        }
        expect(trail.geometry.coordinates.at(-1)?.at(-1)).toEqual([-0.485, 51.4])
      })
      const rings = map.sources['vfr-range-rings'].setData.mock.calls.at(-1)?.[0] as {
        features: { geometry: { type: string; coordinates: number[][] } }[]
      }
      const centre = rings.features.find((f) => f.geometry.type === 'LineString')!.geometry.coordinates
      expect(centre.some(([lon]) => Math.abs(lon - -0.485) < 0.1)).toBe(true)
    })

    it('shows the nearest landable airfield (not a heliport) with distance and bearing', async () => {
      stubWinglog()
      await renderReady({ route: [], trackPoints: [point()], live: true, telemetry: TELEMETRY })

      expect(screen.queryByLabelText('Nearest airfield')).not.toBeInTheDocument()
      await toggleLayer(layer)

      const chip = await screen.findByLabelText('Nearest airfield')
      expect(chip.textContent).toMatch(/^Nearest: EGLL Heathrow · \d+(\.\d)? nm · 2\d\d°$/)
    })

    it('switching it off hides the layers and removes the scale bar, keeping them for next time', async () => {
      stubWinglog()
      const { map } = await renderReady({
        route: [],
        trackPoints: [point()],
        live: true,
        telemetry: TELEMETRY
      })
      await toggleLayer(layer)
      await waitFor(() => expect(map.controls).toHaveLength(1))
      map.setLayoutProperty.mockClear()

      await toggleLayer(layer)

      for (const id of VFR_LAYERS)
        expect(map.setLayoutProperty).toHaveBeenCalledWith(id, 'visibility', 'none')
      expect(map.removeControl).toHaveBeenCalledTimes(1)
      expect(map.controls).toEqual([])
      expect(screen.queryByLabelText('Nearest airfield')).not.toBeInTheDocument()
    })

    it('does not re-request the airfields when toggled off and on again', async () => {
      const list = stubWinglog()
      await renderReady({ route: [], trackPoints: [point()], live: true, telemetry: TELEMETRY })
      await toggleLayer(layer)
      await waitFor(() => expect(list).toHaveBeenCalledTimes(1))
      await toggleLayer(layer)
      await toggleLayer(layer)
      expect(list).toHaveBeenCalledTimes(1)
    })

    it('remembers being on across a remount (leaving Track and coming back)', async () => {
      const list = stubWinglog()
      const { FlightMap, instances, rerender } = await renderReady({
        route: [],
        trackPoints: [point()],
        live: true
      })
      await toggleLayer(layer)
      await waitFor(() => expect(list).toHaveBeenCalledTimes(1))
      cleanup()

      instances.length = 0
      render(<FlightMap route={[]} trackPoints={[point()]} live />)
      await waitFor(() => expect(instances.length).toBe(1))
      await act(async () => {
        instances[0].fireStyleLoad()
      })

      expect(await layerRow(layer)).toHaveAttribute('aria-checked', 'true')
      await waitFor(() => expect(instances[0].layers['vfr-range-rings-line']).toBeDefined())
      // The list is cached in the renderer — no second trip over IPC.
      expect(list).toHaveBeenCalledTimes(1)
      void rerender
    })

    it('still draws rings and the scale bar when the airfield list cannot be loaded', async () => {
      stubWinglog(() => Promise.reject(new Error('ipc down')))
      const { map } = await renderReady({
        route: [],
        trackPoints: [point()],
        live: true,
        telemetry: TELEMETRY
      })

      await toggleLayer(layer)

      await waitFor(() => expect(map.controls).toHaveLength(1))
      await waitFor(() => expect(map.sources['vfr-range-rings'].setData).toHaveBeenCalled())
      expect(screen.queryByLabelText('Nearest airfield')).not.toBeInTheDocument()
    })
  })

  describe('Taxi chart overlay (winglog-backend docs/plans/taxi-network-overlay.md)', () => {
    const DEP_SEGMENTS = [{ startLat: 51.338, startLon: 0.038, endLat: 51.324, endLon: 0.027, name: null }]
    const ARR_SEGMENTS = [{ startLat: 22.31, startLon: 113.91, endLat: 22.32, endLon: 113.92, name: 'C' }]

    function stubWinglog(cached: Record<string, boolean> = {}): {
      hasTaxiNetwork: ReturnType<typeof vi.fn>
      refreshTaxiNetwork: ReturnType<typeof vi.fn>
      getTaxiNetwork: ReturnType<typeof vi.fn>
      onBeyondAtcTranscript: ReturnType<typeof vi.fn>
    } {
      const segmentsByIcao: Record<string, unknown> = { EGKB: DEP_SEGMENTS, VHHH: ARR_SEGMENTS }
      const hasTaxiNetwork = vi
        .fn()
        .mockImplementation((icao: string) => Promise.resolve(cached[icao] ?? false))
      const refreshTaxiNetwork = vi.fn().mockResolvedValue(undefined)
      const getTaxiNetwork = vi
        .fn()
        .mockImplementation((icao: string) => Promise.resolve(segmentsByIcao[icao] ?? []))
      // use-taxi-route-highlight.ts listens once the chart is switched on: the PC's route stays empty for every test in this block that
      // does not care about it (the taxi route block below pushes one).
      const onBeyondAtcTranscript = vi.fn(() => () => {})
      ;(window as unknown as { winglog: unknown }).winglog = {
        navdataHasTaxiNetwork: hasTaxiNetwork,
        navdataRefreshTaxiNetwork: refreshTaxiNetwork,
        navdataGetTaxiNetwork: getTaxiNetwork,
        beyondAtcGetTranscript: vi.fn().mockResolvedValue([]),
        navdataGetStands: vi.fn().mockResolvedValue([]),
        navdataListRunways: vi.fn().mockResolvedValue([]),
        getTaxiRoute: vi.fn().mockResolvedValue(null),
        onTaxiRoute: vi.fn(() => () => {}),
        onBeyondAtcState: vi.fn(() => () => {}),
        onBeyondAtcTranscript
      }
      return { hasTaxiNetwork, refreshTaxiNetwork, getTaxiNetwork, onBeyondAtcTranscript }
    }

    const layer = 'Taxi chart'

    it('is off by default: nothing fetched, no layer', async () => {
      const { hasTaxiNetwork } = stubWinglog()
      const { map } = await renderReady({ route: [], trackPoints: [], live: true, depIcao: 'EGKB' })

      expect(await layerRow(layer)).toHaveAttribute('aria-checked', 'false')
      expect(hasTaxiNetwork).not.toHaveBeenCalled()
      expect(map.layers['taxi-chart-line']).toBeUndefined()
    })

    it("is offered even on a finished flight's static map, unlike the VFR overlay", async () => {
      stubWinglog()
      await renderReady({ route: [], trackPoints: [], live: false, depIcao: 'EGKB' })
      expect(await layerRow(layer)).toBeInTheDocument()
    })

    it('switching it on refreshes an uncached airport, then loads and draws its segments', async () => {
      const { hasTaxiNetwork, refreshTaxiNetwork, getTaxiNetwork } = stubWinglog()
      const { map } = await renderReady({ route: [], trackPoints: [], live: true, depIcao: 'EGKB' })

      await toggleLayer(layer)

      await waitFor(() => expect(hasTaxiNetwork).toHaveBeenCalledWith('EGKB'))
      expect(refreshTaxiNetwork).toHaveBeenCalledWith('EGKB')
      await waitFor(() => expect(getTaxiNetwork).toHaveBeenCalledWith('EGKB'))
      await waitFor(() => {
        const data = map.sources['taxi-chart']?.setData.mock.calls.at(-1)?.[0] as
          { features: unknown[] } | undefined
        expect(data?.features).toHaveLength(1)
      })
      expect(await layerRow(layer)).toHaveAttribute('aria-checked', 'true')
    })

    it('does not refresh an already-cached airport', async () => {
      const { hasTaxiNetwork, refreshTaxiNetwork, getTaxiNetwork } = stubWinglog({ EGKB: true })
      await renderReady({ route: [], trackPoints: [], live: true, depIcao: 'EGKB' })

      await toggleLayer(layer)

      await waitFor(() => expect(getTaxiNetwork).toHaveBeenCalledWith('EGKB'))
      expect(hasTaxiNetwork).toHaveBeenCalledWith('EGKB')
      expect(refreshTaxiNetwork).not.toHaveBeenCalled()
    })

    it('loads departure and arrival independently, merging both into one chart', async () => {
      const { getTaxiNetwork } = stubWinglog({ EGKB: true, VHHH: true })
      const { map } = await renderReady({
        route: [],
        trackPoints: [],
        live: true,
        depIcao: 'EGKB',
        arrIcao: 'VHHH'
      })

      await toggleLayer(layer)

      await waitFor(() => expect(getTaxiNetwork).toHaveBeenCalledWith('EGKB'))
      await waitFor(() => expect(getTaxiNetwork).toHaveBeenCalledWith('VHHH'))
      await waitFor(() => {
        const data = map.sources['taxi-chart']?.setData.mock.calls.at(-1)?.[0] as
          { features: unknown[] } | undefined
        expect(data?.features).toHaveLength(2)
      })
    })

    it('shows a loading message for the airport currently being fetched', async () => {
      let resolveRefresh: (() => void) | undefined
      const hasTaxiNetwork = vi.fn().mockResolvedValue(false)
      const refreshTaxiNetwork = vi.fn().mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveRefresh = resolve
          })
      )
      const getTaxiNetwork = vi.fn().mockResolvedValue(DEP_SEGMENTS)
      ;(window as unknown as { winglog: unknown }).winglog = {
        navdataHasTaxiNetwork: hasTaxiNetwork,
        navdataRefreshTaxiNetwork: refreshTaxiNetwork,
        navdataGetTaxiNetwork: getTaxiNetwork,
        beyondAtcGetTranscript: vi.fn().mockResolvedValue([]),
        navdataGetStands: vi.fn().mockResolvedValue([]),
        navdataListRunways: vi.fn().mockResolvedValue([]),
        getTaxiRoute: vi.fn().mockResolvedValue(null),
        onTaxiRoute: vi.fn(() => () => {}),
        onBeyondAtcState: vi.fn(() => () => {}),
        onBeyondAtcTranscript: vi.fn(() => () => {})
      }
      await renderReady({ route: [], trackPoints: [], live: true, depIcao: 'EGKB' })

      await toggleLayer(layer)

      expect(await screen.findByText(/EGKB/)).toBeInTheDocument()
      await act(async () => {
        resolveRefresh?.()
      })
      await waitFor(() => expect(screen.queryByText(/EGKB/)).not.toBeInTheDocument())
    })

    it('switching it off hides the layer, keeping it cached for next time', async () => {
      const { getTaxiNetwork } = stubWinglog()
      const { map } = await renderReady({ route: [], trackPoints: [], live: true, depIcao: 'EGKB' })
      await toggleLayer(layer)
      await waitFor(() => expect(getTaxiNetwork).toHaveBeenCalledWith('EGKB'))
      map.setLayoutProperty.mockClear()

      await toggleLayer(layer)

      expect(map.setLayoutProperty).toHaveBeenCalledWith('taxi-chart-line', 'visibility', 'none')
    })

    it('does not re-fetch when toggled off and on again', async () => {
      const { getTaxiNetwork } = stubWinglog()
      await renderReady({ route: [], trackPoints: [], live: true, depIcao: 'EGKB' })
      await toggleLayer(layer)
      await waitFor(() => expect(getTaxiNetwork).toHaveBeenCalledTimes(1))
      await toggleLayer(layer)
      await toggleLayer(layer)
      expect(getTaxiNetwork).toHaveBeenCalledTimes(1)
    })

    it('clears the loading message and leaves the rest of the map working when the fetch fails', async () => {
      const hasTaxiNetwork = vi.fn().mockResolvedValue(false)
      const refreshTaxiNetwork = vi.fn().mockRejectedValue(new Error('sim not running'))
      const getTaxiNetwork = vi.fn().mockResolvedValue([])
      ;(window as unknown as { winglog: unknown }).winglog = {
        navdataHasTaxiNetwork: hasTaxiNetwork,
        navdataRefreshTaxiNetwork: refreshTaxiNetwork,
        navdataGetTaxiNetwork: getTaxiNetwork,
        beyondAtcGetTranscript: vi.fn().mockResolvedValue([]),
        navdataGetStands: vi.fn().mockResolvedValue([]),
        navdataListRunways: vi.fn().mockResolvedValue([]),
        getTaxiRoute: vi.fn().mockResolvedValue(null),
        onTaxiRoute: vi.fn(() => () => {}),
        onBeyondAtcState: vi.fn(() => () => {}),
        onBeyondAtcTranscript: vi.fn(() => () => {})
      }
      await renderReady({ route: [], trackPoints: [], live: true, depIcao: 'EGKB' })

      await toggleLayer(layer)

      await waitFor(() => expect(refreshTaxiNetwork).toHaveBeenCalledWith('EGKB'))
      await waitFor(() => expect(screen.queryByText(/EGKB/)).not.toBeInTheDocument())
      expect(await layerRow(layer)).toHaveAttribute('aria-checked', 'true')
    })
  })

  describe('the taxi route the PC traces (winglog-backend docs/plans/taxi-and-second-screen-robustness.md, stage 3)', () => {
    const ROUTE: TaxiRoute = {
      flightId: 1,
      icao: 'EGKB',
      revision: 1,
      kind: 'exact',
      line: [
        [0.03, 51.33],
        [0.031, 51.331],
        [0.032, 51.332]
      ],
      clearance: { taxiways: ['D', 'B'], holdingPoint: 'A1', stand: null, holdShortRunway: null }
    }

    /** The chart's own lookups, and the PC's taxi route: the line it already holds, and a way to push it another. */
    function withTaxiRoute(held: TaxiRoute | null): {
      push: (route: TaxiRoute | null) => void
      get: ReturnType<typeof vi.fn>
      subscribe: ReturnType<typeof vi.fn>
    } {
      let listener: ((route: TaxiRoute | null) => void) | undefined
      const get = vi.fn().mockResolvedValue(held)
      const subscribe = vi.fn((l: (route: TaxiRoute | null) => void) => {
        listener = l
        return () => {}
      })
      ;(window as unknown as { winglog: unknown }).winglog = {
        navdataHasTaxiNetwork: vi.fn().mockResolvedValue(true),
        navdataRefreshTaxiNetwork: vi.fn().mockResolvedValue(undefined),
        navdataGetTaxiNetwork: vi.fn().mockResolvedValue([]),
        getTaxiRoute: get,
        onTaxiRoute: subscribe
      }
      return { push: (route) => act(() => listener?.(route)), get, subscribe }
    }

    const layer = 'Taxi chart'
    const traceLine = (map: FakeMapInstance): unknown =>
      (map.sources['taxi-route-trace']?.setData.mock.calls.at(-1)?.[0] as { geometry: unknown } | undefined)
        ?.geometry
    const visibility = (map: FakeMapInstance): unknown =>
      map.setLayoutProperty.mock.calls.filter((c) => c[0] === 'taxi-route-trace-line').at(-1)?.[2]

    async function chartOn(over: Partial<FlightMapProps> = {}): Promise<FakeMapInstance> {
      const { map } = await renderReady({
        route: [],
        trackPoints: [],
        live: true,
        depIcao: 'EGKB',
        telemetry: { latitude: 51.33, longitude: 0.03 } as SimTelemetry,
        ...over
      })
      await toggleLayer(layer)
      return map
    }

    it('draws the line the PC already holds as the chart goes on (a parked aircraft never pushes one)', async () => {
      withTaxiRoute(ROUTE)
      const map = await chartOn()
      await waitFor(() => expect(visibility(map)).toBe('visible'))
      expect(traceLine(map)).toEqual({ type: 'LineString', coordinates: ROUTE.line })
    })

    it('draws the cleared route yellow over a dark edge, both shown and hidden together, on the light map', async () => {
      withTaxiRoute(ROUTE)
      const map = await chartOn()
      await waitFor(() => expect(visibility(map)).toBe('visible'))
      expect(map.layers['taxi-route-trace-line']?.paint).toEqual({
        'line-color': '#f2c200',
        'line-width': 3.5
      })
      expect(map.layers['taxi-route-trace-edge']?.paint).toEqual({
        'line-color': '#1c1b19',
        'line-width': 6,
        'line-opacity': 0.7
      })
      // The edge is under the line, so it only shows around it.
      const order = Object.keys(map.layers)
      expect(order.indexOf('taxi-route-trace-edge')).toBeLessThan(order.indexOf('taxi-route-trace-line'))
      const edgeShown = map.setLayoutProperty.mock.calls.filter(
        (c) => c[0] === 'taxi-route-trace-edge' && c[2] === 'visible'
      )
      expect(edgeShown.length).toBeGreaterThan(0)
    })

    it('draws a red hold-short bar across the end of the line, labelled, until ATC clears the aircraft past it', async () => {
      const { push } = withTaxiRoute(ROUTE)
      const map = await chartOn()
      await waitFor(() => expect(visibility(map)).toBe('visible'))
      const bar = (): {
        type: string
        features: { geometry: { type: string }; properties: { label?: string } }[]
      } => map.sources['taxi-hold-short-bar']?.setData.mock.calls.at(-1)?.[0] as never
      expect(bar().features.map((f) => f.geometry.type)).toEqual(['LineString', 'Point'])
      expect(bar().features[1]?.properties.label).toBe('Hold at A1')
      expect(map.layers['taxi-hold-short-bar-line']?.paint).toEqual({
        'line-color': '#c62a1f',
        'line-width': 5
      })
      // The PC says ATC has cleared the aircraft past it: the bar goes, the line stays.
      await push({ ...ROUTE, revision: 2, holdShortCleared: true })
      await waitFor(() => expect(bar().features).toEqual([]))
      expect(traceLine(map)).toEqual({ type: 'LineString', coordinates: ROUTE.line })
    })

    it('labels a bar short of a runway with the runway', async () => {
      withTaxiRoute({
        ...ROUTE,
        clearance: { ...ROUTE.clearance, holdingPoint: null, holdShortRunway: '20C' }
      })
      const map = await chartOn()
      await waitFor(() => expect(visibility(map)).toBe('visible'))
      const sent = map.sources['taxi-hold-short-bar']?.setData.mock.calls.at(-1)?.[0] as {
        features: { properties: { label?: string } }[]
      }
      expect(sent.features[1]?.properties.label).toBe('Hold short 20C')
    })

    it('draws no bar for a clearance that ends at a stand', async () => {
      withTaxiRoute({
        ...ROUTE,
        clearance: { taxiways: ['D'], holdingPoint: null, stand: 'N32', holdShortRunway: null }
      })
      const map = await chartOn()
      await waitFor(() => expect(visibility(map)).toBe('visible'))
      const sent = map.sources['taxi-hold-short-bar']?.setData.mock.calls.at(-1)?.[0] as {
        features: unknown[]
      }
      expect(sent.features).toEqual([])
    })

    it('follows each new line the PC pushes as the aircraft taxis', async () => {
      const { push } = withTaxiRoute(ROUTE)
      const map = await chartOn()
      await waitFor(() => expect(visibility(map)).toBe('visible'))
      await push({ ...ROUTE, revision: 2, line: ROUTE.line.slice(1) })
      await waitFor(() =>
        expect(traceLine(map)).toEqual({ type: 'LineString', coordinates: ROUTE.line.slice(1) })
      )
    })

    it('draws a route for the arrival airport the map shows, too', async () => {
      withTaxiRoute({ ...ROUTE, icao: 'VHHH' })
      const map = await chartOn({ depIcao: 'EGKB', arrIcao: 'VHHH' })
      await waitFor(() => expect(visibility(map)).toBe('visible'))
    })

    it('never draws a route for an airport the map does not show (the departure line is not lit at the arrival)', async () => {
      withTaxiRoute({ ...ROUTE, icao: 'EGLL' })
      const map = await chartOn()
      await waitFor(() => expect(map.sources['taxi-chart']?.setData).toHaveBeenCalled())
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(map.sources['taxi-route-trace']).toBeUndefined()
    })

    describe('while the pilot is online and BeyondATC is hidden', () => {
      const status = (hidesBeyondAtc: boolean): object => ({
        network: 'vatsim',
        state: hidesBeyondAtc ? 'online' : 'offline',
        callsign: null,
        filedPlan: null,
        hidesBeyondAtc
      })

      function withOnlineStatus(initial: boolean): { push: (hidden: boolean) => void } {
        let listener: ((s: object) => void) | undefined
        Object.assign((window as unknown as { winglog: object }).winglog, {
          getOnlineStatus: vi.fn().mockResolvedValue(status(initial)),
          onOnlineStatus: vi.fn((l: (s: object) => void) => {
            listener = l
            return () => {}
          })
        })
        return { push: (hidden) => act(() => listener?.(status(hidden))) }
      }

      it('never draws the BeyondATC line', async () => {
        withTaxiRoute(ROUTE)
        withOnlineStatus(true)
        const map = await chartOn()
        await waitFor(() => expect(map.sources['taxi-chart']?.setData).toHaveBeenCalled())
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(map.sources['taxi-route-trace']).toBeUndefined()
      })

      it('hides the line it had drawn, and draws it again when the pilot is offline', async () => {
        withTaxiRoute(ROUTE)
        const { push } = withOnlineStatus(false)
        const map = await chartOn()
        await waitFor(() => expect(visibility(map)).toBe('visible'))
        await push(true)
        await waitFor(() => expect(visibility(map)).toBe('none'))
        await push(false)
        await waitFor(() => expect(visibility(map)).toBe('visible'))
      })
    })

    it('draws nothing, and hides what was drawn, when the PC found no route', async () => {
      const { push } = withTaxiRoute(ROUTE)
      const map = await chartOn()
      await waitFor(() => expect(visibility(map)).toBe('visible'))
      await push({ ...ROUTE, revision: 2, kind: null, line: [] })
      await waitFor(() => expect(visibility(map)).toBe('none'))
    })

    it('draws nothing, and hides what was drawn, when the PC has dropped the clearance', async () => {
      const { push } = withTaxiRoute(ROUTE)
      const map = await chartOn()
      await waitFor(() => expect(visibility(map)).toBe('visible'))
      await push(null)
      await waitFor(() => expect(visibility(map)).toBe('none'))
    })

    it('draws nothing while the chart is off, and does not even listen: the line is pushed every second of a taxi', async () => {
      const { get, subscribe } = withTaxiRoute(ROUTE)
      const { map } = await renderReady({ route: [], trackPoints: [], live: true, depIcao: 'EGKB' })
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(get).not.toHaveBeenCalled()
      expect(subscribe).not.toHaveBeenCalled()
      expect(map.sources['taxi-route-trace']).toBeUndefined()
    })

    it('hides the line when the chart is switched off again', async () => {
      withTaxiRoute(ROUTE)
      const map = await chartOn()
      await waitFor(() => expect(visibility(map)).toBe('visible'))
      await toggleLayer(layer)
      await waitFor(() => expect(visibility(map)).toBe('none'))
    })

    it('keeps what it has, and draws when a line comes, if the PC cannot answer yet', async () => {
      const { push, get } = withTaxiRoute(null)
      get.mockRejectedValue(new Error('not ready'))
      const map = await chartOn()
      await waitFor(() => expect(get).toHaveBeenCalled())
      expect(map.sources['taxi-route-trace']).toBeUndefined()
      await push(ROUTE)
      await waitFor(() => expect(visibility(map)).toBe('visible'))
    })
  })

  describe('lineToDraw', () => {
    const route: TaxiRoute = {
      flightId: 1,
      icao: 'EGKB',
      revision: 3,
      kind: 'pathfinder',
      line: [
        [0, 51],
        [0.001, 51.001]
      ],
      clearance: { taxiways: ['D'], holdingPoint: null, stand: 'N32', holdShortRunway: null }
    }

    it('gives the line for the departure or the arrival the map shows, from either way of making it', () => {
      expect(lineToDraw(route, 'EGKB', null)).toEqual(route.line)
      expect(lineToDraw(route, 'VHHH', 'EGKB')).toEqual(route.line)
      expect(lineToDraw({ ...route, kind: 'exact' }, 'EGKB', undefined)).toEqual(route.line)
    })

    it('gives nothing without a route, a line, or a line of at least two points', () => {
      expect(lineToDraw(null, 'EGKB', null)).toBeNull()
      expect(lineToDraw({ ...route, kind: null, line: [] }, 'EGKB', null)).toBeNull()
      expect(lineToDraw({ ...route, line: [[0, 51]] }, 'EGKB', null)).toBeNull()
    })

    it('gives nothing for an airport the map does not show, or when it shows none', () => {
      expect(lineToDraw(route, 'VHHH', 'EGLL')).toBeNull()
      expect(lineToDraw(route, null, undefined)).toBeNull()
    })
  })

  it('draws the planned route and waypoint pins once ready', async () => {
    const route: [number, number][] = [
      [-0.5, 51],
      [-1, 52]
    ]
    const { map } = await renderReady({ route, waypoints: [WAYPOINT], trackPoints: [], live: false })
    expect(map.sources[ROUTE_SOURCE_ID].setData).toHaveBeenCalledWith(
      expect.objectContaining({ geometry: { type: 'LineString', coordinates: route } })
    )
    expect(map.sources[WAYPOINT_SOURCE_ID].setData).toHaveBeenCalledWith(
      expect.objectContaining({
        features: [expect.objectContaining({ properties: { ident: 'ABC', segment: 'enroute' } })]
      })
    )
  })

  it('fits bounds to the route only in live mode, and only when there is something to fit', async () => {
    const many = await renderReady({
      route: [
        [-0.5, 51],
        [-1, 52]
      ],
      trackPoints: [],
      live: true
    })
    expect(many.map.fitBounds).toHaveBeenCalled()

    const single = await renderReady({ route: [[-0.5, 51]], trackPoints: [], live: true })
    expect(single.map.jumpTo).toHaveBeenCalledWith({ center: [-0.5, 51], zoom: SINGLE_POINT_ZOOM })

    const notLive = await renderReady({
      route: [
        [-0.5, 51],
        [-1, 52]
      ],
      trackPoints: [],
      live: false
    })
    // Not live: the route-drawing effect itself never calls fitBounds (only the live-mode
    // branch does) — but the separate static-mode trail effect always runs when not live,
    // and falls back to fitting the planned route when there's no flown trail yet
    // (FlightMap.tsx's "No flown trail to fit to yet" comment), so fitBounds still gets
    // called once overall, with the route's own coordinates.
    expect(notLive.map.fitBounds).toHaveBeenCalledTimes(1)
    // FakeLngLatBounds.extend() is a no-op, so sw/ne both stay the first coordinate — real
    // maplibre-gl would genuinely extend ne to cover every point, but this fake doesn't need
    // to model that to prove fitBoundsTo was reached with the route's own coordinates.
    expect(notLive.map.fitBounds).toHaveBeenCalledWith(
      expect.objectContaining({ sw: [-0.5, 51], ne: [-0.5, 51] }),
      { padding: 40, duration: 0 }
    )
  })

  it('toggles which of the two route layers is visible based on routeIsApproximate', async () => {
    const { map, rerender } = await renderReady({
      route: [],
      trackPoints: [],
      live: false,
      routeIsApproximate: false
    })
    expect(map.setLayoutProperty).toHaveBeenCalledWith(ROUTE_SOURCE_ID, 'visibility', 'visible')
    expect(map.setLayoutProperty).toHaveBeenCalledWith(ROUTE_APPROXIMATE_LAYER_ID, 'visibility', 'none')

    rerender({ route: [], trackPoints: [], live: false, routeIsApproximate: true })
    await waitFor(() =>
      expect(map.setLayoutProperty).toHaveBeenCalledWith(ROUTE_SOURCE_ID, 'visibility', 'none')
    )
    expect(map.setLayoutProperty).toHaveBeenCalledWith(ROUTE_APPROXIMATE_LAYER_ID, 'visibility', 'visible')
  })

  it('static mode draws the whole trail split by resume segment, positions the marker, and fits bounds', async () => {
    const points = [
      point({ id: 1, longitude: -0.5, latitude: 51, resumeSegment: 0 }),
      point({ id: 2, longitude: -0.6, latitude: 51.2, resumeSegment: 0 }),
      // A restart boundary — trailSegments must never draw a line across this gap.
      point({ id: 3, longitude: 10, latitude: 40, resumeSegment: 1, headingTrueDeg: 270 })
    ]
    const { map, rerender, markerInstances } = await renderReady({
      route: [],
      trackPoints: points,
      live: false
    })

    expect(map.sources[TRAIL_SOURCE_ID].setData).toHaveBeenCalledWith(
      expect.objectContaining({
        geometry: {
          type: 'MultiLineString',
          coordinates: [
            [
              [-0.5, 51],
              [-0.6, 51.2]
            ],
            [[10, 40]]
          ]
        }
      })
    )
    expect(map.fitBounds).toHaveBeenCalled()
    expect(markerInstances[0].addTo).toHaveBeenCalledTimes(1)

    // Re-running this effect with the marker already attached (e.g. a prop change unrelated
    // to trackPoints) must not re-attach it a second time.
    await act(async () => {
      rerender({ route: [[-0.5, 51]], trackPoints: points, live: false })
    })
    expect(markerInstances[0].addTo).toHaveBeenCalledTimes(1)
  })

  it('static mode falls back to the planned route for fitBounds when there is no flown trail yet', async () => {
    const route: [number, number][] = [
      [-0.5, 51],
      [-1, 52]
    ]
    const { map } = await renderReady({ route, trackPoints: [], live: false })
    expect(map.fitBounds).toHaveBeenCalled()
    // No trail points at all — the marker is never touched (nothing to position it at).
    expect(map.sources[TRAIL_SOURCE_ID].setData).toHaveBeenCalledWith(
      expect.objectContaining({ geometry: { type: 'MultiLineString', coordinates: [] } })
    )
  })

  it('live mode: the first track point jumps the camera straight to it and adds the marker', async () => {
    const { map, instances } = await renderReady({ route: [], trackPoints: [point()], live: true })
    expect(map.jumpTo).toHaveBeenCalledWith({ center: [-0.5, 51], zoom: FOLLOW_ZOOM_LOW })
    // Marker.addTo appends the real marker element into the map's own real container div —
    // confirms it actually attached, the same thing the component's own `.isConnected`
    // checks rely on.
    expect(instances).toHaveLength(1)
    expect(map.container.querySelector('svg')).not.toBeNull()
  })

  it('live mode: the first track point does not move the camera when follow is already off', async () => {
    const user = userEvent.setup()
    const { map, rerender } = await renderReady({ route: [], trackPoints: [], live: true })
    await user.click(screen.getByRole('button', { name: 'Stop centering on aircraft' }))

    await act(async () => {
      rerender({ route: [], trackPoints: [point()], live: true })
    })
    expect(map.jumpTo).not.toHaveBeenCalled()
    // The marker still gets positioned regardless of follow — only the camera move is
    // conditional on it.
    expect(map.container.querySelector('svg')).not.toBeNull()
  })

  it('live mode: clears the trail and removes the marker once track points disappear', async () => {
    const { map, rerender } = await renderReady({ route: [], trackPoints: [point()], live: true })
    expect(map.container.querySelector('svg')).not.toBeNull()

    rerender({ route: [], trackPoints: [], live: true })
    await waitFor(() => expect(map.container.querySelector('svg')).toBeNull())
    expect(map.sources[TRAIL_SOURCE_ID].setData).toHaveBeenLastCalledWith(
      expect.objectContaining({ geometry: { type: 'LineString', coordinates: [] } })
    )
  })

  it('live mode: a second point in the same resume segment commits the prior trail and animates the tip', async () => {
    const first = point({
      id: 1,
      longitude: 0,
      latitude: 50,
      resumeSegment: 0,
      tsUtc: '2026-01-01T00:00:00.000Z'
    })
    const second = point({
      id: 2,
      longitude: 1,
      latitude: 51,
      resumeSegment: 0,
      headingTrueDeg: 100,
      tsUtc: '2026-01-01T00:00:05.000Z'
    })
    const { map, rerender } = await renderReady({ route: [], trackPoints: [first], live: true })

    await act(async () => {
      rerender({ route: [], trackPoints: [first, second], live: true })
    })

    // Committed trail is just the prior point (the animating leg is drawn on the tip
    // source instead, at animation-frame rate).
    expect(map.sources[TRAIL_SOURCE_ID].setData).toHaveBeenLastCalledWith(
      expect.objectContaining({ geometry: { type: 'MultiLineString', coordinates: [[[0, 50]]] } })
    )
    // The requestAnimationFrame mock saturates `t` at 1 on its first call, so the tip
    // source's last write already reflects the interpolation's end (the `to` point).
    expect(map.sources[TRAIL_TIP_SOURCE_ID].setData).toHaveBeenLastCalledWith(
      expect.objectContaining({
        geometry: {
          type: 'LineString',
          coordinates: [
            [0, 50],
            [1, 51]
          ]
        }
      })
    )
    expect(map.easeTo).toHaveBeenCalledWith({ center: [1, 51], duration: 5000 })
  })

  it('re-schedules the animation frame while the interpolation is still in progress', async () => {
    // Overrides the default beforeEach RAF stub (which always saturates t at 1 immediately)
    // with a real queue, so this test can drive the animation across more than one frame
    // and exercise the `t < 1` recursion itself (FlightMap.tsx's marker/tip interpolation).
    const queue: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
      queue.push(cb)
      return queue.length
    })

    const first = point({
      id: 1,
      longitude: 0,
      latitude: 50,
      resumeSegment: 0,
      tsUtc: '2026-01-01T00:00:00.000Z'
    })
    const second = point({
      id: 2,
      longitude: 1,
      latitude: 51,
      resumeSegment: 0,
      tsUtc: '2026-01-01T00:00:05.000Z'
    })
    const { map, rerender } = await renderReady({ route: [], trackPoints: [first], live: true })

    await act(async () => {
      rerender({ route: [], trackPoints: [first, second], live: true })
    })
    expect(queue).toHaveLength(1)

    // The component captures its own startTime a moment before this test does, so comparing
    // against an exact expected coordinate would be flaky by a few ms of real elapsed time —
    // asserting t is meaningfully between 0 and 1 (not saturated) is what this test cares
    // about, not the precise interpolated position.
    const startTime = performance.now()
    act(() => queue.shift()!(startTime + 2500)) // halfway through the 5s interpolation: t ≈ 0.5
    // Still short of t=1, so the step function re-scheduled itself for another frame.
    expect(queue).toHaveLength(1)
    const midCall = map.sources[TRAIL_TIP_SOURCE_ID].setData.mock.calls.at(-1)![0] as {
      geometry: { coordinates: [number, number][] }
    }
    const [midLon, midLat] = midCall.geometry.coordinates[1]
    expect(midLon).toBeGreaterThan(0)
    expect(midLon).toBeLessThan(1)
    expect(midLat).toBeGreaterThan(50)
    expect(midLat).toBeLessThan(51)

    act(() => queue.shift()!(startTime + 5000)) // reaches t = 1
    expect(queue).toHaveLength(0)
    expect(map.sources[TRAIL_TIP_SOURCE_ID].setData).toHaveBeenLastCalledWith(
      expect.objectContaining({
        geometry: {
          type: 'LineString',
          coordinates: [
            [0, 50],
            [1, 51]
          ]
        }
      })
    )
  })

  it('live mode: a point starting a new resume segment commits straight to the trail with no tip animation', async () => {
    const first = point({ id: 1, longitude: 0, latitude: 50, resumeSegment: 0 })
    const resumed = point({ id: 2, longitude: 9, latitude: 9, resumeSegment: 1 })
    const { map, rerender } = await renderReady({ route: [], trackPoints: [first], live: true })

    await act(async () => {
      rerender({ route: [], trackPoints: [first, resumed], live: true })
    })

    expect(map.sources[TRAIL_SOURCE_ID].setData).toHaveBeenLastCalledWith(
      expect.objectContaining({
        geometry: { type: 'MultiLineString', coordinates: [[[0, 50]], [[9, 9]]] }
      })
    )
    expect(map.sources[TRAIL_TIP_SOURCE_ID].setData).toHaveBeenLastCalledWith(
      expect.objectContaining({ geometry: { type: 'LineString', coordinates: [] } })
    )
  })

  it('shows the follow toggle only in live mode, and toggling it locks/unlocks panning', async () => {
    const user = userEvent.setup()
    const notLive = await renderReady({ route: [], trackPoints: [], live: false })
    expect(screen.queryByRole('button', { name: /centering on aircraft|center on aircraft/i })).toBeNull()
    void notLive

    const { map } = await renderReady({ route: [], trackPoints: [point()], live: true })
    // live + followEnabled (default true) + an aircraft present -> locked, per
    // map-interaction.ts.
    await waitFor(() => expect(map.dragPan.disable).toHaveBeenCalled())
    expect(map.scrollZoom.enable).toHaveBeenCalledWith({ around: 'center' })
    expect(map.container.classList.contains('map-pan-locked')).toBe(true)

    const toggle = screen.getByRole('button', { name: 'Stop centering on aircraft' })
    await user.click(toggle)

    await waitFor(() => expect(map.dragPan.enable).toHaveBeenCalled())
    expect(map.container.classList.contains('map-pan-locked')).toBe(false)
    expect(screen.getByRole('button', { name: 'Center on aircraft' })).toBeInTheDocument()
  })

  it('re-centers immediately when follow is switched back on', async () => {
    const user = userEvent.setup()
    const { map } = await renderReady({ route: [], trackPoints: [point()], live: true })

    await user.click(screen.getByRole('button', { name: 'Stop centering on aircraft' }))
    map.easeTo.mockClear()
    await user.click(screen.getByRole('button', { name: 'Center on aircraft' }))

    expect(map.easeTo).toHaveBeenCalledWith({ center: [-0.5, 51], duration: 500 })
  })

  it('switching follow back on with no track points yet does not try to re-center', async () => {
    const user = userEvent.setup()
    const { map } = await renderReady({ route: [], trackPoints: [], live: true })

    await user.click(screen.getByRole('button', { name: 'Stop centering on aircraft' }))
    map.easeTo.mockClear()
    await user.click(screen.getByRole('button', { name: 'Center on aircraft' }))

    expect(map.easeTo).not.toHaveBeenCalled()
  })

  it('zoom in/out buttons call straight through to the map', async () => {
    const user = userEvent.setup()
    const { map } = await renderReady({ route: [], trackPoints: [], live: false })

    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(map.zoomIn).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(map.zoomOut).toHaveBeenCalledTimes(1)
  })

  it('shows a live telemetry readout, falling back to N/A with nothing connected', async () => {
    await renderReady({ route: [], trackPoints: [], live: true, telemetry: null })
    expect(screen.getByText(/Speed: N\/A/)).toBeInTheDocument()
    expect(screen.getByText(/Altitude: N\/A/)).toBeInTheDocument()
    expect(screen.getByText(/Heading: N\/A/)).toBeInTheDocument()

    await renderReady({
      route: [],
      trackPoints: [],
      live: true,
      telemetry: {
        latitude: 0,
        longitude: 0,
        altitudeM: 3048,
        pressureAltitudeM: 3048,
        altitudeAglM: 3048,
        verticalSpeedMs: 0,
        indicatedAirspeedMs: 128.6,
        trueAirspeedMs: 128.6,
        machSpeed: 0.4,
        groundSpeedMs: 128.6,
        headingTrueDeg: 270,
        pitchDeg: 0,
        bankDeg: 0,
        onGround: false,
        gForce: 1,
        fuelTotalKg: 1000,
        totalWeightKg: 50000,
        windSpeedMs: 0,
        windDirectionDeg: 0,
        engineCombustion1: true,
        gearHandlePosition: 0,
        flapsHandleIndex: 0,
        parkingBrakeOn: false,
        atcId: 'BAW1',
        atcModel: 'A320',
        title: 'A320',
        simRate: 1,
        slewActive: false
      }
    })
    // 128.6 m/s -> ~250 kt, 3048 m -> 10,000 ft.
    expect(screen.getByText(/Speed: 250 kt/)).toBeInTheDocument()
    expect(screen.getByText(/Altitude: 10,000 ft/)).toBeInTheDocument()
    expect(screen.getByText(/Heading: 270°/)).toBeInTheDocument()
  })

  it('shows the approximate-route caption only when routeIsApproximate is set', async () => {
    await renderReady({ route: [], trackPoints: [], live: false, routeIsApproximate: false })
    expect(screen.queryByText(/no flight plan on file/)).toBeNull()

    await renderReady({ route: [], trackPoints: [], live: false, routeIsApproximate: true })
    expect(screen.getByText(/no flight plan on file/)).toBeInTheDocument()
  })
})

describe('FlightMap: the theme switches while it is open', () => {
  const LABELS = 'planned-waypoints-label'
  const props: FlightMapProps = {
    route: [
      [-0.5, 51],
      [2.5, 49]
    ],
    waypoints: [WAYPOINT],
    trackPoints: [point(), point({ id: 2, longitude: -0.4 })],
    live: false
  }
  const view: FakeMapInstance['getCenter'] = () => ({ toArray: () => [113.5, 22.1] })

  /** Switches the `dark` class, as use-display-settings.ts does, and waits for the map that replaces the open one. */
  async function switchTheme(dark: boolean, instances: FakeMapInstance[]): Promise<FakeMapInstance> {
    const before = instances.length
    await act(async () => {
      document.documentElement.classList.toggle('dark', dark)
    })
    await waitFor(() => expect(instances.length).toBe(before + 1))
    const next = instances[before]!
    await act(async () => {
      next.fireStyleLoad()
    })
    return next
  }

  it('draws the other basemap and the layers in its colours, looking where it was, and back again', async () => {
    const { map, instances } = await renderReady(props)
    expect(map.style).toBe('https://tiles.openfreemap.org/styles/positron')
    expect(map.layers[LABELS]?.paint?.['text-color']).toBe('#1c1b19')
    // Where the pilot has moved to since the map framed the flight.
    map.getCenter = view
    map.zoom = 14

    const dark = await switchTheme(true, instances)

    expect(map.remove).toHaveBeenCalled()
    expect(dark.style).toBe('https://tiles.openfreemap.org/styles/dark')
    expect(dark.layers[LABELS]?.paint?.['text-color']).toBe('#bdb8ad')
    expect(dark.sources[TRAIL_SOURCE_ID]!.setData).toHaveBeenCalled()
    // Put back after the new map has framed the flight for itself, so it has the last word.
    expect(dark.jumpTo).toHaveBeenLastCalledWith({ center: [113.5, 22.1], zoom: 14 })
    expect(dark.jumpTo.mock.invocationCallOrder.at(-1)).toBeGreaterThan(
      dark.fitBounds.mock.invocationCallOrder.at(-1)!
    )

    const light = await switchTheme(false, instances)

    expect(light.style).toBe('https://tiles.openfreemap.org/styles/positron')
    expect(light.layers[LABELS]?.paint?.['text-color']).toBe('#1c1b19')
  })

  it("starts Track's new map where the old one was, and leaves the follow zoom to the track", async () => {
    const { map, instances } = await renderReady({ ...props, live: true })
    await act(async () => {
      map.handlers['idle']!.forEach((cb) => cb())
    })
    map.getCenter = view
    map.zoom = 14

    const dark = await switchTheme(true, instances)

    expect(dark.style).toBe('https://tiles.openfreemap.org/styles/dark')
    expect(dark.center).toEqual([113.5, 22.1])
    expect(dark.zoom).toBe(14)
    // Following: to the aircraft at the follow zoom, with nothing put back over it.
    expect(dark.jumpTo).toHaveBeenCalledTimes(1)
    expect(dark.jumpTo.mock.calls[0]![0]).toMatchObject({ center: [-0.4, expect.any(Number)] })
    await act(async () => {
      dark.handlers['idle']!.forEach((cb) => cb())
    })
    expect(dark.container).toHaveAttribute('data-framed', 'true')
  })

  it('carries no view from a map that had not drawn its style yet', async () => {
    const { FlightMap, instances } = await loadFlightMap()
    render(<FlightMap {...props} />)
    await waitFor(() => expect(instances.length).toBe(1))

    const dark = await switchTheme(true, instances)

    expect(dark.jumpTo).not.toHaveBeenCalled()
  })
})

describe('FlightMap: no zoom of its own in a steady cruise (v2-polish step 3)', () => {
  const FL350_M = 10_668
  const cruise = (id: number, overrides: Partial<TrackPoint> = {}): TrackPoint =>
    point({
      id,
      tsUtc: new Date(Date.UTC(2026, 11, 17, 2) + id * 5000).toISOString(),
      longitude: -0.5 + id * 0.01,
      altitudeM: FL350_M + (id % 3) * 4,
      pressureAltitudeM: FL350_M + (id % 3) * 4,
      onGround: false,
      phase: 'cruise',
      ...overrides
    })

  /** The zooms the map asked for after framing the first point. */
  const zoomCommands = (map: FakeMapInstance): unknown[] =>
    [...map.easeTo.mock.calls, ...map.jumpTo.mock.calls.slice(1)].filter(
      (call) => (call[0] as { zoom?: number }).zoom !== undefined
    )

  /** Gives the map each new track in turn, as Track does while it follows. */
  async function fly(rerender: (next: FlightMapProps) => void, tracks: TrackPoint[][]): Promise<void> {
    for (const trackPoints of tracks) {
      await act(async () => rerender({ route: [], trackPoints, live: true }))
    }
  }

  const points = Array.from({ length: 8 }, (_, i) => cruise(i))
  /** A steady leg, a lost stretch, a new resume segment, and the track read again as a new list after a reconnect. */
  const steadyCruise = [
    points.slice(0, 2),
    points.slice(0, 3),
    [...points.slice(0, 3), cruise(200)],
    [...points.slice(0, 3), cruise(200), cruise(201, { resumeSegment: 1 })],
    points.map((p) => ({ ...p }))
  ]

  it('asks for no zoom through new points, a gap, a new segment and a reloaded track', async () => {
    const { map, rerender } = await renderReady({ route: [], trackPoints: [points[0]!], live: true })
    await fly(rerender, steadyCruise)

    expect(zoomCommands(map)).toEqual([])
  })

  it('leaves a zoom the pilot chose when the track empties and comes back', async () => {
    const user = userEvent.setup()
    const { map, rerender } = await renderReady({ route: [], trackPoints: [points[0]!], live: true })
    await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    map.handlers['moveend']![0]!()
    await fly(rerender, [[], points])

    expect(map.jumpTo).toHaveBeenLastCalledWith({ center: [points.at(-1)!.longitude, 51] })
    expect(zoomCommands(map)).toEqual([])
  })

  it('asks for no zoom with follow off, even through a descent', async () => {
    const user = userEvent.setup()
    const { map, rerender } = await renderReady({ route: [], trackPoints: [points[0]!], live: true })
    await user.click(screen.getByRole('button', { name: 'Stop centering on aircraft' }))
    const low = cruise(9, { altitudeM: 2000, pressureAltitudeM: 2000 })
    await fly(rerender, [points, [...points, low]])

    expect(zoomCommands(map)).toEqual([])
    expect(map.easeTo).not.toHaveBeenCalled()
  })

  it('still steps in through FL250, 10,000 ft and touchdown, saying why, and recentres without zooming', async () => {
    const user = userEvent.setup()
    const appLogRendererInfo = vi.fn().mockResolvedValue(undefined)
    ;(window as unknown as { winglog: unknown }).winglog = { appLogRendererInfo }
    const { map, rerender } = await renderReady({ route: [], trackPoints: [points[0]!], live: true })
    const at = (id: number, altitudeM: number, onGround = false): TrackPoint =>
      cruise(id, { altitudeM, pressureAltitudeM: altitudeM, onGround })
    const descent = [at(10, 6000), at(11, 2500), at(12, 30, true)]
    await fly(
      rerender,
      descent.map((_, i) => [...points, ...descent.slice(0, i + 1)])
    )

    expect(zoomCommands(map)).toEqual([
      [{ zoom: 10, duration: 1000 }],
      [{ zoom: 11, duration: 1000 }],
      [{ zoom: FOLLOW_ZOOM_GROUND, duration: 1000 }]
    ])
    const logged = appLogRendererInfo.mock.calls as [string, string][]
    expect(logged.map(([tag, line]) => [tag, line.split(':')[0]])).toEqual([
      ['map-zoom', 'first point shown'],
      ['map-zoom', 'follow band 2 to 1'],
      ['map-zoom', 'follow band 1 to 0'],
      ['map-zoom', 'follow band 0 to ground']
    ])
    expect(logged[1]![1]).toContain('zoom 10, 19685 ft pressure, airborne, point ')

    await user.click(screen.getByRole('button', { name: 'Stop centering on aircraft' }))
    map.easeTo.mockClear()
    await user.click(screen.getByRole('button', { name: 'Center on aircraft' }))
    expect(map.easeTo).toHaveBeenCalledWith({ center: [descent[2]!.longitude, 51], duration: 500 })
  })
})

describe('FlightMap: background through the day', () => {
  it('keeps the original colours where there is no clock, as on the phone', async () => {
    const { FlightMap, instances } = await loadFlightMap()
    render(<FlightMap route={[]} trackPoints={[]} live={false} />)
    await waitFor(() => expect(instances).toHaveLength(1))
    const map = instances[0]!
    map.styleLayers = [{ id: 'water', type: 'fill' }]
    await act(async () => map.fireStyleLoad())
    expect(map.setPaintProperty.mock.calls).toEqual([['water', 'fill-color', '#b4d1e6']])
  })

  it('updates the loaded basemap once its rounded colours change and restores Plain in place', async () => {
    const { FlightMap, instances } = await loadFlightMap()
    const { SkyGround } = await import('./sky/SkyGround')
    const route: [number, number][] = [
      [-0.5, 51],
      [2.5, 49]
    ]
    const trackPoints: TrackPoint[] = []
    const frame = (background: 'plain' | 'timeOfDay'): React.JSX.Element => (
      <SkyGround background={background} dark={false}>
        <FlightMap route={route} trackPoints={trackPoints} live={false} />
      </SkyGround>
    )
    const view = render(frame('plain'))
    await waitFor(() => expect(instances).toHaveLength(1))
    const map = instances[0]!
    vi.useFakeTimers({ now: new Date(2026, 11, 20, 6) })

    try {
      view.rerender(frame('timeOfDay'))
      map.styleLayers = [
        { id: 'background', type: 'background' },
        { id: 'water', type: 'fill', paint: { 'fill-outline-color': '#123456' } },
        { id: 'waterway', type: 'line' }
      ]
      await act(async () => map.fireStyleLoad())
      expect(map.setPaintProperty).toHaveBeenCalledWith('background', 'background-color', '#F4ECE6')
      expect(map.setPaintProperty).toHaveBeenCalledWith('water', 'fill-outline-color', '#A7A9C2')
      map.setPaintProperty.mockClear()

      act(() => vi.advanceTimersByTime(60_000))
      expect(map.setPaintProperty).not.toHaveBeenCalled()

      act(() => vi.advanceTimersByTime(2 * 60_000))
      expect(map.setPaintProperty.mock.calls).toEqual([
        ['water', 'fill-color', '#C8CCE2'],
        ['waterway', 'line-color', '#C8CCE2'],
        ['water', 'fill-outline-color', '#A6A9C2']
      ])

      view.rerender(frame('plain'))
      expect(map.setPaintProperty).toHaveBeenCalledWith('background', 'background-color', '#f1eee6')
      expect(map.setPaintProperty).toHaveBeenCalledWith('water', 'fill-color', '#b4d1e6')
      expect(map.setPaintProperty).toHaveBeenCalledWith('water', 'fill-outline-color', '#123456')
      expect(map.remove).not.toHaveBeenCalled()
      expect(instances).toHaveLength(1)

      map.setPaintProperty.mockClear()
      act(() => vi.advanceTimersByTime(60_000))
      expect(map.setPaintProperty).not.toHaveBeenCalled()
      view.rerender(frame('timeOfDay'))
      expect(map.setPaintProperty).toHaveBeenCalledWith('water', 'fill-color', '#C8CCE2')
    } finally {
      vi.useRealTimers()
    }
  })
})
