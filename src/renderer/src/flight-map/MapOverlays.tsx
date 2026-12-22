/** What FlightMap draws over the map: its control buttons and its readout pills. */

import {
  Globe,
  Layers,
  Locate,
  LocateFixed,
  Plane,
  PlaneTakeoff,
  Radar,
  RadioTower,
  Waypoints,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type {
  FlightPhase,
  NetworkAtc,
  NetworkTraffic,
  SimTelemetry,
  SimTraffic,
  TrafficLayers
} from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { displayAltitude } from '../display-altitude'
import type { TransitionAltitudes } from '@shared/route'
import { cn } from '@/lib/utils'
import { uiMemory } from '../ui-memory'
import { msToKt } from '../units'
import { LayersPanel, type LayerControlProps } from './LayersPanel'
import { NETWORK_NAMES } from './network-names'
import { appLocale } from '../app-locale'

const MAP_CONTROL_BUTTON_CLASS_NAME = 'bg-popover/85 backdrop-blur-sm hover:bg-popover'
/** A button in the PC map's glass column: no fill of its own while off, the panel's glass shows through. */
const GLASS_COLUMN_BUTTON_CLASS_NAME = 'border-transparent bg-transparent shadow-none hover:bg-foreground/10'
/** The PC map's readout: a glass pill (board 09). */
const GLASS_PILL_CLASS_NAME = 'glass-panel px-3.5 py-2 font-mono text-[15px] text-foreground'
const PILL_CLASS_NAME =
  'rounded-full border border-border bg-popover/85 px-3 py-1 font-mono text-xs text-popover-foreground backdrop-blur-sm'

/**
 * One on/off map control: filled when on, the translucent outline style when off.
 *
 * @param props Whether it's on, its labels for each state, the handler, and its icon.
 * @returns The element.
 */
function ToggleControl(props: {
  on: boolean
  label: string
  title: string
  onClick: () => void
  disabled?: boolean
  /** The off style: the translucent outline over the map (the phone), or none in the PC's glass column. */
  offClassName?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Button
      type="button"
      disabled={props.disabled}
      variant={props.on ? 'default' : 'outline'}
      size="icon-sm"
      // "On" reads as a filled, cyan/sky-blue button rather than an icon tint —
      // `text-accent` (shadcn's subtle hover-background color, not this app's brand
      // cyan, which is `--primary`) made the "on" state nearly invisible in both
      // themes (docs/plans/map-controls.md). Backdrop blur only matters for the
      // outline style sitting over the map; the filled "on" state is opaque already.
      className={props.on ? undefined : (props.offClassName ?? MAP_CONTROL_BUTTON_CLASS_NAME)}
      aria-label={props.label}
      title={props.title}
      aria-pressed={props.on}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  )
}

/**
 * A zoom button. A zoom from here counts as the user's own choice, which follow mode keeps.
 *
 * @param props Its label, what it does, and its icon.
 * @returns The element.
 */
function ZoomControl(props: {
  label: string
  onZoom: () => void
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon-sm"
      className={props.className ?? MAP_CONTROL_BUTTON_CLASS_NAME}
      aria-label={props.label}
      title={props.label}
      onClick={() => {
        uiMemory().liveZoomChosenByUser = true
        props.onZoom()
      }}
    >
      {props.children}
    </Button>
  )
}

/**
 * The shared switch for the chosen network's traffic. Hidden while no network is chosen; disabled for IVAO until a VID is entered
 * (IVAO shows other pilots only to members).
 *
 * @param props The layers (the switch's state), the traffic (which network and whether it needs a VID), and the toggle.
 * @returns The element, or nothing.
 */
function NetworkTrafficButton(props: {
  layers: TrafficLayers | null
  traffic: NetworkTraffic | null
  onToggle: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const network = props.traffic?.network
  if (!network) return null
  const name = NETWORK_NAMES[network]
  const needsVid = props.traffic?.state === 'needsVid'
  // IVAO without a VID shows nothing whatever the switch says, so the button reads as off and offers to show.
  const on = props.layers?.networkOn === true && !needsVid
  const label = on
    ? t('flightMap.hideNetworkTraffic', { network: name })
    : t('flightMap.showNetworkTraffic', { network: name })
  return (
    <ToggleControl
      on={on}
      label={label}
      title={needsVid ? t('flightMap.networkTrafficNeedsVid') : label}
      onClick={props.onToggle}
      disabled={needsVid}
    >
      <Plane />
    </ToggleControl>
  )
}

/**
 * The switch for the network traffic's area, beside the traffic button and only while that layer draws: the whole network (on),
 * or the aircraft near the pilot (off, "Nearby"). The choice is this screen's own, remembered on this device: `whole` and the press come
 * from the map's traffic hook.
 *
 * @param props The layers, this screen's choice and the toggle.
 * @returns The element, or nothing while the network's traffic is not drawn.
 */
function NetworkAreaButton(props: {
  layers: TrafficLayers | null
  whole: boolean
  onToggle: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (props.layers?.drawNetwork !== true) return null
  const whole = props.whole
  const label = whole ? t('flightMap.showNearbyTraffic') : t('flightMap.showWholeNetwork')
  return (
    <ToggleControl on={whole} label={label} title={label} onClick={props.onToggle}>
      <Globe />
    </ToggleControl>
  )
}

/**
 * The shared switch for the ATC layer: the staffed centre and approach areas and airports of the chosen network. Hidden while no network
 * is chosen; disabled for IVAO until a VID is entered, as the traffic button is. It has a switch of its own: traffic and ATC can show
 * together.
 *
 * @param props The layers (the switch's state), the ATC topic (which network and whether it needs a VID), and the toggle.
 * @returns The element, or nothing.
 */
function AtcButton(props: {
  layers: TrafficLayers | null
  atc: NetworkAtc | null
  onToggle: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const network = props.atc?.network
  if (!network) return null
  const name = NETWORK_NAMES[network]
  const needsVid = props.atc?.state === 'needsVid'
  const on = props.layers?.atcOn === true && !needsVid
  const label = on ? t('flightMap.hideAtc', { network: name }) : t('flightMap.showAtc', { network: name })
  return (
    <ToggleControl
      on={on}
      label={label}
      title={needsVid ? t('flightMap.atcNeedsVid') : label}
      onClick={props.onToggle}
      disabled={needsVid}
    >
      <RadioTower />
    </ToggleControl>
  )
}

/**
 * The shared switch for the sim's own traffic (BeyondATC's aircraft and any other AI traffic). It and the network's button switch each
 * other off (Callum, 2026-10-29), which main does, so this only shows the switch and sends the press.
 *
 * @param props The layers (the switch's state) and the toggle.
 * @returns The element.
 */
function SimTrafficButton(props: { layers: TrafficLayers | null; onToggle: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const on = props.layers?.simOn === true
  const label = on ? t('flightMap.hideSimTraffic') : t('flightMap.showSimTraffic')
  return (
    <ToggleControl on={on} label={label} title={label} onClick={props.onToggle}>
      <PlaneTakeoff />
    </ToggleControl>
  )
}

/**
 * The buttons that switch layers on the map: VFR, the network's traffic, the sim's own traffic, ATC and the taxi chart.
 *
 * @param props Whether live and each toggle's state and handler.
 * @returns The buttons, to go in the column or behind the one Layers button.
 */
function LayerControls(props: LayerControlProps): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <>
      {props.live && (
        <ToggleControl
          on={props.vfrEnabled}
          label={props.vfrEnabled ? t('flightMap.hideVfrOverlay') : t('flightMap.showVfrOverlay')}
          title={props.vfrEnabled ? t('flightMap.hideVfrOverlay') : t('flightMap.showVfrOverlayTitle')}
          onClick={props.onToggleVfr}
        >
          <Radar />
        </ToggleControl>
      )}
      {props.live && props.networkTraffic && (
        <>
          <NetworkTrafficButton {...props.networkTraffic} />
          <NetworkAreaButton
            layers={props.networkTraffic.layers}
            whole={props.networkTraffic.whole}
            onToggle={props.networkTraffic.onToggleWhole}
          />
          {/* Offered unless switched off in Settings; like the network's button, not before the topics arrive. */}
          {props.networkTraffic.layers?.simOffered && (
            <SimTrafficButton
              layers={props.networkTraffic.layers}
              onToggle={props.networkTraffic.onToggleSim}
            />
          )}
          <AtcButton
            layers={props.networkTraffic.layers}
            atc={props.networkTraffic.atc}
            onToggle={props.networkTraffic.onToggleAtc}
          />
        </>
      )}
      <ToggleControl
        on={props.taxiChartEnabled}
        label={props.taxiChartEnabled ? t('flightMap.hideTaxiChart') : t('flightMap.showTaxiChart')}
        title={props.taxiChartEnabled ? t('flightMap.hideTaxiChart') : t('flightMap.showTaxiChartTitle')}
        onClick={props.onToggleTaxiChart}
      >
        <Waypoints />
      </ToggleControl>
    </>
  )
}

/**
 * One Layers button that opens the layer buttons in a row, for a small screen (the phone): the column stays short.
 *
 * @param props The layer buttons' props.
 * @returns The element.
 */
function LayersMenu(props: LayerControlProps): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          className={MAP_CONTROL_BUTTON_CLASS_NAME}
          aria-label={t('flightMap.layers')}
          title={t('flightMap.layers')}
        >
          <Layers />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="flex w-auto flex-wrap gap-1.5 p-1.5">
        <LayerControls {...props} />
      </PopoverContent>
    </Popover>
  )
}

/**
 * The column of buttons at the map's top right: follow, the layers, and zoom. On the PC a glass column with the layers behind one Layers
 * button that opens a panel of layer switches (board 09); on the phone (folded layers) the finger-sized buttons, the layers behind one
 * button that opens a row of them.
 *
 * @param props Whether live; each toggle's state and handler; the zoom handlers; and how far down the map the column starts.
 * @returns The element.
 */
export function MapControls(
  props: LayerControlProps & {
    /** Fold the layer buttons behind one Layers button (the phone). */
    foldLayers?: boolean
    followEnabled: boolean
    onToggleFollow: () => void
    onZoomIn: () => void
    onZoomOut: () => void
    /** Where the column's top sits, in px from the map's top: below a page's cards when they span the map (Track at 760). */
    topPx?: number
    /** Key, at the column's head (a Logbook flight's map, board 14). Not on the phone. */
    keySlot?: React.ReactNode
  }
): React.JSX.Element {
  const { t } = useTranslation()
  const followLabel = props.followEnabled ? t('flightMap.stopCentering') : t('flightMap.centerOnAircraft')
  const phone = props.foldLayers === true
  const buttonClass = phone ? undefined : GLASS_COLUMN_BUTTON_CLASS_NAME
  return (
    // On the phone (folded layers) the buttons are finger-sized; the zoom buttons stay, as pinching is not always the easier way.
    <div
      className={cn(
        'absolute right-3 flex flex-col gap-1.5',
        phone ? 'top-3 gap-2 [&_button]:size-11' : 'glass-panel right-4 z-10 gap-1 p-1.5'
      )}
      style={phone ? undefined : { top: props.topPx ?? 16 }}
      data-testid="map-controls"
    >
      {!phone && props.keySlot && (
        <>
          {props.keySlot}
          <hr className="mx-1 border-border" />
        </>
      )}
      {props.live && (
        <ToggleControl
          on={props.followEnabled}
          label={followLabel}
          title={followLabel}
          offClassName={buttonClass}
          onClick={props.onToggleFollow}
        >
          {props.followEnabled ? <LocateFixed /> : <Locate />}
        </ToggleControl>
      )}
      {phone ? (
        <LayersMenu {...props} />
      ) : (
        <>
          <LayersPanel {...props} buttonClassName={buttonClass} />
          <hr className="mx-1 border-border" />
        </>
      )}
      <ZoomControl label={t('flightMap.zoomIn')} onZoom={props.onZoomIn} className={buttonClass}>
        <ZoomIn />
      </ZoomControl>
      <ZoomControl label={t('flightMap.zoomOut')} onZoom={props.onZoomOut} className={buttonClass}>
        <ZoomOut />
      </ZoomControl>
    </div>
  )
}

/**
 * The live map's IAS, altitude and heading pill at the bottom left. The altitude reads
 * pressure or true altitude by phase, as the aircraft's own PFD would (display-altitude.ts).
 *
 * @param props The live telemetry (null before the sim connects), the flight's phase, and the
 *   OFP's transition altitude and level.
 * @returns The element.
 */
function TelemetryReadout(props: {
  telemetry: SimTelemetry | null | undefined
  phase: FlightPhase | undefined
  transition: TransitionAltitudes | null
  /** On the phone: just the three figures, in a small panel, with no words between them. */
  compact?: boolean
  /** On the PC's glass pill, the three figures alone too (Track at 760, board 09). */
  figuresOnly?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const { telemetry } = props
  const na = t('flightMap.na')
  const speed = telemetry ? `${Math.round(msToKt(telemetry.indicatedAirspeedMs))} kt` : na
  const altitude = telemetry
    ? `${Math.round(
        displayAltitude(
          {
            altitudeM: telemetry.altitudeM,
            pressureAltitudeM: telemetry.pressureAltitudeM,
            phase: props.phase ?? 'cruise'
          },
          props.transition
        ).valueFt
      ).toLocaleString(appLocale())} ft`
    : na
  const heading = telemetry ? `${Math.round(telemetry.headingTrueDeg)}°` : na
  if (props.compact) {
    return (
      <div className="absolute bottom-3 left-3 rounded-lg bg-popover/90 px-3 py-1.5 font-mono text-[13px] text-popover-foreground backdrop-blur-sm">
        {speed} · {altitude} · {heading}
      </div>
    )
  }
  return (
    <div className={`absolute bottom-4 left-4 z-10 ${GLASS_PILL_CLASS_NAME}`} data-testid="map-readout">
      {props.figuresOnly ? (
        `${speed} · ${altitude} · ${heading}`
      ) : (
        <>
          {t('flightMap.speed')} {speed} · {t('flightMap.altitude')} {altitude} · {t('flightMap.heading')}{' '}
          {heading}
        </>
      )}
    </div>
  )
}

/**
 * The VFR overlay's nearest-airfield pill, the first of the top-left pills.
 *
 * @param props The nearest airfield's text.
 * @returns The element.
 */
function NearestAirfieldPill(props: { text: string }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className={`max-w-full truncate ${PILL_CLASS_NAME}`} aria-label={t('flightMap.nearestAirfield')}>
      {t('flightMap.nearest')} {props.text}
    </div>
  )
}

/**
 * The taxi chart's loading pill at the bottom right, above a page's sheet.
 *
 * @param props The airport whose chart is loading.
 * @returns The element.
 */
function TaxiChartLoadingPill(props: { icao: string; phone?: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const label = t('flightMap.loadingTaxiChart', { icao: props.icao })
  return (
    // On the PC above the Key button at the bottom right, and above a page's sheet (--map-bottom-inset, set by FlightMap's `sheet`).
    <div
      className={cn(
        'absolute',
        props.phone ? 'right-3 bottom-3' : 'right-4 bottom-[calc(var(--map-bottom-inset,0px)+4rem)]',
        PILL_CLASS_NAME
      )}
      aria-label={label}
    >
      {label}
    </div>
  )
}

/**
 * @param traffic The network traffic topic.
 * @returns The translation key of the pill to show, or null when there is nothing to say.
 */
function trafficProblemKey(traffic: NetworkTraffic | null | undefined): string | null {
  if (traffic?.state === 'unavailable') return 'flightMap.networkTrafficUnavailable'
  return null
}

/**
 * Says the sim's own traffic cannot be read, while the layer is meant to draw.
 *
 * @param props The layers and the sim traffic topic.
 * @returns The pill, or nothing.
 */
function SimTrafficPill(props: {
  layers?: TrafficLayers | null
  traffic?: SimTraffic | null
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (props.layers?.drawSim !== true || props.traffic?.state !== 'unavailable') return null
  return <div className={PILL_CLASS_NAME}>{t('flightMap.simTrafficUnavailable')}</div>
}

/**
 * Says the ATC layer cannot be drawn, while it is meant to.
 *
 * @param props The layers and the ATC topic.
 * @returns The pill, or nothing.
 */
function AtcPill(props: {
  layers?: TrafficLayers | null
  atc?: NetworkAtc | null
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const network = props.atc?.network
  if (!network || props.layers?.drawAtc !== true || props.atc?.state !== 'unavailable') return null
  return (
    <div className={PILL_CLASS_NAME}>
      {t('flightMap.atcUnavailable', { network: NETWORK_NAMES[network] })}
    </div>
  )
}

/**
 * The pills at the map's top left, one under another so they never cover each other: the nearest airfield (VFR overlay on), then why the
 * network's or the sim's traffic can't be shown.
 *
 * @param props Whether live, the VFR overlay's state, and the two traffic topics.
 * @returns The column, or nothing on a map that is not live.
 */
function TopLeftPills(props: {
  live: boolean
  /** On the phone the Procedures chip sits at the very top left, so the pills start under it. */
  belowChip?: boolean
  /** On the PC, where the column starts, in px from the map's top (below a page's cards); 12 when the page puts nothing there. */
  topPx?: number
  vfr: { enabled: boolean; nearestText: string | null }
  traffic?: NetworkTraffic | null
  simTraffic?: { layers: TrafficLayers | null; traffic: SimTraffic | null }
  atc?: { layers: TrafficLayers | null; atc: NetworkAtc | null }
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (!props.live) return null
  const trafficProblem = trafficProblemKey(props.traffic)
  return (
    <div
      className={cn(
        'absolute left-3 flex max-w-[calc(100%-4.5rem)] flex-col items-start gap-1.5',
        props.belowChip && 'top-[4.25rem]'
      )}
      style={props.belowChip ? undefined : { top: props.topPx ?? 12 }}
    >
      {props.vfr.enabled && props.vfr.nearestText && <NearestAirfieldPill text={props.vfr.nearestText} />}
      {trafficProblem && props.traffic?.network && (
        <div className={PILL_CLASS_NAME}>
          {t(trafficProblem, { network: NETWORK_NAMES[props.traffic.network] })}
        </div>
      )}
      <SimTrafficPill {...props.simTraffic} />
      <AtcPill {...props.atc} />
    </div>
  )
}

/**
 * The pills over the map: live telemetry, the nearest airfield (VFR overlay on), the taxi
 * chart's loading state, and the approximate-route caption.
 *
 * @param props Whether live, with its telemetry, phase and transition; the VFR overlay's and
 *   taxi chart's state; and whether the route is approximate.
 * @returns The element.
 */
export function MapPills(props: {
  live: boolean
  telemetry: SimTelemetry | null | undefined
  phase: FlightPhase | undefined
  transition: TransitionAltitudes | null
  vfr: { enabled: boolean; nearestText: string | null }
  taxiChart: { enabled: boolean; loadingIcao: string | null }
  routeIsApproximate: boolean
  /** The phone's map: the readout is the three figures alone, and the top-left pills start under the Procedures chip. */
  phone?: boolean
  /** The network traffic's state, for the pill that says it cannot be shown. */
  traffic?: NetworkTraffic | null
  /** The sim traffic's state and the layers, for the pill that says the sim cannot be read. */
  simTraffic?: { layers: TrafficLayers | null; traffic: SimTraffic | null }
  /** The ATC layer's topic and the layers, for the pill that says it cannot be drawn. */
  atc?: { layers: TrafficLayers | null; atc: NetworkAtc | null }
  /** Where the top-left pills start, in px from the map's top (FlightMap's overlayTopPx). */
  pillsTopPx?: number
  /** The PC's readout with the three figures alone (a narrow window). */
  figuresOnly?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const { live, vfr, taxiChart } = props
  return (
    <>
      {live && (
        <TelemetryReadout
          telemetry={props.telemetry}
          phase={props.phase}
          transition={props.transition}
          compact={props.phone}
          figuresOnly={props.figuresOnly}
        />
      )}
      <TopLeftPills
        live={live}
        belowChip={props.phone}
        topPx={props.pillsTopPx}
        vfr={vfr}
        traffic={props.traffic}
        simTraffic={props.simTraffic}
        atc={props.atc}
      />
      {taxiChart.enabled && taxiChart.loadingIcao && (
        <TaxiChartLoadingPill icao={taxiChart.loadingIcao} phone={props.phone} />
      )}
      {props.routeIsApproximate && (
        <div className="absolute bottom-3 left-3 rounded-full border border-border bg-popover/85 px-3 py-1 text-xs text-muted-foreground backdrop-blur-sm">
          {t('flightMap.approximateRoute')}
        </div>
      )}
    </>
  )
}
