/** The map shared by Dispatch, Track and the Logbook: route, waypoints, track, aircraft and overlays. */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject
} from 'react'
import { useTranslation } from 'react-i18next'
import { resolveMapLabelLanguage } from '@shared/map-language'
import type { FlightPhase, MapLanguage, SimTelemetry, TrackPoint } from '@shared/ipc'
import { useFoldedAttribution } from './flight-map/use-folded-attribution'
import { cn } from '@/lib/utils'
import type { TransitionAltitudes, Waypoint } from '@shared/route'
import { filterVisibleTrackPoints } from './track-point-visibility'
import { useTaxiChartOverlay } from './use-taxi-chart-overlay'
import { useTaxiRouteHighlight } from './use-taxi-route-highlight'
import { useVfrOverlay } from './use-vfr-overlay'
import { useNetworkTrafficOverlay } from './use-network-traffic-overlay'
import { useNetworkAtcOverlay } from './use-network-atc-overlay'
import { useLiveClient } from './live/LiveClient'
import { runAsync } from './report-error'
import { ROUTE_SOURCE_ID, type MapCover, type ProcedureNames } from './flight-map/map-layers'
import { isMapVisible } from './flight-map/map-state'
import { ErrorBoundary } from './ErrorBoundary'
import { MapControls, MapPills } from './flight-map/MapOverlays'
import { MapKey } from './flight-map/MapKey'
import { useDarkTheme } from './flight-map/use-dark-theme'
import {
  useCarriedCamera,
  type MapCamera,
  useFollowToggle,
  useMapInstance,
  useMapInteraction,
  useRouteLayers,
  useEstimatedTrail,
  useTrailLayers
} from './flight-map/use-flight-map'

export interface FlightMapProps {
  /** Planned route (from the flight's stored OFP), GeoJSON [lon, lat] order. */
  route: [number, number][]
  /** Per-fix waypoint pins along the planned route (ident labels), same source as `route`. */
  waypoints?: Waypoint[]
  /** The names of the SID, STAR and approach, tagged in magenta at each one's first fix. Pass a stable object (memoised). */
  procedureNames?: ProcedureNames
  /** Every recorded point, unfiltered — points with a non-null `excludedReason` (junk from
   *  a crash-resume or a mid-flight teleport, winglog-backend's docs/plans/
   *  resume-track-cleanup.md) are dropped inside this component, not by the caller. */
  trackPoints: TrackPoint[]
  /** Logbook only: stretches estimated from the flight plan, drawn like the recorded track (docs/plans/track-gap-fill.md). */
  estimatedTrack?: [number, number][][]
  /**
   * true (TrackView): animated marker/camera follow as new points arrive.
   * false (Logbook detail): draw the whole trail once and fit the view to it — the
   * flight's over, there's nothing to follow, and seeing the full route at a glance is
   * more useful for review than a zoomed-in single point.
   */
  live: boolean
  /** Live sim telemetry — shown as a small IAS/altitude/heading overlay at the map's
   *  bottom edge when present (TrackView only; Logbook/Dispatch don't pass it). */
  telemetry?: SimTelemetry | null
  /** The active flight's current phase — decides whether the overlay's altitude reads
   *  pressure or true altitude (docs/plans/logbook-detail-improvements.md, Phase 3; see
   *  display-altitude.ts). Only meaningful alongside `telemetry`; ignored otherwise. */
  telemetryPhase?: FlightPhase
  /** The flight's OFP transition altitude/level, for the same overlay calculation — null
   *  falls back to a fixed 18,000 ft (see display-altitude.ts). */
  telemetryTransition?: TransitionAltitudes | null
  /** True when `route` is a synthesized great-circle line (docs/plans/
   *  great-circle-fallback-route.md), not a real SimBrief-derived route — styled more
   *  faintly, with a caption, so it can't be mistaken for a genuine planned route. */
  routeIsApproximate?: boolean
  /** Fold the layer buttons behind one Layers button: the phone's map, where a tall column of buttons covers too much. */
  foldLayers?: boolean
  /** Language of the base map's place names (Settings → UI → Map language). Defaults to
   *  English. Applied to the hosted style's own labels — see map-labels.ts. */
  mapLanguage?: MapLanguage
  /** Departure/arrival ICAOs, for the taxi chart overlay (winglog-backend's docs/plans/
   *  taxi-network-overlay.md) — null/omitted when unknown (e.g. a free flight). Available in
   *  both live and replay, unlike the VFR overlay, since it's static reference data with no
   *  "now" to depend on. */
  depIcao?: string | null
  arrIcao?: string | null
  /** Live only: the active flight's recorded track is still loading. The route isn't framed
   *  meanwhile — with follow on, the aircraft is about to be, and framing the route first
   *  flashed it before jumping to the aircraft on every visit to Track. */
  trackLoading?: boolean
  /** The map is the page's background (Track): it runs to the page's edges, with no panel border, and the page's glass floats on it. */
  page?: boolean
  /** How far down the map, in px, the overlays at its top left (the pills) and top right (the buttons) start: below the page's cards. */
  overlayTopPx?: { left: number; right: number }
  /** More buttons beside Key at the map's bottom right (Track's Profile). Not on the phone. */
  mapActions?: ReactNode
  /** The readout with the three figures alone, no words between them (Track in a narrow window). */
  figuresOnly?: boolean
  /**
   * A Logbook flight's page (board 14): Key heads the button column, as the page's sheet covers the map's bottom; `bottomPx` is how much
   * it covers there (MapLibre's credit sits above it); `cover` is what the page covers on each side, so the flight is framed in the rest.
   * The page draws the route's legend itself, so the map's own approximate-route caption is left out.
   */
  sheet?: { bottomPx: number; cover?: MapCover }
}

// Stable reference for the default so the route/waypoint effect doesn't re-fire on
// every render just because callers that don't pass `waypoints` get a fresh `[]` each time.
const EMPTY_WAYPOINTS: Waypoint[] = []
const NO_ESTIMATE: [number, number][][] = []

/**
 * The flight map.
 *
 * @param props The route, waypoints and track; whether it's live, with its telemetry; the map language; and the flight's airports.
 * @returns The element.
 */
export function FlightMap(props: FlightMapProps): React.JSX.Element {
  // A map takes its basemap and colours when it is made, so a theme change makes a new one, which takes up the old one's view.
  const dark = useDarkTheme()
  const carriedRef = useRef<MapCamera | null>(null)
  return (
    <ErrorBoundary name="map">
      <FlightMapView key={dark ? 'dark' : 'light'} {...props} carriedRef={carriedRef} />
    </ErrorBoundary>
  )
}

/**
 * The classes of the map's own box: a panel on the PC, edge to edge on the phone and as a page's background; hidden until framed.
 *
 * @param page Whether the map is the page's background.
 * @param phone Whether it is the phone's map (folded layers).
 * @param visible Whether it is framed and may show.
 * @returns The class names.
 */
function mapBoxClass(page: boolean, phone: boolean, visible: boolean): string {
  return cn(
    'h-full w-full overflow-hidden transition-opacity duration-150',
    !page && 'min-h-64',
    !phone && !page && 'rounded-xl border border-border',
    !visible && 'opacity-0'
  )
}

/**
 * What changes on a map under a Logbook flight's sheet (board 14).
 *
 * @param sheet The sheet, if there is one.
 * @param page Whether the map is a page's background.
 * @param routeIsApproximate Whether the route is a synthesized line.
 * @returns What the page covers (for framing); Key for the button column, or none; whether the bottom-right corner (Key and the page's
 *   buttons) shows; whether the map shows its own approximate-route caption; and whether MapLibre's credit starts folded.
 */
function sheetLayout(
  sheet: FlightMapProps['sheet'],
  page: boolean,
  routeIsApproximate: boolean
): {
  cover: MapCover | undefined
  keySlot: ReactNode
  corner: boolean
  approximateCaption: boolean
  foldAttribution: boolean
} {
  if (!sheet) {
    return {
      cover: undefined,
      keySlot: null,
      corner: true,
      approximateCaption: routeIsApproximate,
      foldAttribution: page
    }
  }
  // The page draws the route's legend above its sheet, beside which an open credit would run (at 760 it did).
  return {
    cover: sheet.cover,
    keySlot: <MapKey inColumn />,
    corner: false,
    approximateCaption: false,
    foldAttribution: true
  }
}

/**
 * @param sheet A Logbook flight's sheet, if the map is under one.
 * @returns The style that lifts MapLibre's credit above the sheet (index.css reads `--map-bottom-inset`), or none.
 */
function sheetStyle(sheet: FlightMapProps['sheet']): CSSProperties | undefined {
  return sheet ? ({ '--map-bottom-inset': `${sheet.bottomPx}px` } as CSSProperties) : undefined
}

/**
 * The map's bottom-right corner: on the PC Key and the page's own buttons beside it, the key's list opening above them (board 09); on
 * the phone the key stays at the top left.
 *
 * @param props Whether it is the phone's map, the page's buttons, and whether the corner shows at all (not under a Logbook flight's sheet).
 * @returns The element.
 */
function MapCorner(props: {
  phone: boolean
  mapActions?: ReactNode
  shown: boolean
}): React.JSX.Element | null {
  const [cluster, setCluster] = useState<HTMLDivElement | null>(null)
  // MapLibre's attribution sits just left of this cluster (index.css), so it follows the cluster's width (Profile comes and goes).
  useEffect(() => {
    const map = cluster?.parentElement
    // No ResizeObserver in a test environment: the attribution keeps its corner.
    if (!cluster || !map || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() =>
      map.style.setProperty('--map-corner-width', `${cluster.offsetWidth}px`)
    )
    observer.observe(cluster)
    return () => observer.disconnect()
  }, [cluster])
  if (!props.shown) return null
  if (props.phone) return <MapKey />
  return (
    <div ref={setCluster} className="absolute right-4 bottom-4 z-10 flex items-end gap-2">
      <MapKey inCluster />
      {props.mapActions}
    </div>
  )
}

/**
 * @param props The map's props (FlightMap), and where a map leaves its view for the next.
 * @returns The element.
 */
function FlightMapView({
  carriedRef,
  route,
  waypoints = EMPTY_WAYPOINTS,
  procedureNames,
  trackPoints: rawTrackPoints,
  estimatedTrack = NO_ESTIMATE,
  live,
  telemetry,
  telemetryPhase: activePhase,
  telemetryTransition = null,
  routeIsApproximate = false,
  foldLayers = false,
  mapLanguage = 'en',
  depIcao = null,
  arrIcao = null,
  trackLoading = false,
  page = false,
  overlayTopPx,
  mapActions,
  figuresOnly = false,
  sheet
}: FlightMapProps & { carriedRef: RefObject<MapCamera | null> }): React.JSX.Element {
  // Points a resume-track-cleanup pass has flagged as junk (winglog-backend's docs/
  // plans/resume-track-cleanup.md) never get drawn — filtered once here rather than in
  // each effect, so every index-based lookup (last point, [-2] for the animation's
  // "from", trailSegments' own iteration) already only ever sees the real trail.
  const trackPoints = useMemo(() => filterVisibleTrackPoints(rawTrackPoints), [rawTrackPoints])
  const hasAircraft = trackPoints.length > 0
  const { followEnabled, setFollowEnabled, followingAircraftRef } = useFollowToggle(live, hasAircraft)
  const { i18n } = useTranslation()
  const labelLanguage = resolveMapLabelLanguage(mapLanguage, i18n.resolvedLanguage)
  const instance = useMapInstance(live, labelLanguage, carriedRef)
  const { mapContainerRef, mapRef, mapReady, framed } = instance
  const underSheet = sheetLayout(sheet, page, routeIsApproximate)
  useFoldedAttribution(mapRef, mapReady, underSheet.foldAttribution)
  useRouteLayers(instance, {
    route,
    waypoints,
    procedureNames,
    live,
    trackLoading,
    followingAircraftRef,
    mapLanguage: labelLanguage,
    routeIsApproximate
  })
  useTrailLayers(instance, { trackPoints, route, live, followEnabled, cover: underSheet.cover })
  useEstimatedTrail(instance, estimatedTrack)
  useMapInteraction(instance, live, followEnabled, hasAircraft)
  // After the route and trail have framed the new map.
  useCarriedCamera(instance, carriedRef)

  const vfr = useVfrOverlay({
    mapRef,
    mapReady,
    live,
    telemetry,
    trackPoints,
    routeLayerId: ROUTE_SOURCE_ID,
    markerRef: instance.markerRef
  })

  const liveClient = useLiveClient()
  const networkTraffic = useNetworkTrafficOverlay({ mapRef, mapReady, live })
  const { atc } = useNetworkAtcOverlay({ mapRef, mapReady, live, layers: networkTraffic.layers })
  const taxiChart = useTaxiChartOverlay({ mapRef, mapReady, depIcao, arrIcao })
  useTaxiRouteHighlight({ mapRef, mapReady, enabled: taxiChart.enabled, live, depIcao, arrIcao })

  const mapVisible = isMapVisible({ live, framed, followEnabled, trackLoading, hasAircraft })

  return (
    // On the PC, MapLibre's attribution sits just left of Key's cluster (index.css).
    <div className={cn('relative h-full', !foldLayers && 'flight-map-pc')} style={sheetStyle(sheet)}>
      <div
        ref={mapContainerRef}
        data-framed={mapVisible}
        className={mapBoxClass(page, foldLayers, mapVisible)}
      />
      <MapControls
        live={live}
        foldLayers={foldLayers}
        followEnabled={followEnabled}
        onToggleFollow={() => setFollowEnabled((v) => !v)}
        vfrEnabled={vfr.enabled}
        onToggleVfr={vfr.toggle}
        networkTraffic={{
          ...networkTraffic,
          atc,
          onToggle: () =>
            runAsync(
              'FlightMap traffic.setNetworkOn',
              liveClient.command('traffic.setNetworkOn', !networkTraffic.layers?.networkOn)
            ),
          onToggleSim: () =>
            runAsync(
              'FlightMap traffic.setSimOn',
              liveClient.command('traffic.setSimOn', !networkTraffic.layers?.simOn)
            ),
          onToggleAtc: () =>
            runAsync(
              'FlightMap traffic.setAtcOn',
              liveClient.command('traffic.setAtcOn', !networkTraffic.layers?.atcOn)
            ),
          whole: networkTraffic.whole,
          onToggleWhole: networkTraffic.toggleWhole
        }}
        taxiChartEnabled={taxiChart.enabled}
        onToggleTaxiChart={taxiChart.toggle}
        onZoomIn={() => mapRef.current?.zoomIn()}
        onZoomOut={() => mapRef.current?.zoomOut()}
        topPx={overlayTopPx?.right}
        keySlot={underSheet.keySlot}
      />
      <MapCorner phone={foldLayers} mapActions={mapActions} shown={underSheet.corner} />
      <MapPills
        live={live}
        telemetry={telemetry}
        phase={activePhase}
        transition={telemetryTransition}
        vfr={vfr}
        taxiChart={taxiChart}
        routeIsApproximate={underSheet.approximateCaption}
        phone={foldLayers}
        traffic={networkTraffic.traffic}
        simTraffic={{ layers: networkTraffic.layers, traffic: networkTraffic.simTraffic }}
        atc={{ layers: networkTraffic.layers, atc }}
        pillsTopPx={overlayTopPx?.left}
        figuresOnly={figuresOnly}
      />
    </div>
  )
}
