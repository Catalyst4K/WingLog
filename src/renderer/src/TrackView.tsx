/**
 * The Track tab: the flight's map fills the page and glass cards float on it (glass-map-pages.md step 1, board 09): the flight at the
 * top left, the map's buttons at the top right, the readout at the bottom left, Key and Profile at the bottom right. State is in
 * track/use-track-state.ts, cards in track/TrackCards.tsx and track/NotTrackingCards.tsx.
 */

import { ChevronDown, ChevronUp } from 'lucide-react'
import { winglogApi } from './data/winglog-api'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useCapabilities } from './app/capabilities-context'
import type {
  AltitudeUnit,
  DispatchOfp,
  LogbookFlight,
  MapLanguage,
  ProcedureSelection,
  SimTelemetry,
  WindSpeedUnit
} from '@shared/ipc'
import { FlightMap } from './FlightMap'
import { useConfirm } from './hooks/use-confirm'
import { realIcao } from './display-icao'
import { flightLabel } from './flight-label'
import type { ProcedureAirports } from '@shared/procedure-selection'
import { useShownRoute } from './use-shown-route'
import { useDefaultApproach } from './use-default-approach'
import { parseTransitionAltitudes, type TransitionAltitudes, type Waypoint } from '@shared/route'
import { StartFreeFlightDialog } from './StartFreeFlightDialog'
import { runAsync } from './report-error'
import { AutoTuneOnlineWarning } from './online/AutoTuneOnlineWarning'
import { useProfileAircraft } from './track/use-profile-aircraft'
import { RouteProfile } from './track/RouteProfile'
import { isDrawableProfile, routeProfile } from '@shared/route-profile'
import { ActiveFlightCard, FlightEndedDialog } from './track/TrackCards'
import { FlightToolbar } from './track/FlightToolbar'
import { NotTrackingCards, type FreeFlightOffer } from './track/NotTrackingCards'
import { useFlightOfp, useFreeFlightBanner, useTrackedFlights, useTrackTimes } from './track/use-track-state'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { simPcUnreachable, useHostLinkStatus } from './app/use-host-link'
import { simReach } from './components/sim-reach'
import { useNarrowWindow } from './hooks/use-narrow-window'
import { uiMemory } from './ui-memory'

/** The gap between the page's edge and the cards and the map's buttons (px). */
const OVERLAY_GAP_PX = 16
/** The gap between the cards and the map's overlays below them (px). */
const CARDS_TO_OVERLAY_PX = 8

/**
 * What a page with no flight offers for a free flight. A free flight is the sim's own aircraft, so the sim PC offers one, and a client
 * does while its sim PC has the sim (it starts there, glass-map-pages.md step 1b, D-G3); while the sim PC hasn't, a client says there is
 * no flight on it (decision 12, D-G2). Nothing until a client has read its link.
 *
 * @param isClient Whether this computer is a client.
 * @param link The client's link to its sim PC (null before it has been read).
 * @returns The offer.
 */
function freeFlightOffer(isClient: boolean, link: ReturnType<typeof useHostLinkStatus>): FreeFlightOffer {
  if (!isClient) return 'offer'
  if (link === null) return 'none'
  return simReach(link.state, link.hostSim ?? undefined) === 'ready' ? 'offer' : 'noFlightOnSimPc'
}

/**
 * The sim PC's (or this computer's) automatic start setting, for the planned card's note. Off until read, and when it can't be.
 *
 * @returns Whether automatic start is on.
 */
function useAutoStart(): boolean {
  const [autoStart, setAutoStart] = useState(false)
  useEffect(() => {
    let current = true
    runAsync(
      'TrackView settingsGetTracking',
      winglogApi()
        .settingsGetTracking()
        .then((settings) => {
          if (current) setAutoStart(settings?.autoStart === true)
        })
    )
    return () => {
      current = false
    }
  }, [])
  return autoStart
}

/**
 * Where the map's overlays start, below the cards: the pills at the top left always, the buttons at the top right too at 760, where the
 * cards span the map. Follows the cards' height as it changes.
 *
 * @param narrow Whether the window is narrow (the cards span the map).
 * @returns The ref for the cards' column, and the overlays' tops in px from the map's top.
 */
function useCardsInset(narrow: boolean): {
  cardsRef: (element: HTMLDivElement | null) => void
  overlayTopPx: { left: number; right: number }
} {
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const [height, setHeight] = useState(0)
  useEffect(() => {
    // No ResizeObserver in a test environment: the overlays stay at the top.
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  const belowCards = height > 0 ? OVERLAY_GAP_PX + height + CARDS_TO_OVERLAY_PX : OVERLAY_GAP_PX
  return {
    cardsRef: setElement,
    overlayTopPx: { left: belowCards, right: narrow ? belowCards : OVERLAY_GAP_PX }
  }
}

/**
 * Profile, at the map's bottom right beside Key: opens and closes the route profile above them. Its state is remembered (ui-memory.ts).
 *
 * @param props Whether the profile is open, and the handler.
 * @returns The element.
 */
function ProfileToggle(props: { open: boolean; onToggle: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Button
      type="button"
      variant="ghost"
      className="glass-panel h-10 px-4 font-semibold"
      aria-expanded={props.open}
      onClick={props.onToggle}
    >
      {t('trackView.profile.show')}
      {props.open ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
    </Button>
  )
}

/**
 * The route profile over the map, above Key and Profile, while it is open and the route has one.
 *
 * @param props Whether it shows, and the profile's waypoints, aircraft and altitude unit.
 * @returns The element, or nothing.
 */
function ProfileOverlay(props: {
  show: boolean
  waypoints: Waypoint[]
  aircraft: { lon: number; lat: number; altitudeFt: number } | null
  altitudeUnit: AltitudeUnit | undefined
}): React.JSX.Element | null {
  if (!props.show) return null
  return (
    <div className="absolute right-4 bottom-[4.5rem] left-4 z-10">
      <RouteProfile waypoints={props.waypoints} aircraft={props.aircraft} altitudeUnit={props.altitudeUnit} />
    </div>
  )
}

/**
 * The column the cards float in: at the top left as wide as its widest card (wide), or across the top (760). It scrolls inside itself
 * when the window is too short. BeyondATC's auto-tune warning opens it, on glass.
 *
 * @param props Its ref, whether the window is narrow, and the cards.
 * @returns The element.
 */
function CardsColumn({
  onElement,
  narrow,
  children
}: {
  onElement: (element: HTMLDivElement | null) => void
  narrow: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      ref={onElement}
      data-testid="track-cards"
      className={cn(
        'absolute top-4 z-10 flex max-h-[calc(100%-6rem)] flex-col gap-2 overflow-y-auto',
        narrow ? 'right-4 left-4' : 'left-4 w-fit max-w-[calc(100%-6.5rem)]'
      )}
    >
      <div className="glass-panel overflow-hidden empty:hidden">
        <AutoTuneOnlineWarning />
      </div>
      {children}
    </div>
  )
}

/**
 * The procedure choice Track shows and changes. A plan fetched for the next leg has its own, which a saved flight shown here must neither
 * show nor take.
 *
 * @param flight The saved flight shown, if any.
 * @param props Track's choice for it, and the draft's.
 * @returns The choice and what changes it.
 */
function shownChoice(
  flight: LogbookFlight | undefined,
  props: Pick<React.ComponentProps<typeof TrackView>, 'selection' | 'onSelectionChange' | 'draft'>
): { selection: ProcedureSelection; onSelectionChange: (next: ProcedureSelection) => void } {
  return !flight && props.draft ? props.draft : props
}

/**
 * The tracked flight, else the newest planned one, else the OFP Dispatch fetched last.
 *
 * @param flight The tracked flight, else the newest planned one.
 * @param flightOfp That flight's OFP text, once fetched.
 * @param previewOfp Dispatch's latest OFP, if any.
 * @returns The airports (and OFP) to show, or null.
 */
function previewAirports(
  flight: LogbookFlight | undefined,
  flightOfp: { flightId: number; ofpJson: string } | null,
  previewOfp: DispatchOfp | null | undefined
): ProcedureAirports | null {
  if (!flight) return previewOfp ?? null
  return {
    depIcao: flight.depIcao,
    arrIcao: flight.arrIcao,
    altnIcao: flight.altnIcao,
    ofpJson: flightOfp && flightOfp.flightId === flight.id ? flightOfp.ofpJson : null
  }
}

/**
 * The transition altitude and level of the plan shown, for the map readout's altitude (docs/plans/logbook-detail-improvements.md,
 * Phase 3). A Flight and a DispatchOfp both carry ofpJson; keyed on the string itself, not the `airports` object, which is new every
 * render.
 *
 * @param airports The airports and OFP shown, or null.
 * @returns The transition altitudes, or null without a plan.
 */
function useTransitionAltitudes(airports: ProcedureAirports | null): TransitionAltitudes | null {
  const ofpJson = airports?.ofpJson ?? null
  return useMemo(() => parseTransitionAltitudes(ofpJson), [ofpJson])
}

/**
 * The Track tab.
 *
 * @param props A planned OFP to preview, live telemetry, and the map language.
 * @returns The element.
 */
export function TrackView(props: {
  /** The OFP most recently fetched in Dispatch, not yet saved as a flight — last-resort
   *  preview so a route shows up here even before "Save as planned flight" is clicked. */
  previewOfp?: DispatchOfp | null
  /** Live sim telemetry, shown as a small overlay on the map. */
  telemetry?: SimTelemetry | null
  /** Language of the map's place names (Settings → UI). */
  mapLanguage?: MapLanguage
  /** The live procedure selection — lifted to App.tsx alongside dispatchOfp so Dispatch and
   *  Track always agree on what's currently chosen (docs/plans/navdata-without-navigraph.md,
   *  Phase 5). This is the real-world workflow the feature exists for: a pilot only learns
   *  the assigned runway/STAR/approach from ATC mid-descent, so the dropdowns need to be
   *  editable here, live, not just at Dispatch time. */
  selection: ProcedureSelection
  onSelectionChange: (next: ProcedureSelection) => void
  /** The choice of a plan fetched and not yet flown, which `previewOfp` is. It is shown and changed only while no saved flight is. */
  draft?: { selection: ProcedureSelection; onSelectionChange: (next: ProcedureSelection) => void }
  /** Called whenever a flight stops being current here — cancelled (active or planned),
   *  finished manually, or auto-completed via shutdown detection — so Dispatch's
   *  persisted OFP reference (which otherwise survives independently of this) can be
   *  cleared too, rather than going on claiming to reference a flight that's no longer
   *  in progress. */
  onFlightEnded?: () => void
  /** Wind unit for the Weather dialog's METARs (Settings). */
  windSpeedUnit?: WindSpeedUnit
  altitudeUnit?: AltitudeUnit
  /** Opens Dispatch: the client's "No flight on the sim PC" card. */
  onOpenDispatch?: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const isClient = useCapabilities().runMode === 'client'
  const hostLink = useHostLinkStatus(isClient)
  const autoStart = useAutoStart()
  const narrow = useNarrowWindow()
  const { cardsRef, overlayTopPx } = useCardsInset(narrow)
  const [profileOpen, setProfileOpen] = useState(uiMemory().routeProfileOpen)
  const tracked = useTrackedFlights(props.onFlightEnded)
  const { aircraft, flights, active, setActive, trackPoints, setTrackPoints, reload } = tracked
  const [starting, setStarting] = useState(false)
  const [confirm, confirmDialog] = useConfirm()
  const [freeFlightDialogOpen, setFreeFlightDialogOpen] = useState(false)

  const plannedFlights = flights.filter((f) => f.status === 'planned')
  const activeFlight = active ? flights.find((f) => f.id === active.flightId) : undefined
  const activeLabel = flightLabel(activeFlight)
  const banner = useFreeFlightBanner(props.telemetry, !!active || plannedFlights.length > 0)

  /**
   * Runs a tracking action that ends the current flight here, after the user confirms it.
   *
   * @param prompt The confirmation's title, description, label and style.
   * @param action The IPC call that ends it.
   */
  async function endFlight(
    prompt: Parameters<typeof confirm>[0],
    action: () => Promise<void>
  ): Promise<void> {
    if (!(await confirm(prompt))) return
    try {
      await action()
      await reload()
      props.onFlightEnded?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  async function handleStart(flightId: number): Promise<void> {
    setStarting(true)
    try {
      await winglogApi().trackingStart(flightId)
      setActive(await winglogApi().trackingGetActive())
      setTrackPoints([])
      await reload()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setStarting(false)
    }
  }

  /** Mirrors handleStart's post-start bookkeeping — the dialog itself already handled the
   *  IPC call and its own error reporting, this only runs on success. */
  async function handleFreeFlightStarted(): Promise<void> {
    setActive(await winglogApi().trackingGetActive())
    setTrackPoints([])
    await reload()
  }

  function handleOpenFreeFlight(): void {
    if (!props.telemetry) {
      toast.error(t('trackView.notConnected'))
      return
    }
    setFreeFlightDialogOpen(true)
  }

  const handleCancelActive = (): Promise<void> =>
    endFlight(
      {
        title: t('trackView.cancelFlightTitle', { label: activeLabel }),
        description: t('trackView.cancelActiveDescription'),
        confirmLabel: t('trackView.cancelFlight'),
        destructive: true
      },
      async () => {
        await winglogApi().trackingStop()
        setActive(null)
        setTrackPoints([])
      }
    )

  const handleFinish = (): Promise<void> =>
    endFlight(
      {
        title: t('trackView.finishFlightTitle', { label: activeLabel }),
        description: t('trackView.finishDescription'),
        confirmLabel: t('trackView.finishAndSave')
      },
      async () => {
        await winglogApi().trackingFinish()
        setActive(null)
        setTrackPoints([])
      }
    )

  const handleCancelPlanned = (id: number, label: string): Promise<void> =>
    endFlight(
      {
        title: t('trackView.cancelFlightTitle', { label }),
        description: t('trackView.cancelPlannedDescription'),
        confirmLabel: t('trackView.cancelFlight'),
        destructive: true
      },
      () => winglogApi().flightCancel(id)
    )

  // Before tracking starts, preview the most recently planned flight (flightList already
  // orders newest-first) so a freshly-dispatched plan shows up on the map immediately
  // rather than only after "Start tracking" is clicked. If nothing's been saved yet, fall
  // back to whatever OFP Dispatch most recently fetched — so the route (and the procedure
  // dropdowns below) show up here even before "Save as planned flight". Both a Flight and a
  // DispatchOfp structurally satisfy ProcedureAirports (depIcao/arrIcao/ofpJson), so no
  // conversion needed either way.
  const previewFlight = activeFlight ?? plannedFlights[0]
  const flightOfp = useFlightOfp(previewFlight)
  const airports = useMemo(
    () => previewAirports(previewFlight, flightOfp, props.previewOfp),
    [previewFlight, flightOfp, props.previewOfp]
  )
  // A saved flight's route is the one the main process built, as on a second screen; a plan that is not a flight yet is assembled here
  // with the current selection spliced in, by the function Dispatch's preview uses (docs/plans/navdata-without-navigraph.md, Phase 5).
  const { selection, onSelectionChange } = shownChoice(previewFlight, props)
  const liveWaypoints = useShownRoute(previewFlight, airports, selection)
  const profileAircraft = useProfileAircraft(props.telemetry, Boolean(active))
  const { sidIdent, starIdent, approachIdent } = selection
  const procedureNames = useMemo(
    () => ({ sid: sidIdent, star: starIdent, approach: approachIdent }),
    [sidIdent, starIdent, approachIdent]
  )
  // The approach is suggested here only for a plan that is not a flight yet (Dispatch's fetched OFP, previewed): for a saved flight the
  // main process suggests it, with its navdata, whichever page is open. Telemetry only arrives while the sim is connected, so this also
  // retries navdata that couldn't be fetched before it was.
  useDefaultApproach(
    airports,
    selection,
    onSelectionChange,
    liveWaypoints,
    props.telemetry != null,
    previewFlight === undefined
  )
  // Memoized so this stays reference-stable across renders liveWaypoints itself didn't
  // change on (e.g. a telemetry update ticking TrackView) — FlightMap's fit-bounds effect
  // keys off `route`'s identity, and an unmemoized `.map()` here recreated a "new" array on
  // every one of those renders, resetting the user's zoom mid-flight (real regression,
  // caught live: memoized everywhere else this pattern appears, LogbookView included).
  const route: [number, number][] = useMemo(() => liveWaypoints.map((w) => [w.lon, w.lat]), [liveWaypoints])
  const times = useTrackTimes({ active, activeFlight, route, trackPoints, telemetry: props.telemetry })

  const telemetryTransition = useTransitionAltitudes(airports)

  const toolbar =
    airports || active ? (
      <FlightToolbar
        airports={airports}
        selection={selection}
        onSelectionChange={onSelectionChange}
        windSpeedUnit={props.windSpeedUnit}
      />
    ) : null
  const showProfile = isDrawableProfile(routeProfile(liveWaypoints))
  const toggleProfile = (): void => {
    uiMemory().routeProfileOpen = !profileOpen
    setProfileOpen(!profileOpen)
  }

  return (
    <div className="relative h-full overflow-hidden">
      <h1 className="sr-only">{t('trackView.title')}</h1>

      <div className="absolute inset-0">
        <FlightMap
          live
          page
          figuresOnly={narrow}
          overlayTopPx={overlayTopPx}
          route={route}
          waypoints={liveWaypoints}
          procedureNames={procedureNames}
          trackPoints={trackPoints}
          // Only shown once tracking has officially started — before that the sim can hold
          // stale values from a previous session.
          telemetry={active ? props.telemetry : null}
          telemetryPhase={active?.phase}
          telemetryTransition={telemetryTransition}
          mapLanguage={props.mapLanguage}
          depIcao={realIcao(airports?.depIcao)}
          arrIcao={realIcao(airports?.arrIcao)}
          trackLoading={tracked.trackLoading}
          mapActions={showProfile && <ProfileToggle open={profileOpen} onToggle={toggleProfile} />}
        />
      </div>

      <CardsColumn onElement={cardsRef} narrow={narrow}>
        {active ? (
          <ActiveFlightCard
            active={active}
            flight={activeFlight}
            label={activeLabel}
            aircraft={aircraft.find((a) => a.id === activeFlight?.aircraftId)}
            times={times}
            toolbar={toolbar}
            narrow={narrow}
            simPcAway={simPcUnreachable(isClient, hostLink)}
            onCancel={handleCancelActive}
            onFinish={handleFinish}
            onAirportChanged={reload}
          />
        ) : (
          <NotTrackingCards
            banner={banner}
            telemetry={props.telemetry}
            freeFlight={freeFlightOffer(isClient, hostLink)}
            plannedFlights={plannedFlights}
            aircraft={aircraft}
            autoStart={autoStart}
            starting={starting}
            onOpenFreeFlight={handleOpenFreeFlight}
            toolbar={toolbar}
            onOpenDispatch={props.onOpenDispatch}
            onStart={handleStart}
            onCancelPlanned={handleCancelPlanned}
          />
        )}
      </CardsColumn>

      {/* The plan's altitude along the route, with the aircraft on it once it is flying. */}
      <ProfileOverlay
        show={showProfile && profileOpen}
        waypoints={liveWaypoints}
        aircraft={profileAircraft}
        altitudeUnit={props.altitudeUnit}
      />

      {confirmDialog}

      <StartFreeFlightDialog
        open={freeFlightDialogOpen}
        onOpenChange={setFreeFlightDialogOpen}
        telemetry={props.telemetry ?? null}
        aircraft={aircraft}
        onStarted={() => runAsync('TrackView handleFreeFlightStarted', handleFreeFlightStarted())}
      />

      <FlightEndedDialog label={tracked.completedLabel} onClose={() => tracked.setCompletedLabel(null)} />
    </div>
  )
}
