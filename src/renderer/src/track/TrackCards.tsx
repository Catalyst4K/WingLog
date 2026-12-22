/** The Track tab's flying card (board 09: the flight, the phase, the ETA, More) and the end dialog. */

import { ChevronDown, ChevronUp } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ActiveTracking, Aircraft, LogbookFlight } from '@shared/ipc'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { AirlineLogo } from '../AirlineLogo'
import { displayIcao } from '../display-icao'
import { FreeFlightAirport } from '../FreeFlightAirport'
import { PrefileButtons } from '../online/PrefileButtons'
import { winglogApi } from '../data/winglog-api'
import { asyncHandler } from '../report-error'
import { formatDuration, formatElapsed, formatUtcTime, type TrackTimes } from '../track-times'
import { uiMemory } from '../ui-memory'
import { PhaseLights } from './PhaseLights'

/**
 * The flight's identity as board 09 draws it: the airline's logo, the flight number large and, for a flight with a plan, the route; a
 * free flight carries a "Free flight" tag instead.
 *
 * @param props The flight number, the fleet aircraft (for the logo), the route, and whether it is a free flight.
 * @returns The element.
 */
export function FlightIdentity(props: {
  flightNumber: string
  aircraft: Aircraft | undefined
  route?: string
  isFreeFlight?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <AirlineLogo iata={props.aircraft?.operatorIata ?? null} size={30} />
      <h2 className="m-0 font-display text-[32px] leading-[1.1] font-bold tracking-[-0.02em]">
        {props.flightNumber}
      </h2>
      {props.route && <span className="font-mono text-[15px]">{props.route}</span>}
      {props.isFreeFlight && (
        <span className="rounded-full border border-input px-2 py-0.5 text-xs">
          {t('trackView.freeFlight')}
        </span>
      )}
    </span>
  )
}

/**
 * The aircraft's type and registration, quiet: the fleet aircraft's, else what the sim reported for a flight tracked with no fleet
 * aircraft (free-flight-tracking.md's "don't add to fleet" option).
 *
 * @param aircraft The fleet aircraft, if any.
 * @param flight The flight, for what the sim reported.
 * @returns The text, or null when neither is known.
 */
function aircraftText(aircraft: Aircraft | undefined, flight: LogbookFlight | undefined): string | null {
  const icaoType = aircraft?.icaoType ?? flight?.simIcaoType
  const registration = aircraft?.registration ?? flight?.simRegistration
  const parts = [icaoType, registration].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}

/**
 * The ETA large in Golos, and with `withPlan` the plan's time for the same moment and how far the estimate is off the schedule
 * (track-times.ts) beside it.
 *
 * @param props The times, and whether to show the plan's time.
 * @returns The element.
 */
function EtaReadout(props: { times: TrackTimes; withPlan: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const { times } = props
  const vs = times.vsScheduleMin
  // The plan's time is the estimate less how far it is after the schedule.
  const planMs = times.etaMs !== null && vs !== null ? times.etaMs - vs * 60_000 : null
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 text-sm text-muted-foreground">
      <span>
        {t(times.etaIsPlanned ? 'trackView.times.etaPlanned' : 'trackView.times.eta')}{' '}
        <span className="ml-1 font-display text-[28px] font-bold tracking-[-0.02em] text-foreground">
          {formatUtcTime(times.etaMs)}
        </span>
      </span>
      {props.withPlan && planMs !== null && !times.etaIsPlanned && (
        <span className="font-mono">
          {t('trackView.times.plan')} {formatUtcTime(planMs)}
          {vs !== null && (
            <span className="ml-2 font-sans">
              (
              {vs === 0
                ? t('trackView.times.onTime')
                : t('trackView.times.vsSchedule', { value: `${vs > 0 ? '+' : '−'}${Math.abs(vs)}` })}
              )
            </span>
          )}
        </span>
      )}
    </div>
  )
}

/**
 * The quiet line of facts under the flight: the aircraft, how long it has flown, how long is left and how far.
 *
 * @param props The aircraft's text and the times.
 * @returns The element.
 */
function FlightFacts(props: { aircraft: string | null; times: TrackTimes }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const { times } = props
  const remainingNm = times.remainingNm === null ? null : Math.round(times.remainingNm)
  return (
    <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm text-muted-foreground">
      {props.aircraft && <span className="font-mono">{props.aircraft}</span>}
      <span>
        {t('trackView.times.flown')}{' '}
        <span className="font-mono text-foreground">{formatElapsed(times.elapsedMs)}</span>
      </span>
      <span>
        {t('trackView.times.toGo')}{' '}
        <span className="font-mono text-foreground">{formatDuration(times.remainingMs)}</span>
      </span>
      {remainingNm !== null && (
        <span className="font-mono text-foreground">
          {new Intl.NumberFormat(i18n.language).format(remainingNm)}{' '}
          {t('home.totals.nm', { count: remainingNm })}
        </span>
      )}
    </div>
  )
}

/**
 * More, or Less once open: shows and hides the flight's facts and its Cancel, File and Finish buttons.
 *
 * @param props Whether the details are open, and the handler.
 * @returns The element.
 */
function DetailsToggle(props: { open: boolean; onToggle: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Button type="button" variant="ghost" size="sm" aria-expanded={props.open} onClick={props.onToggle}>
      {props.open ? t('trackView.less') : t('trackView.more')}
      {props.open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
    </Button>
  )
}

/**
 * The flight being tracked, as board 09 draws it: the flight, its phase, the ETA and More; then the procedures row (`toolbar`). More
 * opens the plan's time, the aircraft, Flown, To go, a free flight's airports, and Cancel flight set apart from File and Finish & save;
 * whether it is open is remembered (ui-memory.ts).
 *
 * @param props The tracking state, the flight and its aircraft, the times, the procedures row, whether the window is narrow, and the
 *   handlers.
 * @returns The element.
 */
export function ActiveFlightCard(props: {
  active: ActiveTracking
  flight: LogbookFlight | undefined
  label: string
  aircraft: Aircraft | undefined
  times: TrackTimes
  toolbar: React.ReactNode
  narrow: boolean
  /** True on a client that has lost the sim PC: the readings shown are the last it sent. */
  simPcAway?: boolean
  onCancel: () => Promise<void>
  onFinish: () => Promise<void>
  onAirportChanged: () => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation()
  const flight = props.flight
  const isFreeFlight = flight !== undefined && !flight.hasOfp
  const [detailsOpen, setDetailsOpen] = useState(uiMemory().trackDetailsOpen)
  const toggleDetails = (): void => {
    uiMemory().trackDetailsOpen = !detailsOpen
    setDetailsOpen(!detailsOpen)
  }
  const identity = (
    <FlightIdentity
      flightNumber={props.label}
      aircraft={props.aircraft}
      isFreeFlight={isFreeFlight}
      route={flight?.hasOfp ? `${displayIcao(flight.depIcao)} → ${displayIcao(flight.arrIcao)}` : undefined}
    />
  )
  const phase = <PhaseLights phase={props.active.phase} pastLanding={flight?.actualOnUtc != null} />
  const eta = <EtaReadout times={props.times} withPlan={detailsOpen} />
  const toggle = <DetailsToggle open={detailsOpen} onToggle={toggleDetails} />
  return (
    <section className="glass-panel flex flex-col gap-3 p-4" aria-label={t('trackView.flightInProgress')}>
      {props.narrow ? (
        // At 760 the flight and the ETA, then the phase and More (board 09).
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            {identity}
            {eta}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            {phase}
            {toggle}
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {identity}
          {phase}
          <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {eta}
            {toggle}
          </span>
        </div>
      )}
      {props.simPcAway && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {t('simPcAway.track')}
        </p>
      )}
      {detailsOpen && <FlightFacts aircraft={aircraftText(props.aircraft, flight)} times={props.times} />}
      {detailsOpen && isFreeFlight && (
        <div className="flex flex-wrap items-start gap-x-6 gap-y-2 border-t border-border pt-3">
          <FreeFlightAirport
            key={`dep-${flight.depIcao}`}
            kind="departure"
            icao={flight.depIcao}
            onChanged={asyncHandler('TrackView reload', props.onAirportChanged)}
          />
          <FreeFlightAirport
            key={`arr-${flight.arrIcao}`}
            kind="destination"
            icao={flight.arrIcao}
            onChanged={asyncHandler('TrackView reload', props.onAirportChanged)}
          />
        </div>
      )}
      <div className="border-t border-border pt-3">{props.toolbar}</div>
      {detailsOpen && (
        // Cancel flight can't be undone, so it sits apart, at the left (glass-shell.md step 4).
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <Button
            type="button"
            variant="destructive"
            onClick={asyncHandler('TrackView handleCancelActive', props.onCancel)}
          >
            {t('trackView.cancelFlight')}
          </Button>
          <div className="flex flex-wrap gap-2">
            {flight?.hasOfp && (
              <PrefileButtons file={(network) => winglogApi().onlinePrefileForFlight(flight.id, network)} />
            )}
            <Button
              type="button"
              className="font-semibold"
              onClick={asyncHandler('TrackView handleFinish', props.onFinish)}
            >
              {t('trackView.finishAndSave')}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}

/**
 * "Flight ended": a flight that completed on its own, by shutdown detection.
 *
 * @param props The completed flight's label (null to close), and the close handler.
 * @returns The element.
 */
export function FlightEndedDialog(props: { label: string | null; onClose: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const label = props.label ?? ''
  return (
    <AlertDialog open={props.label !== null} onOpenChange={(open) => !open && props.onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('trackView.flightEnded')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('trackView.autoDetectedComplete', { label: label.charAt(0).toUpperCase() + label.slice(1) })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction onClick={props.onClose}>{t('trackView.ok')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
