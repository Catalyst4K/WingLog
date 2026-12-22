/** The Fleet tab's two lists: active aircraft (sortable) and retired or replaced ones. */

import { ShowOnGlobeButton } from '../components/ShowOnGlobeButton'
import type { Airline } from '@shared/ipc'
import { AirlineMark } from '../airlines/AirlineMark'
import { useTranslation } from 'react-i18next'
import { formatDay } from '../format-day'
import type { TFunction } from 'i18next'
import type { Aircraft, AircraftLastParked, FleetStats } from '@shared/ipc'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { RowFigure } from '../RowFigure'
import { SortableHead } from '../SortableHead'
import { LIST_ROW_CLASS, listRowProps } from '../components/list-row'
import type { RowFocusHandlers } from '../globe/use-list-focus'
import { AirlineLabel } from './DetailCards'
import { airportAndStand } from './fleet-format'
import { formatNumber } from '../app-locale'

export type FleetSortKey = 'registration' | 'type' | 'airline' | 'location' | 'stand' | 'hours' | 'flights'

function fleetSortColumns(t: TFunction): { key: FleetSortKey; label: string; className?: string }[] {
  return [
    // Sized for the 724 px glass column (board 03): the operator takes what is left.
    { key: 'registration', label: t('fleetView.sortColumns.registration'), className: 'w-[112px]' },
    { key: 'type', label: t('fleetView.sortColumns.type'), className: 'w-[64px]' },
    { key: 'airline', label: t('fleetView.sortColumns.airline') },
    { key: 'location', label: t('fleetView.sortColumns.location'), className: 'w-[72px]' },
    { key: 'stand', label: t('fleetView.sortColumns.stand'), className: 'w-[72px]' },
    { key: 'hours', label: t('fleetView.sortColumns.hours'), className: 'w-[76px] text-right' },
    { key: 'flights', label: t('fleetView.sortColumns.flights'), className: 'w-[68px] text-right' }
  ]
}

/**
 * The active aircraft, one row each, with sortable columns. Pointing at a row (or focusing it) turns the globe to its airport after a
 * rest (`rowFocus`); the whole row, or Enter on it, opens the aircraft.
 *
 * @param props The rows already sorted, their stats and stands, the sort state, the globe's row handlers and pinned row, and the
 *   handlers.
 * @returns The element.
 */
export function ActiveFleetTable(props: {
  airlines: Airline[]
  rows: Aircraft[]
  stats: FleetStats[]
  lastParked: AircraftLastParked[]
  sortKey: FleetSortKey
  sortDir: 'asc' | 'desc'
  onSort: (key: FleetSortKey) => void
  onOpen: (id: number) => void
  /** The row's handlers for the globe, or undefined where the globe has nowhere to turn for it. */
  rowFocus?: (aircraft: Aircraft) => RowFocusHandlers | undefined
  /** The aircraft the globe was last turned to, marked; null for none. */
  pinnedId?: number | null
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    // As on board 03: quiet headings under the 3 px rule, rows divided by hairlines, the figures in the mono face.
    <div className="border-t-[3px] border-foreground @3xl:border-t-0 @3xl:[&_tbody_tr]:h-11 [&_th]:text-[13px] [&_th]:font-normal [&_th]:text-muted-foreground [&_thead]:hidden @3xl:[&_thead]:table-header-group @3xl:[&_thead_tr]:border-t-[3px] @3xl:[&_thead_tr]:border-foreground">
      <Table>
        <TableHeader>
          <TableRow>
            {fleetSortColumns(t).map((col) => (
              <SortableHead
                key={col.key}
                sortKey={col.key}
                label={col.label}
                activeKey={props.sortKey}
                dir={props.sortDir}
                onSort={props.onSort}
                className={col.className}
              />
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.rows.map((a) => {
            const s = props.stats.find((x) => x.aircraftId === a.id)
            const icao = a.currentIcao ?? s?.lastArrIcao ?? null
            const where = airportAndStand(
              icao,
              props.lastParked.find((p) => p.aircraftId === a.id)
            )
            const hours = formatNumber(s?.totalHours ?? 0, 1)
            const cycles = s?.totalCycles ?? 0
            const focus = props.rowFocus?.(a)
            return (
              <TableRow
                key={a.id}
                {...listRowProps({
                  onOpen: () => props.onOpen(a.id),
                  focus,
                  pinned: props.pinnedId === a.id
                })}
                className={`${LIST_ROW_CLASS} flex flex-wrap items-center gap-x-2.5 gap-y-0.5 px-2 py-2.5 after:order-4 after:h-0 after:basis-full after:content-[''] @3xl:table-row @3xl:p-0 @3xl:after:hidden`}
              >
                <TableCell className="order-1 p-0 font-display font-bold tracking-[-0.01em] @3xl:order-none @3xl:p-2">
                  <AirlineMark airline={props.airlines.find((row) => row.id === a.airlineId)} />
                  <span className="not-first:ml-2">{a.registration}</span>
                  <ShowOnGlobeButton onShow={focus?.onShowOnGlobe} />
                </TableCell>
                <TableCell className="order-2 p-0 font-mono text-sm @3xl:order-none @3xl:p-2">
                  {a.icaoType}
                </TableCell>
                <TableCell className="order-3 ml-auto p-0 @3xl:order-none @3xl:ml-0 @3xl:p-2">
                  <AirlineLabel operator={a.operator} operatorIata={a.operatorIata} size={20} />
                </TableCell>
                <TableCell className="order-5 p-0 text-[13px] text-muted-foreground @3xl:p-2 @3xl:text-[length:inherit] font-mono @3xl:text-[length:inherit] @3xl:text-foreground">
                  {where.airport ?? '—'}
                </TableCell>
                {/* With no stand, a narrow row leaves the stand out; the wide table keeps the empty cell under its heading.
                    A narrow row sets "stand" and "flights" in the sans face and only their figures in mono (r7-narrow-fleet-list). */}
                <TableCell
                  className={`order-5 p-0 text-[13px] text-muted-foreground @3xl:p-2 @3xl:text-[length:inherit] before:mr-2.5 before:content-['·'] @3xl:before:content-none @3xl:font-mono @3xl:text-[length:inherit] ${where.stand === null ? 'hidden @3xl:table-cell' : ''}`}
                >
                  {where.stand !== null && (
                    <RowFigure
                      figure={where.stand}
                      words={(stand) => t('fleetView.atStand', { stand })}
                      figureClassName="font-mono"
                    />
                  )}
                </TableCell>
                <TableCell className="order-5 p-0 text-[13px] text-muted-foreground @3xl:p-2 @3xl:text-[length:inherit] before:mr-2.5 before:content-['·'] @3xl:before:content-none font-mono @3xl:text-[length:inherit] @3xl:text-right @3xl:text-foreground">
                  <RowFigure
                    figure={hours}
                    words={(figure) => t('fleetView.listRow.hours', { hours: figure })}
                  />
                </TableCell>
                <TableCell className="order-5 p-0 text-[13px] text-muted-foreground @3xl:p-2 @3xl:text-[length:inherit] before:mr-2.5 before:content-['·'] @3xl:before:content-none @3xl:font-mono @3xl:text-[length:inherit] @3xl:text-right @3xl:text-foreground">
                  <RowFigure
                    figure={String(cycles)}
                    words={(figure) => t('fleetView.listRow.flights', { count: cycles, figure })}
                    figureClassName="font-mono"
                  />
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      <p className="m-0 border-t border-border px-3 pt-3.5 text-[13px] text-muted-foreground">
        {t('fleetView.standNote')}
      </p>
    </div>
  )
}

/**
 * What the Status cell says for a retired aircraft: "retired on …", or a link to the aircraft
 * that replaced it (plain text when that aircraft is no longer in the fleet).
 *
 * @param props The retired aircraft, the whole fleet to find its replacement in, and the handler.
 * @returns The element.
 */
function RetiredStatus(props: {
  aircraft: Aircraft
  fleet: Aircraft[]
  onOpen: (id: number) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const a = props.aircraft
  if (a.replacedByAircraftId === null) {
    return (
      <>
        {t('fleetView.retiredStatus', {
          date: a.retiredAt ? t('fleetView.detail.retiredOn', { date: formatDay(a.retiredAt, 'local') }) : ''
        })}
      </>
    )
  }
  const replacement = props.fleet.find((c) => c.id === a.replacedByAircraftId)
  if (!replacement) return <>{t('fleetView.replacedByUnknown', { id: a.replacedByAircraftId })}</>
  return (
    <button
      type="button"
      className="cursor-pointer text-foreground underline underline-offset-2"
      onClick={(e) => {
        e.stopPropagation()
        props.onOpen(replacement.id)
      }}
    >
      {t('fleetView.replacedBy', { registration: replacement.registration })}
    </button>
  )
}

/**
 * The retired and replaced aircraft.
 *
 * @param props The retired aircraft, the whole fleet, and the handler that opens an aircraft.
 * @returns The element.
 */
export function RetiredFleetTable(props: {
  airlines: Airline[]
  rows: Aircraft[]
  fleet: Aircraft[]
  onOpen: (id: number) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('fleetView.retiredTable.registration')}</TableHead>
            <TableHead>{t('fleetView.retiredTable.type')}</TableHead>
            <TableHead>{t('fleetView.retiredTable.status')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.rows.map((a) => (
            <TableRow
              key={a.id}
              {...listRowProps({ onOpen: () => props.onOpen(a.id), focus: undefined, pinned: false })}
              className={`${LIST_ROW_CLASS} text-muted-foreground`}
            >
              <TableCell className="font-medium">
                <AirlineMark airline={props.airlines.find((row) => row.id === a.airlineId)} />
                <span className="not-first:ml-2">{a.registration}</span>
              </TableCell>
              <TableCell>{a.icaoType}</TableCell>
              <TableCell>
                <RetiredStatus aircraft={a} fleet={props.fleet} onOpen={props.onOpen} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
