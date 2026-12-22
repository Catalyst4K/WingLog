/** The Logbook tab: the flight and landing lists over the globe (`LogbookList`), Stats, and each flight's detail. */

import { AirlineChips } from './airlines/FleetAirlines'
import { AirlineMark } from './airlines/AirlineMark'
import { useClientPairing } from './app/use-host-link'
import { useAirlineLogbook } from './logbook/use-airline-logbook'
import { winglogApi } from './data/winglog-api'
import { useEffect, useRef, useState } from 'react'
import { useListFocus } from './globe/use-list-focus'
import { useDataChanged } from './app/use-data-changed'
import { useTranslation } from 'react-i18next'
import { formatDay } from './format-day'
import type {
  Aircraft,
  LogbookFlight,
  LandingDistanceUnit,
  MapLanguage,
  LandingListRow,
  LandingScoreSummary,
  LogbookStats,
  RouteMap,
  WeightUnit
} from '@shared/ipc'
import { useResetSignal } from './hooks/use-reset-signal'
import { useSortable } from './hooks/use-sortable'
import { asyncHandler, runAsync } from './report-error'
import { FlightDetailLoader, FlightNotice } from './logbook/FlightDetail'
import {
  landingComparators,
  SORT_KEYS,
  compareFlights,
  type LandingSortKey,
  type SortKey
} from './logbook/sorting'
import { filterByOnline, type OnlineFilter } from './logbook/online-filter'
import { FlightsTable } from './logbook/FlightsTable'
import { LogbookList } from './logbook/LogbookList'
import type { LogbookTab } from './logbook/logbook-tabs'

type View = { kind: 'list' } | { kind: 'detail'; id: number }

/**
 * The Logbook tab.
 *
 * @param props The unit settings, the map language, a flight to open first, and the tab's reset signal.
 * @returns The element.
 */
export function LogbookView(props: {
  weightUnit: WeightUnit
  landingDistanceUnit: LandingDistanceUnit
  mapLanguage?: MapLanguage
  /** Set when another view (e.g. Fleet's per-aircraft flight list) navigated here to open
   *  a specific flight directly, rather than the user picking one from the list. */
  initialFlightId?: number | null
  /** The Fleet aircraft this flight was opened from, if any — used to send "Back" there
   *  instead of Logbook's own list. Only ever meaningful together with initialFlightId. */
  initialFlightOriginAircraftId?: number | null
  /** Called once initialFlightId has been consumed, so navigating here again from a
   *  different tab (this component remounts each time, per App.tsx's conditional render)
   *  doesn't keep reopening the same flight. */
  onInitialFlightConsumed?: () => void
  /** Navigates back to a specific Fleet aircraft — wired to "Back" when the current
   *  detail view is the flight that was opened from that aircraft's flights list. */
  onBackToAircraft?: (aircraftId: number) => void
  /** Bumped by App.tsx when the Logbook tab is clicked while already active — returns to
   *  the flight list without touching sort/filters (docs/plans/navigation-tab-behaviour.md).
   *  Distinct from onInitialFlightConsumed above: that's a remount-time concern (arriving
   *  from elsewhere), this is a same-mount concern (already here). See useResetSignal. */
  resetSignal?: number
  /** Opens Connect to a sim PC, offered by a client that has none while its logbook is empty. */
  onConnect?: () => void
  /** The tab to open on, set when Home's totals opened the Stats tab; Flights when not set. */
  initialTab?: LogbookTab | null
  /** Called once initialTab has been taken, as onInitialFlightConsumed is. */
  onInitialTabConsumed?: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const airline = useAirlineLogbook()
  const [flights, setFlights] = useState<LogbookFlight[]>([])
  const [aircraft, setAircraft] = useState<Aircraft[]>([])
  const [stats, setStats] = useState<LogbookStats | null>(null)
  const [scores, setScores] = useState<LandingScoreSummary[]>([])
  const [allLandings, setAllLandings] = useState<LandingListRow[] | undefined>(undefined)
  const [view, setView] = useState<View>(
    props.initialFlightId != null ? { kind: 'detail', id: props.initialFlightId } : { kind: 'list' }
  )
  const [routeMap, setRouteMap] = useState<RouteMap | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<LogbookTab>(props.initialTab ?? 'flights')
  useResetSignal(props.resetSignal, () => setView({ kind: 'list' }))
  // Captured once at mount, independent of the props themselves — App.tsx clears
  // pendingLogbookFlight (nulling these props) right after consuming them, but "was this
  // detail view reached via a Fleet cross-navigation" needs to stay true for as long as
  // the user is looking at that same flight, not just for the first render.
  const [initialFlightId] = useState(props.initialFlightId ?? null)
  const [initialFlightOriginAircraftId] = useState(props.initialFlightOriginAircraftId ?? null)

  useEffect(() => {
    if (props.initialFlightId != null) props.onInitialFlightConsumed?.()
    if (props.initialTab != null) props.onInitialTabConsumed?.()
    // Only ever meant to run once, against the initial prop value — see the state
    // initializer above, which already captured it.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, for the initial prop
  }, [])

  function reload(): Promise<void> {
    // The globe's routes load on their own: if they can't be read, the list still shows, with no globe behind it.
    runAsync(
      'LogbookView route map',
      Promise.resolve()
        .then(() => winglogApi().logbookGetRouteMap())
        .then(setRouteMap)
    )
    return Promise.all([
      winglogApi().logbookListCompletedFlights(),
      winglogApi().aircraftList(),
      winglogApi().logbookGetStats(),
      winglogApi().logbookListFlightScores(),
      winglogApi().logbookListAllLandings()
    ]).then(([flightList, aircraftList, logbookStats, flightScores, landingRows]) => {
      setFlights(flightList)
      setAircraft(aircraftList)
      setStats(logbookStats)
      setScores(flightScores)
      setAllLandings(landingRows)
    })
  }

  useEffect(() => {
    runAsync(
      'LogbookView reload',
      reload().finally(() => setLoading(false))
    )
  }, [])
  useDataChanged(() => runAsync('LogbookView reload', reload()))

  /**
   * A free flight tracked with no fleet aircraft has no aircraftId to look up — falls back
   * to the sim-reported registration recorded directly on the flight row instead.
   *
   * @param flight The flight.
   * @returns Its fleet aircraft's registration, else the one the sim reported, else a dash.
   */
  function registrationFor(flight: LogbookFlight): string {
    if (flight.aircraftId != null) {
      return aircraft.find((a) => a.id === flight.aircraftId)?.registration ?? `#${flight.aircraftId}`
    }
    return flight.simRegistration ?? '—'
  }

  function operatorIataFor(flight: LogbookFlight): string | null {
    return aircraft.find((a) => a.id === flight.aircraftId)?.operatorIata ?? null
  }

  function scoreFor(flightId: number): number | null {
    return scores.find((s) => s.flightId === flightId)?.score ?? null
  }

  /**
   * Landing count for the flights list's "×3" badge (winglog-backend's docs/plans/
   * multiple-landings.md) — 0 for a flight with no landing row, same cases scoreFor
   * returns null for.
   *
   * @param flightId The flight.
   * @returns How many landings it has.
   */
  function landingCountFor(flightId: number): number {
    return scores.find((s) => s.flightId === flightId)?.landingCount ?? 0
  }

  const pageFlights =
    airline.page === 'all' ? flights : flights.filter((flight) => flight.airlineId === airline.page)
  const comparators = Object.fromEntries(
    SORT_KEYS.map((key) => [
      key,
      (a: LogbookFlight, b: LogbookFlight) => compareFlights(a, b, key, registrationFor, scoreFor)
    ])
  ) as Record<SortKey, (a: LogbookFlight, b: LogbookFlight) => number>
  const {
    sortKey,
    sortDir,
    sortedRows: sortedFlights,
    handleSort
  } = useSortable<LogbookFlight, SortKey>(pageFlights, comparators, 'date', 'desc')

  const focus = useListFocus()
  const savedScrollRef = useRef({ page: 0, table: 0 })
  const summaries = logbookSummaries(airline, stats, allLandings, routeMap, pageFlights)
  const landingSort = useSortable<LandingListRow, LandingSortKey>(
    summaries.landings ?? [],
    landingComparators(),
    'date',
    'desc'
  )
  const [expanded, setExpanded] = useState(false)
  const [onlineFilter, setOnlineFilter] = useState<OnlineFilter>('all')
  const networkFilter = pageFlights.some((flight) => flight.onlineNetwork) ? onlineFilter : 'all'
  const shownFlights = filterByOnline(sortedFlights, networkFilter)

  if (view.kind === 'detail') {
    const flight = flights.find((f) => f.id === view.id)
    // Opened from Home or Fleet, the flight is asked for before the list has arrived.
    if (!flight) {
      const message = loading ? t('logbookView.loading') : t('logbookView.flightNotFound')
      return <FlightNotice message={message} onBack={() => setView({ kind: 'list' })} />
    }
    // Only the exact flight that was opened from Fleet sends "Back" there — navigating
    // to a different flight from Logbook's own list (even after arriving via Fleet)
    // falls back to the ordinary "back to list" behaviour.
    const cameFromFleet = flight.id === initialFlightId && initialFlightOriginAircraftId != null
    // The flight is a map page (board 14): edge to edge under the header, so not padded; its loading line pads itself.
    return (
      <FlightDetailLoader
        listRow={flight}
        aircraft={aircraft.find((a) => a.id === flight.aircraftId)}
        fleetAircraft={aircraft}
        weightUnit={props.weightUnit}
        landingDistanceUnit={props.landingDistanceUnit}
        mapLanguage={props.mapLanguage}
        backToAircraft={cameFromFleet}
        onBack={
          cameFromFleet
            ? () => {
                if (initialFlightOriginAircraftId != null)
                  props.onBackToAircraft?.(initialFlightOriginAircraftId)
              }
            : () => setView({ kind: 'list' })
        }
        onDeleted={() => {
          setView({ kind: 'list' })
          airline.refresh()
          runAsync('LogbookView reload', reload())
        }}
        onAircraftLinked={asyncHandler('LogbookView reload', () => {
          airline.refresh()
          return reload()
        })}
      />
    )
  }

  const openFlight = (id: number): void => setView({ kind: 'detail', id })
  return (
    <LogbookList
      focus={focus}
      savedScrollRef={savedScrollRef}
      tab={tab}
      onTabChange={setTab}
      loading={loading}
      filters={<LogbookAirlineFilters airline={airline} flights={flights} />}
      {...summaries}
      flights={pageFlights}
      shownFlights={shownFlights}
      expanded={expanded}
      onExpandedChange={setExpanded}
      landingSort={summaries.landings ? landingSort : undefined}
      onlineFilter={networkFilter}
      onOnlineFilterChange={setOnlineFilter}
      onOpenFlight={openFlight}
      flightsTable={(focus) => (
        <FlightsTable
          loading={loading}
          flights={shownFlights.slice(0, focus.rowLimit)}
          sortKey={sortKey}
          sortDir={sortDir}
          onSort={handleSort}
          registrationFor={registrationFor}
          operatorIataFor={operatorIataFor}
          airlineFor={(flight) => airline.airlines.find((a) => a.id === flight.airlineId)}
          scoreFor={scoreFor}
          landingCountFor={landingCountFor}
          weightUnit={props.weightUnit}
          onOpen={openFlight}
          onConnect={props.onConnect}
          rowFocus={focus.rowFocus}
          pinnedId={focus.pinnedId}
        />
      )}
    />
  )
}

function LogbookAirlineFilters({
  airline,
  flights
}: {
  airline: ReturnType<typeof useAirlineLogbook>
  flights: LogbookFlight[]
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (useClientPairing() === 'unpaired') return null
  const current = airline.current
  const date = current && formatDay(current.createdAt, 'utc')
  return (
    <>
      <AirlineChips
        airlines={airline.live}
        page={airline.page}
        select={airline.select}
        count={(id) =>
          id === 'all' ? flights.length : flights.filter((flight) => flight.airlineId === id).length
        }
      />
      {current && (
        <p className="flex items-center gap-2 text-sm">
          <AirlineMark airline={current} />
          <strong>{current.name}</strong>
          {t('ownFleet.since', { date })}
        </p>
      )}
    </>
  )
}

function logbookSummaries(
  airline: ReturnType<typeof useAirlineLogbook>,
  stats: LogbookStats | null,
  landings: LandingListRow[] | undefined,
  routeMap: RouteMap | null,
  flights: LogbookFlight[]
): {
  airlineId?: number | null
  stats: LogbookStats | null
  landings: LandingListRow[] | undefined
  routeMap: RouteMap | null
} {
  if (airline.page === 'all') return { stats, landings, routeMap }
  const ids = new Set(flights.map((flight) => flight.id))
  return {
    airlineId: airline.page,
    stats: airline.summaries?.stats ?? null,
    landings: landings?.filter((row) => ids.has(row.flightId)),
    routeMap: airline.summaries?.map ?? null
  }
}
