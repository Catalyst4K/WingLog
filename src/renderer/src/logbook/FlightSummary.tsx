/** A Logbook flight's headline card and its summary strip (glass-map-pages.md step 2, board 14). */

import { ChevronLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Aircraft, Flight, WeightUnit } from '@shared/ipc'
import { parseGoArounds, type SavedGoAround } from '@shared/go-arounds'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { StatCell, StatStrip } from '@/components/StatStrip'
import { AirlineLogo } from '../AirlineLogo'
import { displayIcao } from '../display-icao'
import { useFlightTimes } from '../app/flight-times-context'
import { formatClock } from '../format-day'
import { formatFlightLength } from '../track-times'
import { formatWeight } from '../units'
import { formatFlightDate, isFreeFlight } from './logbook-format'
import { NETWORK_NAMES } from '../flight-map/network-names'

/**
 * The flight's headline card (board 14): Back, then its number large with the route in the mono face, the network it was flown on and
 * "Free flight" when it was one, a quiet line of the airports' names, date, aircraft and type, then the page's actions.
 *
 * @param props The flight and its fleet aircraft, Back's label and handler, the actions, the classes that place the card, and a callback
 *   for its element.
 * @returns The element.
 */
export function FlightHeadline(props: {
  flight: Flight
  aircraft: Aircraft | undefined
  /** The two airports' names, looked up before the page is shown: arriving later they made the card grow and the map move. */
  airportNames: { dep: string | null; arr: string | null }
  backLabel: string
  onBack: () => void
  actions: React.ReactNode
  className: string
  /** Called with the card's element (as its ref), so the page can measure it. */
  onElement?: (element: HTMLElement | null) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const times = useFlightTimes()
  const { flight, aircraft, onElement } = props
  const { dep: depName, arr: arrName } = props.airportNames
  const subtitle = [
    depName && arrName ? t('logbookView.airportsTo', { dep: depName, arr: arrName }) : null,
    formatFlightDate(flight.actualOutUtc, times),
    aircraft?.registration ?? flight.simRegistration,
    aircraft?.icaoType ?? flight.simIcaoType
  ]
    .filter(Boolean)
    .join(' · ')
  const route = `${displayIcao(flight.depIcao)} → ${displayIcao(flight.arrIcao)}`
  return (
    <header
      ref={onElement}
      data-testid="flight-headline"
      className={cn('glass-panel flex flex-col gap-2 p-4', props.className)}
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={props.onBack}
        className="-ml-2 h-7 w-fit px-2 text-muted-foreground"
      >
        <ChevronLeft />
        {props.backLabel}
      </Button>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {flight.flightNumber ? (
          <>
            <span className="flex items-center gap-3">
              <AirlineLogo iata={aircraft?.operatorIata ?? null} size={30} />
              <h2 className="m-0 font-display text-[34px] leading-[1.1] font-bold tracking-[-0.02em]">
                {flight.flightNumber}
              </h2>
            </span>
            <span className="font-mono text-lg">{route}</span>
          </>
        ) : (
          <h2 className="m-0 font-mono text-[30px] leading-[1.1] font-medium">{route}</h2>
        )}
        {flight.onlineNetwork && (
          <Badge variant="outline" className="rounded-[4px] border-foreground text-xs font-semibold">
            {NETWORK_NAMES[flight.onlineNetwork]}
          </Badge>
        )}
        {isFreeFlight(flight) && (
          <Badge variant="outline" className="rounded-[4px] border-foreground text-xs font-semibold">
            {t('logbookView.freeFlight')}
          </Badge>
        )}
      </div>
      <p className="m-0 text-sm text-muted-foreground">{subtitle}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">{props.actions}</div>
    </header>
  )
}

/**
 * The flight's summary strip, at the top of its sheet: block and air time, fuel burn with the plan's figure under it in magenta, whether
 * it was flown online, and its go-arounds.
 *
 * @param props The flight and the weight unit.
 * @returns The element.
 */
export function FlightSummary(props: { flight: Flight; weightUnit: WeightUnit }): React.JSX.Element {
  const { t } = useTranslation()
  const { flight, weightUnit } = props
  const goArounds = parseGoArounds(flight.goAroundsJson)
  return (
    <StatStrip>
      <StatCell label={t('logbookView.fields.blockTime')}>{formatFlightLength(flight.blockMinutes)}</StatCell>
      <StatCell label={t('logbookView.fields.airTime')}>{formatFlightLength(flight.airMinutes)}</StatCell>
      <StatCell
        label={t('logbookView.fields.fuelBurn')}
        plan={
          flight.fuelPlannedKg != null
            ? `${t('logbookView.fields.planned')} ${formatWeight(flight.fuelPlannedKg, weightUnit)}`
            : undefined
        }
      >
        {formatWeight(flight.fuelBurnKg, weightUnit)}
      </StatCell>
      <StatCell label={t('logbookView.fields.online')}>
        {flight.onlineNetwork
          ? `${NETWORK_NAMES[flight.onlineNetwork]} · ${flight.onlineCallsign ?? '—'}`
          : t('logbookView.fields.offline')}
      </StatCell>
      <GoAroundsCell goArounds={goArounds} />
    </StatStrip>
  )
}

/**
 * The summary strip's Go-arounds cell (approach-phase.md, D1): the count, and under it each go-around's time, kind and airport. Only when
 * the flight has one.
 *
 * @param props The flight's saved go-arounds, oldest first.
 * @returns The cell, or nothing for none.
 */
function GoAroundsCell(props: { goArounds: SavedGoAround[] }): React.JSX.Element | null {
  const { t } = useTranslation()
  const times = useFlightTimes()
  if (props.goArounds.length === 0) return null
  return (
    <StatCell
      label={t('logbookView.fields.goArounds')}
      plan={
        <ul className="m-0 list-none p-0">
          {props.goArounds.map((goAround) => (
            <li key={`${goAround.atUtc}|${goAround.kind}`}>
              {[
                formatClock(goAround.atUtc, times),
                t(
                  goAround.kind === 'approach'
                    ? 'logbookView.fields.goAroundApproach'
                    : 'logbookView.fields.goAroundAfterTouchdown'
                ),
                goAround.icao ? displayIcao(goAround.icao) : null
              ]
                .filter(Boolean)
                .join(' · ')}
            </li>
          ))}
        </ul>
      }
    >
      {props.goArounds.length}
    </StatCell>
  )
}
