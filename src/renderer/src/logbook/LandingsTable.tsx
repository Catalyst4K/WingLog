/** The Logbook's landings tab: every touchdown across the fleet. */

import { ShowOnGlobeButton } from '../components/ShowOnGlobeButton'
import { winglogApi } from '../data/winglog-api'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LandingListRow } from '@shared/ipc'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { displayIcao } from '../display-icao'
import { useSortable } from '../hooks/use-sortable'
import { LandingScoreBadge } from '../LandingScoreBadge'
import { SortableHead } from '../SortableHead'
import { msToFpm } from '../units'
import { runAsync } from '../report-error'
import { LIST_ROW_CLASS, listRowProps } from '../components/list-row'
import { formatNumber } from '../app-locale'
import { useFlightTimes } from '../app/flight-times-context'
import { formatDay } from '../format-day'
import type { RowFocusHandlers } from '../globe/use-list-focus'
import { landingComparators, landingSortColumns, type LandingSortKey } from './sorting'

/**
 * Five placeholder rows of seven cells, shown in a table body while its rows load.
 *
 * @returns The rows.
 */
export function LogbookRowsSkeleton(): React.JSX.Element {
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <TableRow key={i}>
          {[0, 1, 2, 3, 4, 5, 6].map((col) => (
            <TableCell key={col}>
              <Skeleton className="h-4 w-16" />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  )
}

/**
 * The Logbook Landings sub-tab (winglog-backend's docs/plans/multiple-landings.md
 * Phase 3) — every touchdown across the whole fleet, one row per landing rather than one
 * row per flight. Exported for direct testing, same reasoning as LandingCard above.
 *
 * Pointing at a row (or focusing it) turns the globe to the landing's airport after a rest (`rowFocus`); the whole row, or Enter on it,
 * opens the flight.
 *
 * @param props The handler that opens a flight, the landings (fetched when not given), and the globe's row handlers and pinned row.
 * @returns The element.
 */
export function LandingsTable(props: {
  onOpenFlight: (flightId: number) => void
  /** Already-fetched rows (LogbookView loads them with the flights, so switching to this tab
   *  is instant with no skeleton). Omit to have the table fetch its own. */
  landings?: LandingListRow[]
  /** The row's handlers for the globe, or undefined where the globe has nowhere to turn for it. */
  rowFocus?: (landing: LandingListRow) => RowFocusHandlers | undefined
  /** The landing the globe was last turned to, marked; null for none. */
  pinnedId?: number | null
  /** Maximum rows in the stacked preview. */
  rowLimit?: number
  sort?: ReturnType<typeof useSortable<LandingListRow, LandingSortKey>>
}): React.JSX.Element {
  const { t } = useTranslation()
  const times = useFlightTimes()
  const [ownLandings, setOwnLandings] = useState<LandingListRow[] | undefined>(undefined)

  useEffect(() => {
    if (props.landings !== undefined) return
    runAsync('LogbookView logbookListAllLandings', winglogApi().logbookListAllLandings().then(setOwnLandings))
  }, [props.landings])
  const landings = props.landings ?? ownLandings

  const localSort = useSortable<LandingListRow, LandingSortKey>(
    props.sort ? [] : (landings ?? []),
    landingComparators(),
    'date',
    'desc'
  )
  const { sortKey, sortDir, sortedRows: sortedLandings, handleSort } = props.sort ?? localSort

  if (landings === undefined) {
    return (
      <Table>
        <TableHeader>
          <TableRow>
            {landingSortColumns(t).map((col) => (
              <TableHead key={col.key} className={col.className}>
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

  if (landings.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('logbookView.landingsEmpty')}</p>
  }

  return (
    // As the flights: quiet headings under the 3 px rule, the figures in the mono face (board 12).
    <Table className="[&_th]:text-[13px] [&_th]:font-normal [&_th]:text-muted-foreground [&_thead_tr]:border-t-[3px] [&_thead_tr]:border-foreground [&_tbody_tr]:h-12">
      <TableHeader>
        <TableRow>
          {landingSortColumns(t).map((col) => (
            <SortableHead
              key={col.key}
              sortKey={col.key}
              label={col.label}
              activeKey={sortKey}
              dir={sortDir}
              onSort={handleSort}
              className={col.className}
            />
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {sortedLandings.slice(0, props.rowLimit).map((l) => {
          const focus = props.rowFocus?.(l)
          return (
            <TableRow
              key={l.id}
              {...listRowProps({
                onOpen: () => props.onOpenFlight(l.flightId),
                focus,
                pinned: props.pinnedId === l.id
              })}
              className={LIST_ROW_CLASS}
            >
              <TableCell className="font-mono text-sm">{formatDay(l.touchdownTsUtc, times)}</TableCell>
              <TableCell>{l.flightNumber ?? '—'}</TableCell>
              <TableCell>
                {l.icao ? displayIcao(l.icao) : '—'}
                {l.runwayIdent ? ` / ${l.runwayIdent}` : ''}
                <ShowOnGlobeButton onShow={focus?.onShowOnGlobe} />
              </TableCell>
              <TableCell>{l.aircraftRegistration}</TableCell>
              <TableCell className="font-mono">{Math.round(msToFpm(l.verticalSpeedMs))} fpm</TableCell>
              <TableCell className="font-mono">{formatNumber(l.gForce, 2)}</TableCell>
              <TableCell className="text-center">
                <LandingScoreBadge score={l.score} />
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
