/** A flight's page (glass-map-pages.md step 2, board 14): the map fills it, a headline card floats on it, and a sheet scrolls up over it. */

import { winglogApi } from '../data/winglog-api'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type {
  Aircraft,
  Flight,
  LogbookFlight,
  LandingDistanceUnit,
  MapLanguage,
  WeightUnit
} from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { AddFlightToFleetDialog } from '../AddFlightToFleetDialog'
import { FlightMap } from '../FlightMap'
import { GsxInvoicesCard } from '../GsxInvoicesCard'
import { useConfirm } from '../hooks/use-confirm'
import { TrackToolsMenu } from './TrackToolsMenu'
import { asyncHandler, runAsync } from '../report-error'
import { airportName } from '../use-airport-name'
import { isFreeFlight } from './logbook-format'
import { FlightHeadline, FlightSummary } from './FlightSummary'
import { RouteLegend } from './RouteLegend'
import { useFlightPageLayout } from './use-flight-page-layout'
import { PaddedPage } from '../components/PaddedPage'
import { cn } from '@/lib/utils'
import { AltitudeChart, FuelChart, SpeedChart } from './FlightCharts'
import { LandingCard } from './LandingCard'
import { useFlightProfile, useFlightRoute, useFlightTrack, useTrackEstimate } from './use-flight-detail'

/** What the loader fetches before the page is shown. */
interface LoadedFlight {
  row: LogbookFlight
  flight: Flight | null
  airportNames: { dep: string | null; arr: string | null }
}

/**
 * Fetches the opened flight in full (OFP included) and its airports' names before showing it — the list rows are
 * LogbookFlight, which leave the ~90 KB OFP out (see LogbookFlight in ipc.ts).
 *
 * @param props FlightDetail's props, with the list row instead of the full flight.
 * @returns The element.
 */
export function FlightDetailLoader(
  props: Omit<React.ComponentProps<typeof FlightDetail>, 'flight' | 'airportNames'> & {
    /** The list's own row for this flight. A new object every time the list reloads (after
     *  linking an aircraft, say), which re-fetches the full flight so the detail never shows
     *  a stale copy — real bug caught by free-flight.spec.ts while building this. */
    listRow: LogbookFlight
  }
): React.JSX.Element {
  const { t } = useTranslation()
  const { listRow, ...rest } = props
  const [loaded, setLoaded] = useState<LoadedFlight | null>(null)
  // The id whose read failed, so the page says so rather than loading for ever.
  const [failedId, setFailedId] = useState<number | null>(null)
  useEffect(() => {
    let cancelled = false
    runAsync(
      'LogbookView logbookGetFlight',
      Promise.all([
        winglogApi().logbookGetFlight(listRow.id),
        airportName(listRow.depIcao),
        airportName(listRow.arrIcao)
      ]).then(
        ([flight, dep, arr]) => {
          if (!cancelled) setLoaded({ row: listRow, flight, airportNames: { dep, arr } })
        },
        (error: unknown) => {
          if (!cancelled) setFailedId(listRow.id)
          throw error
        }
      )
    )
    return () => {
      cancelled = true
    }
  }, [listRow])
  // Keeps showing the previous copy while a re-fetch for the same flight is in flight, rather
  // than flashing "Loading…" after every list reload.
  if (!loaded || loaded.row.id !== listRow.id) {
    const message = failedId === listRow.id ? t('errorBoundary.message') : t('logbookView.loading')
    return <FlightNotice message={message} onBack={props.onBack} />
  }
  if (!loaded.flight) return <FlightNotice message={t('logbookView.flightNotFound')} onBack={props.onBack} />
  return <FlightDetail {...rest} flight={loaded.flight} airportNames={loaded.airportNames} />
}

/**
 * What stands in for a flight's page while it can't be shown, with a way back.
 *
 * @param props What to say, and Back.
 * @returns The element.
 */
export function FlightNotice(props: { message: string; onBack: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <PaddedPage>
      <p className="text-sm text-muted-foreground">{props.message}</p>
      <Button variant="outline" size="sm" className="mt-3" onClick={props.onBack}>
        {t('logbookView.backToLogbook')}
      </Button>
    </PaddedPage>
  )
}

/**
 * A flight's page: the map fills it, framed in what the headline and the sheet leave clear; the headline card (Back, the flight, its
 * actions) floats at its top left; the sheet rests below the map and scrolls up over it, which stays put: the summary strip, the landing
 * beside the altitude, the speed beside the fuel, then the Ground services receipts.
 *
 * @param props The flight, its aircraft and the fleet, the units, and the navigation handlers.
 * @returns The element.
 */
function FlightDetail(props: {
  flight: Flight
  airportNames: LoadedFlight['airportNames']
  aircraft: Aircraft | undefined
  /** The full fleet — only needed to power AddFlightToFleetDialog's "link to existing"
   *  choice, unlike `aircraft` above (this flight's own linked aircraft, if any). */
  fleetAircraft: Aircraft[]
  weightUnit: WeightUnit
  landingDistanceUnit: LandingDistanceUnit
  mapLanguage?: MapLanguage
  onBack: () => void
  /** True when onBack returns to the Fleet aircraft this flight was opened from, rather
   *  than Logbook's own list — only changes the button label, not the navigation. */
  backToAircraft: boolean
  onDeleted: () => void
  /** Called after AddFlightToFleetDialog successfully links this flight to a fleet aircraft
   *  — the caller reloads its own flight/aircraft lists so the rest of the app (Fleet stats,
   *  the flights table) picks up the change immediately. */
  onAircraftLinked: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { flight, weightUnit } = props
  const { trackPoints, setTrackPoints } = useFlightTrack(flight.id)
  const { estimate, estimatedLines, setEstimate } = useTrackEstimate(flight.id)
  const [confirm, confirmDialog] = useConfirm()
  const [addToFleetOpen, setAddToFleetOpen] = useState(false)
  const { displayRoute, displayWaypoints, routeIsApproximate } = useFlightRoute(flight)
  const profile = useFlightProfile(flight.ofpJson, trackPoints)
  const [speedMode, setSpeedMode] = useState<'ias' | 'mach'>('ias')
  const hasProfile = profile.profile.length > 1
  const { onPage, onHeadline, narrow, restPx, overlayTopPx, sheet } = useFlightPageLayout()

  async function handleDelete(): Promise<void> {
    const ok = await confirm({
      title: t('logbookView.deleteFlightConfirmTitle'),
      description: t('logbookView.deleteFlightConfirmDescription', { count: trackPoints.length }),
      confirmLabel: t('logbookView.deleteFlight'),
      destructive: true
    })
    if (!ok) return
    try {
      // Deleting the aircraft's most recent flight would otherwise leave it parked at an
      // airport it never reached, so ask whether to put it back.
      const impact = await winglogApi().flightDeleteLocationImpact(flight.id)
      const revertLocation =
        impact != null &&
        (await confirm({
          title: t('logbookView.revertLocationTitle'),
          description: t('logbookView.revertLocationDescription', impact),
          confirmLabel: t('logbookView.revertLocationMoveBack', { icao: impact.revertIcao }),
          cancelLabel: t('logbookView.revertLocationKeep', { icao: impact.currentIcao })
        }))
      await winglogApi().flightDelete(flight.id, revertLocation)
      props.onDeleted()
      toast.success(t('logbookView.flightDeleted'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  async function handleViewOfpPdf(): Promise<void> {
    const opened = await winglogApi().logbookOpenOfpPdf(flight.id)
    if (!opened) toast.error(t('logbookView.noOfpPdfForFlight'))
  }

  // Only meaningful for flights dispatched with a planned fuel figure (SimBrief OFP) —
  // ad-hoc flights created directly from the Track view have no fuelPlannedKg.
  const fuelData =
    flight.fuelPlannedKg != null
      ? [
          { name: t('logbookView.fuelPlanned'), kg: flight.fuelPlannedKg },
          { name: t('logbookView.fuelActual'), kg: flight.fuelBurnKg ?? 0 }
        ]
      : null

  const free = isFreeFlight(flight) && flight.aircraftId == null
  const actions = (
    <>
      {flight.ofpJson && (
        <Button
          type="button"
          variant="outline"
          onClick={asyncHandler('LogbookView handleViewOfpPdf', handleViewOfpPdf)}
        >
          {t('logbookView.viewOfpPdf')}
        </Button>
      )}
      {free && (
        <Button type="button" variant="outline" onClick={() => setAddToFleetOpen(true)}>
          {t('logbookView.addToFleet')}
        </Button>
      )}
      <TrackToolsMenu
        flightId={flight.id}
        onCleaned={setTrackPoints}
        estimate={estimate}
        onEstimateChanged={setEstimate}
      />
      <span aria-hidden="true" className="mx-1 h-6 w-px bg-border" />
      <Button
        type="button"
        variant="destructive"
        onClick={asyncHandler('LogbookView handleDelete', handleDelete)}
      >
        {t('logbookView.deleteFlight')}
      </Button>
    </>
  )

  return (
    <div ref={onPage} className="relative h-full overflow-hidden">
      {/* The headline and the sheet come first, for the keyboard and screen readers; the map lies under them. The scroller lets the
          mouse through to the map wherever the headline and the sheet aren't. */}
      <div
        className="pointer-events-none absolute inset-0 z-10 overflow-y-auto"
        data-testid="flight-page-scroll"
      >
        <div className="relative px-4 pb-4" style={{ paddingTop: restPx }}>
          <FlightHeadline
            onElement={onHeadline}
            flight={flight}
            aircraft={props.aircraft}
            airportNames={props.airportNames}
            backLabel={
              props.backToAircraft ? t('logbookView.backToAircraft') : t('logbookView.backToLogbook')
            }
            onBack={props.onBack}
            actions={actions}
            className={cn('pointer-events-auto absolute top-4 left-4', narrow ? 'right-4' : 'w-fit max-w-xl')}
          />
          <div className="pointer-events-auto relative">
            <RouteLegend
              approximate={routeIsApproximate}
              estimated={estimatedLines.length > 0}
              className="absolute bottom-full left-0 mb-2"
            />
            <div className="glass-panel @container flex flex-col gap-6 p-5" data-testid="flight-sheet">
              <FlightSummary flight={flight} weightUnit={weightUnit} />
              <div className="flex flex-col gap-6 @3xl:flex-row @3xl:items-start">
                <LandingCard flightId={flight.id} landingDistanceUnit={props.landingDistanceUnit} />
                {hasProfile ? (
                  <AltitudeChart profile={profile} />
                ) : (
                  // With no altitude beside it, the landing keeps its half of the row rather than stretching its diagram across the sheet.
                  <div aria-hidden="true" className="hidden @3xl:block @3xl:flex-[1_1_0]" />
                )}
              </div>
              {(hasProfile || fuelData) && (
                <div className="flex flex-col gap-6 @3xl:flex-row @3xl:items-start">
                  {hasProfile && (
                    <SpeedChart profile={profile} speedMode={speedMode} onSpeedModeChange={setSpeedMode} />
                  )}
                  {fuelData && <FuelChart data={fuelData} weightUnit={weightUnit} />}
                </div>
              )}
              <GsxInvoicesCard flightId={flight.id} />
            </div>
          </div>
        </div>
      </div>
      {/* Its own layer under the scroller, so the map's buttons stay under the sheet as it scrolls up. */}
      <div className="absolute inset-0 z-0">
        <FlightMap
          live={false}
          page
          route={displayRoute}
          waypoints={displayWaypoints}
          trackPoints={trackPoints}
          estimatedTrack={estimatedLines}
          routeIsApproximate={routeIsApproximate}
          depIcao={flight.depIcao}
          arrIcao={flight.arrIcao}
          mapLanguage={props.mapLanguage}
          overlayTopPx={overlayTopPx}
          sheet={sheet}
        />
      </div>

      {confirmDialog}
      {free && (
        <AddFlightToFleetDialog
          open={addToFleetOpen}
          onOpenChange={setAddToFleetOpen}
          flight={flight}
          fleetAircraft={props.fleetAircraft}
          onLinked={() => props.onAircraftLinked()}
        />
      )}
    </div>
  )
}
