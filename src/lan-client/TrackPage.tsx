/** The Track page: the live map of the flight, under one slim header: the flight, its times and the procedures as a chip. */

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import type {
  FlightPhase,
  LanFlight,
  LanFlightSnapshot,
  MapLanguage,
  ProcedureSelection,
  SimTelemetry,
  TrackPoint
} from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { StatusLight } from '@/components/StatusLight'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { FlightMap } from '@/FlightMap'
import { realIcao } from '@/display-icao'
import {
  computeTrackTimes,
  formatDuration,
  formatElapsed,
  formatUtcTime,
  type TrackTimes
} from '@/track-times'
import { ProcedureSelector } from '@/ProcedureSelector'
import { PhaseLights } from '@/track/PhaseLights'
import { PlanMark } from '@/components/PlanMark'
import { AirlineLogo } from '@/AirlineLogo'
import { AtcClearanceDialog } from '@/app/AppDialogs'
import { useAtcClearancePrompt } from '@/app/use-prompts'
import { AutoTuneOnlineWarning } from '@/online/AutoTuneOnlineWarning'
import { OnlineAtcSection } from '@/online/OnlineAtc'
import { OnlineBadge } from '@/online/OnlineBadge'
import type { ProcedureAirports } from '@shared/procedure-selection'
import { parseTransitionAltitudes } from '@shared/route'
import type { LanConnection, LanLinkState } from '@shared/lan-connection'
import { SIM_REACH_TEXT, simReach, simReachLight } from '@/components/sim-reach'
import { useLinkState, useTopic } from './use-link'
import { usePlannedWaypoints } from './use-planned-route'
import { useProcedureChoice } from './use-procedure-choice'
import { useReportTaxiRoute } from './use-reports'

/**
 * Starts the map's attribution as just its (i) button. MapLibre opens it across the bottom edge on a wide enough screen, which on a phone
 * covers the speed and altitude readout; the licence text is still one tap away.
 */
function useCollapsedAttribution(): void {
  useEffect(() => {
    const collapse = (): void => {
      for (const el of document.querySelectorAll('.maplibregl-ctrl-attrib.maplibregl-compact-show')) {
        el.classList.remove('maplibregl-compact-show')
        el.removeAttribute('open')
      }
    }
    collapse()
    const observer = new MutationObserver(collapse)
    observer.observe(document.body, { childList: true, subtree: true })
    // Only the first opening is undone: once the pilot taps (i), the text stays as they left it.
    const stop = window.setTimeout(() => observer.disconnect(), 5000)
    return () => {
      window.clearTimeout(stop)
      observer.disconnect()
    }
  }, [])
}

/**
 * The flight's route as the header writes it.
 *
 * @param flight The flight being tracked.
 * @returns "EGLL → VHHH", with a dash for an end that is not a real airport.
 */
function routeText(flight: LanFlight): string {
  return `${realIcao(flight.depIcao) ?? '—'} → ${realIcao(flight.arrIcao) ?? '—'}`
}

/**
 * The route in the header's mono face, never cut short.
 *
 * @param props The route.
 * @returns The element.
 */
function RouteText({ route }: { route: string }): React.JSX.Element {
  return <span className="font-mono text-[13px] font-medium whitespace-nowrap text-foreground">{route}</span>
}

/**
 * The flight at a glance along the top: the airline's logo and the flight number in Golos (or, for a flight with no number, the route),
 * then the phase as dots and its name, and the online badge while the pilot is online. A flight number puts the route on the line below
 * (`FlightHeader`), so a long number or the online badge never cuts it short; the aircraft's type is left to the PC. When the two groups
 * don't fit side by side, the second wraps whole.
 *
 * @param props The flight being tracked, its phase, whether it is past its landing (the second taxi light), and its number (null when it
 * has none, and then the route leads).
 * @returns The element.
 */
function FlightBanner({
  flight,
  phase,
  pastLanding,
  flightNumber
}: {
  flight: LanFlight
  phase: FlightPhase | undefined
  pastLanding: boolean
  flightNumber: string | null
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      <span className="flex items-center gap-2.5">
        <FlightAirlineMark flight={flight} />
        {flightNumber !== null ? (
          <span className="font-display text-[22px] leading-none font-bold tracking-[-0.02em] whitespace-nowrap">
            {flightNumber}
          </span>
        ) : (
          <RouteText route={routeText(flight)} />
        )}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <OnlineBadge />
        {phase && <PhaseLights phase={phase} pastLanding={pastLanding} compact />}
      </span>
    </div>
  )
}

function FlightAirlineMark({ flight }: { flight: LanFlight }): React.JSX.Element {
  const mark = flight.airlineMark
  if (!mark) return <AirlineLogo iata={flight.operatorIata} size={22} />
  const colour = mark.colour
  const rgb =
    colour && /^[#][a-fA-F0-9]{6}$/.test(colour)
      ? [1, 3, 5].map((offset) => parseInt(colour.slice(offset, offset + 2), 16))
      : null
  const darkText = rgb && rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114 > 140000
  return (
    <span
      role="img"
      aria-label={mark.name}
      title={mark.name}
      className="inline-flex size-[22px] shrink-0 items-center justify-center overflow-hidden rounded bg-primary text-[10px] font-semibold text-primary-foreground"
      style={rgb ? { backgroundColor: colour ?? undefined, color: darkText ? 'black' : 'white' } : undefined}
    >
      {mark.logo?.startsWith('data:image/png;base64,') ? (
        <img src={mark.logo} alt="" className="size-full" />
      ) : (
        mark.iata || mark.name.slice(0, 2).toUpperCase()
      )}
    </span>
  )
}

/**
 * How far the sim can be reached from the phone, as three dots and the word: red when the phone is not connected to the PC, amber when
 * it is but the PC has no sim connected, green when both are. The same lights as the twin's header.
 *
 * @param props The state of the phone's link to the PC, and the state of the PC's sim connection (undefined until the PC has said).
 * @returns The element.
 */
function SimLink({
  linkState,
  simState
}: {
  linkState: LanLinkState
  simState: string | undefined
}): React.JSX.Element {
  const { t } = useTranslation()
  const reach = simReach(linkState, simState)
  const sentence = t(SIM_REACH_TEXT[reach])
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5" data-state={reach} title={sentence}>
      <StatusLight state={simReachLight(linkState, simState)} count={3} />
      {t('lanPage.sim')}
      <span className="sr-only">{sentence}</span>
    </span>
  )
}

/**
 * ET, time remaining and ETA, as on the Track screen.
 *
 * @param props The readouts.
 * @returns The element, or nothing before there is anything to show.
 */
function TimesBanner({ times }: { times: TrackTimes }): React.JSX.Element | null {
  const { t } = useTranslation()
  if (times.elapsedMs === null && times.remainingMs === null && times.etaMs === null) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs whitespace-nowrap text-muted-foreground">
      <span>
        {t('trackView.times.et')}{' '}
        <span className="font-mono text-foreground">{formatElapsed(times.elapsedMs)}</span>
      </span>
      <span aria-hidden="true">·</span>
      <span>
        {t('trackView.times.remaining')}{' '}
        <span className="font-mono text-foreground">{formatDuration(times.remainingMs)}</span>
      </span>
      <span aria-hidden="true">·</span>
      <span>
        {t(times.etaIsPlanned ? 'trackView.times.etaPlanned' : 'trackView.times.eta')}{' '}
        <span className="font-display text-[15px] font-bold tracking-[-0.01em] text-foreground">
          {formatUtcTime(times.etaMs)}
        </span>
      </span>
    </div>
  )
}

/**
 * ET, time remaining and ETA, recalculated every second: ET has to tick on its own, since telemetry stops arriving while the sim is paused.
 *
 * @param args The route, the live telemetry, the recorded track and the scheduled arrival.
 * @returns The readouts.
 */
function useFlightTimes(args: {
  route: [number, number][]
  telemetry: SimTelemetry | undefined
  trackPoints: TrackPoint[]
  schedInUtc: string | null
}): TrackTimes {
  const { route, telemetry, trackPoints, schedInUtc } = args
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return computeTrackTimes({
    route,
    position: telemetry ? { lat: telemetry.latitude, lon: telemetry.longitude } : null,
    groundSpeedMs: telemetry?.groundSpeedMs ?? null,
    onGround: telemetry?.onGround ?? true,
    takeoffUtc: trackPoints.find((p) => !p.onGround)?.tsUtc ?? null,
    schedInUtc,
    now
  })
}

/**
 * @param props The link to the PC.
 * @returns The element: the flight view, started afresh for each flight so its procedure choices follow the flight.
 */
export function TrackPage({
  link,
  mapLanguage = 'en'
}: {
  link: LanConnection
  mapLanguage?: MapLanguage
}): React.JSX.Element {
  const snapshot = useSyncExternalStore(
    (notify) => link.onFlight(() => notify()),
    () => link.flight
  )
  return (
    <FlightView
      key={snapshot?.flight.flightId ?? 'none'}
      link={link}
      snapshot={snapshot}
      mapLanguage={mapLanguage}
    />
  )
}

/**
 * The procedures as a chip: what is chosen (the plan, so magenta), or "Nothing selected yet", and a tap opens the choice. The SID, STAR and
 * approach are saved with the flight by the PC.
 *
 * @param props The flight's airports, the choice, and what to do when it changes.
 * @returns The element.
 */
function ProceduresBar(props: {
  airports: ProcedureAirports
  selection: ProcedureSelection
  onSelectionChange: (next: ProcedureSelection) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const selectorProps = props
  const { selection } = selectorProps
  const chosen = [selection.sidIdent, selection.starIdent, selection.approachIdent]
    .filter(Boolean)
    .join(' · ')
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          aria-label={t('trackView.proceduresEllipsis')}
          className="absolute top-3 left-3 z-10 h-11 max-w-[calc(100%-5.5rem)] gap-2 rounded-lg bg-popover/90 px-3 font-mono text-[13px] font-normal backdrop-blur-sm hover:bg-popover"
        >
          {chosen ? (
            <PlanMark className="truncate font-mono text-[13px]">{chosen}</PlanMark>
          ) : (
            <span className="truncate text-muted-foreground">{t('trackView.nothingSelectedYet')}</span>
          )}
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('trackView.procedures')}</DialogTitle>
        </DialogHeader>
        <ProcedureSelector {...selectorProps} compact />
      </DialogContent>
    </Dialog>
  )
}

/**
 * The sim's readings, and whether the sim is gone. The PC keeps the last reading of a sim that has gone, and sends it to a phone that
 * connects later: while the sim is not connected there are no readings to show.
 *
 * @param link The link to the PC.
 * @returns The readings (undefined while there are none to show), whether the sim is not connected, and the sim's state (undefined until
 *   the PC has said).
 */
function useLiveTelemetry(link: LanConnection): {
  telemetry: SimTelemetry | undefined
  simGone: boolean
  simState: string | undefined
} {
  const status = useTopic(link, 'simConnectionStatus')
  const latest = useTopic(link, 'simTelemetry') as SimTelemetry | undefined
  const simGone = status !== undefined && status.state !== 'connected'
  return { telemetry: simGone ? undefined : latest, simGone, simState: status?.state }
}

/**
 * @param props The link, and the flight being tracked (null when none).
 * @returns The element.
 */
function FlightView(props: {
  link: LanConnection
  snapshot: LanFlightSnapshot | null
  mapLanguage: MapLanguage
}): React.JSX.Element {
  const { link, snapshot, mapLanguage } = props
  const { t } = useTranslation()
  // What the PC has chosen, kept in step with it: a choice made here is confirmed by the route it sends back, and sent again if not.
  const { selection, choose, unconfirmed } = useProcedureChoice(link, snapshot)
  const trackPoints = useSyncExternalStore(
    (notify) => link.onTrack(notify),
    () => link.track
  )
  const { telemetry, simGone, simState } = useLiveTelemetry(link)
  const linkState = useLinkState(link)
  const ofpJson = snapshot?.flight.ofpJson ?? null
  const depIcao = snapshot?.flight.depIcao
  const arrIcao = snapshot?.flight.arrIcao
  const airports = useMemo<ProcedureAirports | null>(
    () => (depIcao && arrIcao ? { depIcao, arrIcao, altnIcao: null, ofpJson } : null),
    [depIcao, arrIcao, ofpJson]
  )
  const waypoints = usePlannedWaypoints(link, snapshot)
  useReportTaxiRoute(link)
  const route = useMemo<[number, number][]>(() => waypoints.map((w) => [w.lon, w.lat]), [waypoints])
  const { sidIdent, starIdent, approachIdent } = selection
  const procedureNames = useMemo(
    () => ({ sid: sidIdent, star: starIdent, approach: approachIdent }),
    [sidIdent, starIdent, approachIdent]
  )
  const transition = useMemo(() => parseTransitionAltitudes(ofpJson), [ofpJson])
  const phase = trackPoints.at(-1)?.phase
  const times = useFlightTimes({
    route,
    telemetry,
    trackPoints,
    schedInUtc: snapshot?.flight.schedInUtc ?? null
  })
  useCollapsedAttribution()

  // A BeyondATC clearance that would change the procedures is offered here too, over whichever page is showing (this page stays
  // mounted, and the dialog is portalled). Update pushes the new choice to the PC like any other choice made here.
  const atcClearance = useAtcClearancePrompt(selection, (action) =>
    choose(typeof action === 'function' ? action(selection) : action)
  )

  return (
    <div className="flex h-full flex-col">
      {simGone && (
        <p role="status" className="bg-muted px-4 py-2 text-center text-sm text-muted-foreground">
          {t('lanPage.simGone')}
        </p>
      )}
      <AtcClearanceDialog
        clearance={atcClearance.pending}
        selection={selection}
        onAccept={atcClearance.onAccept}
        onDismiss={atcClearance.onDismiss}
      />
      <FlightHeader
        snapshot={snapshot}
        times={times}
        phase={phase}
        linkState={linkState}
        simState={simState}
        unconfirmed={unconfirmed}
      />
      <div className="relative min-h-0 flex-1">
        {snapshot && airports && (
          <ProceduresBar airports={airports} selection={selection} onSelectionChange={choose} />
        )}
        <FlightMap
          mapLanguage={mapLanguage}
          foldLayers
          live
          route={route}
          waypoints={waypoints}
          procedureNames={procedureNames}
          trackPoints={trackPoints}
          telemetry={snapshot ? (telemetry ?? null) : null}
          telemetryPhase={phase}
          telemetryTransition={transition}
          depIcao={realIcao(snapshot?.flight.depIcao)}
          arrIcao={realIcao(snapshot?.flight.arrIcao)}
        />
      </div>
    </div>
  )
}

/**
 * Everything above the map: a note when there is no flight, or the flight's banners and Procedures bar.
 *
 * @param props The flight, its times, and the procedures bar's props (null before the flight is known).
 * @returns The element.
 */
function FlightHeader(props: {
  snapshot: LanFlightSnapshot | null
  times: TrackTimes
  phase: FlightPhase | undefined
  linkState: LanLinkState
  simState: string | undefined
  unconfirmed: boolean
}): React.JSX.Element {
  const { snapshot, times } = props
  const { t } = useTranslation()
  // A flight number leads the header and sends the route to the line below; with none, the route leads.
  const flightNumber = snapshot?.flight.flightNumber || null
  return (
    <>
      {!snapshot && (
        <p role="status" className="bg-muted px-4 py-2 text-center text-sm text-muted-foreground">
          {t('lanPage.noFlight')}
        </p>
      )}
      {snapshot && (
        <div className="flex flex-col gap-1.5 border-b-[3px] border-foreground bg-card px-3.5 pt-3 pb-2">
          <FlightBanner
            flight={snapshot.flight}
            phase={props.phase}
            // The PC's stored touchdown time (`actualOnUtc`, written at every touchdown), not worked out from the track.
            pastLanding={snapshot.flight.actualOnUtc != null}
            flightNumber={flightNumber}
          />
          {flightNumber !== null ? (
            <>
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <RouteText route={routeText(snapshot.flight)} />
                <SimLink linkState={props.linkState} simState={props.simState} />
              </div>
              <TimesBanner times={times} />
            </>
          ) : (
            <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <TimesBanner times={times} />
              <SimLink linkState={props.linkState} simState={props.simState} />
            </div>
          )}
        </div>
      )}
      <AutoTuneOnlineWarning />
      <OnlineAtcSection />
      {snapshot && props.unconfirmed && (
        <p role="alert" className="border-b border-border bg-muted px-3 py-1.5 text-xs text-foreground">
          {t('trackView.choiceNotConfirmed')}
        </p>
      )}
    </>
  )
}
