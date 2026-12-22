/** The Logbook's flights tab. */

import { ShowOnGlobeButton } from '../components/ShowOnGlobeButton'
import { cn } from '@/lib/utils'
import type { Airline } from '@shared/ipc'
import { AirlineMark } from '../airlines/AirlineMark'
import { useTranslation } from 'react-i18next'
import type { LogbookFlight, WeightUnit } from '@shared/ipc'
import { Badge } from '@/components/ui/badge'
import { AirlineLogo } from '../AirlineLogo'
import { useClientPairing } from '../app/use-host-link'
import { ClientEmpty } from '../ClientEmpty'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { displayIcao } from '../display-icao'
import { LandingScoreBadge } from '../LandingScoreBadge'
import { RowFigure } from '../RowFigure'
import { SortableHead } from '../SortableHead'
import { useFlightTimes } from '../app/flight-times-context'
import { formatFlightLength } from '../track-times'
import { formatWeight } from '../units'
import { LIST_ROW_CLASS, listRowProps } from '../components/list-row'
import { formatDay } from '../format-day'
import type { RowFocusHandlers } from '../globe/use-list-focus'
import { LogbookRowsSkeleton } from './LandingsTable'
import { isFreeFlight } from './logbook-format'
import { sortColumns, type SortKey } from './sorting'

/**
 * The flights tab: a skeleton while loading, a message when there are none, else the sortable
 * table with one row per completed flight. Pointing at a row (or focusing it) turns the globe to its route after a rest (`rowFocus`);
 * the whole row, or Enter on it, opens the flight.
 *
 * @param props The state of the load, the sorted rows, the sort state, the per-flight lookups, the globe's row handlers and pinned row,
 *   and the handlers.
 * @returns The element.
 */
export function FlightsTable(props: {
  loading: boolean
  flights: LogbookFlight[]
  sortKey: SortKey
  sortDir: 'asc' | 'desc'
  onSort: (key: SortKey) => void
  registrationFor: (flight: LogbookFlight) => string
  /** The IATA code of the airline of the flight's fleet aircraft, for the logo before the flight number. */
  airlineFor?: (flight: LogbookFlight) => Airline | undefined
  operatorIataFor: (flight: LogbookFlight) => string | null
  scoreFor: (flightId: number) => number | null
  landingCountFor: (flightId: number) => number
  /** The worst touchdown of the flight: a light shows only for firm or hard. */
  weightUnit: WeightUnit
  onOpen: (flightId: number) => void
  /** Opens Connect to a sim PC, offered by a client that has none while its logbook is empty. */
  onConnect?: () => void
  /** The row's handlers for the globe, or undefined where the globe has nowhere to turn for it. */
  rowFocus?: (flight: LogbookFlight) => RowFocusHandlers | undefined
  /** The flight the globe was last turned to, marked; null for none. */
  pinnedId?: number | null
}): React.JSX.Element {
  const { t } = useTranslation()
  const times = useFlightTimes()
  const pairing = useClientPairing()
  if (props.loading) {
    return (
      <Table>
        <TableHeader>
          <TableRow>
            {sortColumns(t).map((col) => (
              <TableHead
                key={col.key}
                className={
                  col.key === 'fuel' ? cn(col.className, 'min-[1080px]:max-[1280px]:hidden') : col.className
                }
              >
                {col.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          <LogbookRowsSkeleton />
        </TableBody>
      </Table>
    )
  }
  if (props.flights.length === 0 && pairing !== 'host') {
    return (
      <ClientEmpty pairing={pairing} pairedMessage={t('clientEmpty.logbook')} onConnect={props.onConnect} />
    )
  }
  if (props.flights.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('logbookView.noCompletedFlights')}</p>
  }
  return (
    // Board 12: quiet column headings under the 3 px rule, hairlines between taller rows, the figures in the mono face.
    <div className="flex flex-col gap-6 border-t-[3px] border-foreground @3xl:border-t-0 @3xl:[&_tbody_tr]:h-11 [&_th]:text-[13px] [&_th]:font-normal [&_th]:text-muted-foreground [&_thead]:hidden @3xl:[&_thead]:table-header-group @3xl:[&_thead_tr]:border-t-[3px] @3xl:[&_thead_tr]:border-foreground">
      <Table className="@3xl:table-fixed">
        <TableHeader>
          <TableRow>
            {sortColumns(t).map((col) => (
              <SortableHead
                key={col.key}
                sortKey={col.key}
                label={col.label}
                activeKey={props.sortKey}
                dir={props.sortDir}
                onSort={props.onSort}
                className={
                  col.key === 'fuel' ? cn(col.className, 'min-[1080px]:max-[1280px]:hidden') : col.className
                }
              />
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.flights.map((f) => {
            const focus = props.rowFocus?.(f)
            const landingCount = props.landingCountFor(f.id)
            return (
              <TableRow
                key={f.id}
                {...listRowProps({
                  onOpen: () => props.onOpen(f.id),
                  focus,
                  pinned: props.pinnedId === f.id
                })}
                className={`${LIST_ROW_CLASS} flex flex-wrap items-center gap-x-2.5 gap-y-0.5 px-2 py-2.5 after:order-4 after:h-0 after:basis-full after:content-[''] @3xl:table-row @3xl:p-0 @3xl:after:hidden`}
              >
                <TableCell className="order-5 p-0 text-[13px] text-muted-foreground whitespace-nowrap pl-[30px] @3xl:p-2 @3xl:pl-2">
                  {formatDay(f.actualOutUtc, times)}
                </TableCell>
                <TableCell className="order-1 p-0 @3xl:order-none @3xl:p-2">
                  {/* The badges drop to a second line when the column is too narrow, never over the route. */}
                  <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    <FlightAirline airline={props.airlineFor?.(f)} operator={props.operatorIataFor(f)} />
                    <span className="font-display font-bold tracking-[-0.01em]">{f.flightNumber ?? '—'}</span>
                    {f.onlineNetwork && (
                      <Badge
                        variant="outline"
                        className="text-xs font-normal"
                        title={f.onlineCallsign ?? undefined}
                      >
                        {f.onlineNetwork === 'ivao' ? 'IVAO' : 'VATSIM'}
                      </Badge>
                    )}
                    {isFreeFlight(f) && (
                      <Badge variant="outline" className="text-xs font-normal">
                        {t('logbookView.freeFlight')}
                      </Badge>
                    )}
                  </span>
                </TableCell>
                <TableCell className="order-2 min-w-0 flex-1 p-0 @3xl:order-none @3xl:p-2">
                  {displayIcao(f.depIcao)} → {displayIcao(f.arrIcao)}
                  <ShowOnGlobeButton onShow={focus?.onShowOnGlobe} />
                </TableCell>
                <TableCell className="order-5 p-0 text-[13px] text-muted-foreground @3xl:p-2 @3xl:text-[length:inherit] before:mr-2.5 before:content-['·'] @3xl:before:content-none">
                  {props.registrationFor(f)}
                </TableCell>
                <TableCell className="order-5 p-0 text-[13px] text-muted-foreground @3xl:p-2 @3xl:text-[length:inherit] before:mr-2.5 before:content-['·'] @3xl:before:content-none font-mono @3xl:text-right @3xl:text-sm">
                  <RowFigure
                    figure={formatFlightLength(f.blockMinutes)}
                    words={(time) => t('logbookView.listRow.block', { time })}
                  />
                </TableCell>
                <TableCell className="min-[1080px]:max-[1280px]:hidden order-5 p-0 text-[13px] text-muted-foreground @3xl:p-2 @3xl:text-[length:inherit] before:mr-2.5 before:content-['·'] @3xl:before:content-none font-mono @3xl:text-right @3xl:text-sm">
                  {formatWeight(f.fuelBurnKg, props.weightUnit)}
                </TableCell>
                <TableCell className="order-3 p-0 @3xl:order-none @3xl:p-2 @3xl:text-right">
                  <span className="inline-flex flex-wrap items-center justify-end gap-x-1.5 gap-y-1">
                    <LandingScoreBadge score={props.scoreFor(f.id)} />
                    {landingCount > 1 && (
                      <Badge variant="outline" className="text-xs">
                        ×{landingCount}
                      </Badge>
                    )}
                  </span>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

function FlightAirline(props: { airline?: Airline; operator: string | null }): React.JSX.Element {
  return props.airline ? (
    <span aria-label={props.airline.name} role="img">
      <AirlineMark airline={props.airline} />
    </span>
  ) : (
    <AirlineLogo iata={props.operator} size={20} />
  )
}
