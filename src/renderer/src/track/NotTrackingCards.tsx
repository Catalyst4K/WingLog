/**
 * Track's cards while nothing is tracked (board 09): the free-flight card and the airborne or moving prompt, each planned flight with
 * Start tracking and Cancel flight, and on a client whose sim PC has no sim, "No flight on the sim PC".
 */

import { useTranslation } from 'react-i18next'
import type { Aircraft, LogbookFlight, SimTelemetry } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { StatusLight } from '@/components/StatusLight'
import { PANEL_OPENER_CLASS } from '../dispatch/panel-classes'
import { displayIcao } from '../display-icao'
import { flightLabel } from '../flight-label'
import { asyncHandler } from '../report-error'
import { FlightIdentity } from './TrackCards'
import type { FreeFlightBanner } from './use-track-state'

/** A glass card's title, under the 3 px ink rule that opens it. */
const CARD_TITLE_CLASS = `m-0 font-display text-[17px] leading-snug font-bold tracking-[-0.01em] ${PANEL_OPENER_CLASS}`

/**
 * What a page with no flight offers for a free flight: the free-flight card (the sim PC, or a client whose sim PC has the sim), the
 * "No flight on the sim PC" card (a client whose sim PC hasn't), or nothing (a flight is planned).
 */
export type FreeFlightOffer = 'offer' | 'noFlightOnSimPc' | 'none'

/**
 * One planned flight: "Planned" (with, while automatic start is on, that it starts by itself), the flight and its aircraft, and Cancel
 * flight set apart from Start tracking.
 *
 * @param props The flight, its fleet aircraft, whether automatic start is on, whether a start is under way, and the handlers.
 * @returns The element.
 */
function PlannedCard(props: {
  flight: LogbookFlight
  aircraft: Aircraft | undefined
  autoStart: boolean
  starting: boolean
  onStart: (flightId: number) => Promise<void>
  onCancel: (flightId: number, label: string) => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation()
  const { flight } = props
  const label = flightLabel(flight)
  const aircraft = [props.aircraft?.icaoType, props.aircraft?.registration].filter(Boolean).join(' · ')
  return (
    <section className="glass-panel flex flex-col gap-3 px-4 pt-3 pb-4" aria-label={label}>
      <div className={`flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 ${PANEL_OPENER_CLASS}`}>
        <h2 className="m-0 font-display text-[17px] font-bold tracking-[-0.01em]">
          {t('trackView.plannedTitle')}
        </h2>
        {props.autoStart && (
          <span className="text-sm text-muted-foreground">{t('trackView.startsByItself')}</span>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <FlightIdentity
          flightNumber={label}
          aircraft={props.aircraft}
          route={
            flight.hasOfp ? `${displayIcao(flight.depIcao)} → ${displayIcao(flight.arrIcao)}` : undefined
          }
        />
        {aircraft && <span className="font-mono text-sm text-muted-foreground">{aircraft}</span>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <Button
          type="button"
          variant="destructive"
          onClick={asyncHandler('TrackView handleCancelPlanned', () => props.onCancel(flight.id, label))}
        >
          {t('trackView.cancelFlight')}
        </Button>
        <Button
          type="button"
          className="font-semibold"
          disabled={props.starting}
          onClick={asyncHandler('TrackView handleStart', () => props.onStart(flight.id))}
        >
          {t('trackView.startTracking')}
        </Button>
      </div>
    </section>
  )
}

/**
 * Nothing tracked: the free-flight card and the prompt when the sim's aircraft is already moving, or the client's "No flight on the sim
 * PC"; and each planned flight.
 *
 * @param props The banner, the telemetry it describes, what to offer for a free flight, the planned flights and fleet, whether
 *   automatic start is on, and the handlers.
 * @returns The element.
 */
export function NotTrackingCards(props: {
  banner: FreeFlightBanner
  telemetry: SimTelemetry | null | undefined
  freeFlight: FreeFlightOffer
  plannedFlights: LogbookFlight[]
  aircraft: Aircraft[]
  autoStart: boolean
  starting: boolean
  /** The procedures row, on its own glass card under the others (null with no flight and no plan to show). */
  toolbar: React.ReactNode
  onOpenFreeFlight: () => void
  onOpenDispatch?: () => void
  onStart: (flightId: number) => Promise<void>
  onCancelPlanned: (flightId: number, label: string) => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation()
  const aircraftName = props.telemetry?.atcId || t('trackView.anAircraft')
  return (
    <>
      {props.freeFlight === 'offer' && props.plannedFlights.length === 0 && (
        <section className="glass-panel px-4 pt-3 pb-4">
          <h2 className={CARD_TITLE_CLASS}>{t('trackView.flyingSomethingAlready')}</h2>
          <div className="mt-2 flex items-center justify-between gap-4">
            <p className="m-0 text-sm text-foreground">{t('trackView.startTrackingNoPlanNeeded')}</p>
            <Button type="button" variant="outline" size="sm" onClick={props.onOpenFreeFlight}>
              {t('trackView.freeFlight')}
            </Button>
          </div>
        </section>
      )}

      {props.freeFlight === 'offer' && props.banner.show && !props.banner.dismissed && (
        <section className="glass-panel flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <p className="m-0 flex items-center gap-2.5 text-sm text-foreground">
            <StatusLight state="amber" />
            {props.telemetry?.onGround
              ? t('trackView.movingOnGroundBanner', { aircraft: aircraftName })
              : t('trackView.airborneBanner', { aircraft: aircraftName })}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={props.banner.dismiss}>
              {t('trackView.notNow')}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={props.onOpenFreeFlight}>
              {t('trackView.startTracking')}
            </Button>
          </div>
        </section>
      )}

      {props.freeFlight === 'noFlightOnSimPc' && props.plannedFlights.length === 0 && (
        <section className="glass-panel px-4 pt-3 pb-4">
          <h2 className={CARD_TITLE_CLASS}>{t('trackView.noFlightOnSimPc')}</h2>
          <div className="mt-2 flex items-center justify-between gap-4">
            <p className="m-0 text-sm text-foreground">{t('trackView.noFlightOnSimPcBody')}</p>
            <Button type="button" variant="outline" size="sm" onClick={props.onOpenDispatch}>
              {t('trackView.openDispatch')}
            </Button>
          </div>
        </section>
      )}

      {props.plannedFlights.map((f) => (
        <PlannedCard
          key={f.id}
          flight={f}
          aircraft={props.aircraft.find((a) => a.id === f.aircraftId)}
          autoStart={props.autoStart}
          starting={props.starting}
          onStart={props.onStart}
          onCancel={props.onCancelPlanned}
        />
      ))}

      {props.toolbar && <div className="glass-panel px-4 py-3">{props.toolbar}</div>}
    </>
  )
}
