/**
 * The Logbook's list over the turning globe (docs glass-lists.md, step 3; boards 12, 13 and 22): the glass column with the Flights,
 * Landings and Stats tabs in its header (and the network filter under them on Flights, only when some flight was online), the count card
 * at the top right, and the globe behind with every route flown. Resting on a flight turns the globe to its route and draws it bold;
 * resting on a landing turns it to the landing's airport. Stats widens the column to the page and drops the count card. In a narrow
 * window the column is in the page's flow with the globe below it. With nothing flown there is no globe and no count card.
 */

import { useTranslation } from 'react-i18next'
import type { LandingListRow, LogbookFlight, LogbookStats, RouteMap } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { CountCard } from '../components/CountCard'
import { FolderTabs, FolderTabsContent, FolderTabsList, FolderTabsTrigger } from '../components/FolderTabs'
import { ListColumn } from '../components/ListColumn'
import { ListGlobe } from '../globe/ListGlobe'
import { useListFocus, type RowFocusHandlers } from '../globe/use-list-focus'
import { useNarrowWindow } from '../hooks/use-narrow-window'
import { LandingsTable } from './LandingsTable'
import { StatsView } from './StatsView'
import type { LogbookTab } from './logbook-tabs'
import { logbookGlobeInputs, routeCentre, routeMapPositions, type LogbookFocus } from './logbook-globe'
import { hasOnlineFlights, ONLINE_FILTERS, type OnlineFilter } from './online-filter'

const MINUTES_PER_HOUR = 60

/**
 * The Logbook list page.
 *
 * @param props The tab, the flights (all, and as shown), the totals, the landings, the route map, the network filter, the flights table
 *   (given the globe's row handlers), and what opens a flight.
 * @returns The element.
 */
export function LogbookList(props: {
  filters: React.ReactNode
  airlineId?: number | null
  tab: LogbookTab
  onTabChange: (tab: LogbookTab) => void
  loading: boolean
  /** Every completed flight. */
  flights: LogbookFlight[]
  /** The flights the network filter shows. */
  shownFlights: LogbookFlight[]
  stats: LogbookStats | null
  landings: LandingListRow[] | undefined
  routeMap: RouteMap | null
  onlineFilter: OnlineFilter
  onOnlineFilterChange: (filter: OnlineFilter) => void
  /** The flights table, given each flight's globe handlers and the pinned flight. */
  flightsTable: (focus: {
    rowFocus: (flight: LogbookFlight) => RowFocusHandlers | undefined
    pinnedId: number | null
  }) => React.ReactNode
  onOpenFlight: (flightId: number) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const narrow = useNarrowWindow()
  const { turnTo, onGlobeMoved, globe, flightFocus, landingFocus, pinnedFlightId, pinnedLandingId } =
    useLogbookGlobe(
      props.routeMap,
      // Only a row on screen draws its route bold or rings its airport: not one on the other tab, or hidden by the network filter.
      props.tab === 'flights' ? props.shownFlights : [],
      props.tab === 'landings' ? props.landings : undefined
    )

  const hasFlights = !props.loading && props.flights.length > 0
  const isStats = props.tab === 'stats'
  const countCard = hasFlights && props.stats && <LogbookCountCard stats={props.stats} />

  const header = (
    <div className="flex flex-col gap-2">
      <FolderTabsList className="w-auto">
        <FolderTabsTrigger value="flights">{t('logbookView.tabs.flights')}</FolderTabsTrigger>
        <FolderTabsTrigger value="landings">{t('logbookView.tabs.landings')}</FolderTabsTrigger>
        <FolderTabsTrigger value="stats">{t('logbookView.tabs.stats')}</FolderTabsTrigger>
      </FolderTabsList>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {props.filters}
        {props.tab === 'flights' && hasOnlineFlights(props.flights) && (
          <OnlineFilterBar value={props.onlineFilter} onChange={props.onOnlineFilterChange} />
        )}
      </div>
    </div>
  )
  const column = (
    <ListColumn
      label={t('logbookView.title')}
      header={header}
      countCard={countCard}
      wide={isStats}
      narrow={narrow}
    >
      <FolderTabsContent value="flights">
        {props.flightsTable({ rowFocus: flightFocus, pinnedId: pinnedFlightId })}
      </FolderTabsContent>
      <FolderTabsContent value="landings">
        <LandingsTable
          landings={props.landings}
          onOpenFlight={props.onOpenFlight}
          rowFocus={landingFocus}
          pinnedId={pinnedLandingId}
        />
      </FolderTabsContent>
      <FolderTabsContent value="stats">
        <StatsView
          key={String(props.airlineId)}
          airlineId={props.airlineId}
          onOpenFlight={props.onOpenFlight}
        />
      </FolderTabsContent>
    </ListColumn>
  )
  const globeElement = hasFlights && globe && (
    <ListGlobe
      routes={globe.routes}
      planned={null}
      highlight={globe.highlight}
      airports={globe.airports}
      openingCentre={globe.openingCentre}
      turnTo={turnTo}
      onMovedByHand={onGlobeMoved}
      narrow={narrow}
      label={t('home.globeLabel', { count: globe.routes.length })}
      className={narrow ? 'relative -mt-12 h-[640px]' : undefined}
    />
  )

  return (
    // The tabs' root is only there for Radix: `contents` keeps it out of the layout, so the column sits on the page's own box.
    <FolderTabs
      value={props.tab}
      onValueChange={(value) => props.onTabChange(value as LogbookTab)}
      className="contents"
    >
      <div className={cn('@container h-full', narrow ? 'overflow-y-auto pb-4' : 'relative overflow-hidden')}>
        <h1 className="sr-only">{t('logbookView.title')}</h1>
        {narrow ? (
          <>
            {column}
            {!isStats && globeElement}
          </>
        ) : (
          <>
            {globeElement}
            {column}
          </>
        )}
      </div>
    </FolderTabs>
  )
}

/**
 * The globe behind the Logbook's list: the routes, the pinned row's route or airport, and each row's handlers to turn the globe to it.
 *
 * @param routeMap Every route flown, or null until it is read.
 * @param flights The flights on screen.
 * @param landings The landings on screen, once read.
 * @returns The globe's inputs and turn, each row's handlers, and the pinned flight and landing.
 */
function useLogbookGlobe(
  routeMap: RouteMap | null,
  flights: LogbookFlight[],
  landings: LandingListRow[] | undefined
): {
  turnTo: ReturnType<typeof useListFocus>['turnTo']
  onGlobeMoved: () => void
  globe: ReturnType<typeof logbookGlobeInputs> | null
  flightFocus: (flight: LogbookFlight) => RowFocusHandlers | undefined
  landingFocus: (landing: LandingListRow) => RowFocusHandlers | undefined
  pinnedFlightId: number | null
  pinnedLandingId: number | null
} {
  const { turnTo, pinnedKey, rowHandlers, onGlobeMoved } = useListFocus()
  const positions = routeMap ? routeMapPositions(routeMap) : new Map<string, [number, number]>()

  const pinnedFlight = flights.find((f) => `f:${f.id}` === pinnedKey) ?? null
  const pinnedLanding = landings?.find((l) => `l:${l.id}` === pinnedKey) ?? null
  const globe = routeMap ? logbookGlobeInputs(routeMap, pinnedFocus(pinnedFlight, pinnedLanding)) : null

  const flightFocus = (f: LogbookFlight): RowFocusHandlers | undefined => {
    const centre = routeCentre(positions, f.depIcao, f.arrIcao)
    return centre ? rowHandlers(`f:${f.id}`, centre) : undefined
  }
  const landingFocus = (l: LandingListRow): RowFocusHandlers | undefined => {
    const place = l.icao ? positions.get(l.icao) : undefined
    return place ? rowHandlers(`l:${l.id}`, place) : undefined
  }

  return {
    turnTo,
    onGlobeMoved,
    globe,
    flightFocus,
    landingFocus,
    pinnedFlightId: pinnedFlight?.id ?? null,
    pinnedLandingId: pinnedLanding?.id ?? null
  }
}

/**
 * What the globe shows for the pinned row: a flight's route, or a landing's airport.
 *
 * @param flight The pinned flight, if a flight is pinned.
 * @param landing The pinned landing, if a landing is pinned.
 * @returns The focus, or null with nothing pinned (or a landing with no airport).
 */
function pinnedFocus(flight: LogbookFlight | null, landing: LandingListRow | null): LogbookFocus {
  if (flight) return { kind: 'route', dep: flight.depIcao, arr: flight.arrIcao }
  if (landing?.icao) return { kind: 'airport', icao: landing.icao }
  return null
}

/**
 * The Logbook's count card (board 12): flights, block hours and distance, stacked.
 *
 * @param props The logbook's totals.
 * @returns The element.
 */
function LogbookCountCard(props: { stats: LogbookStats }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const number = new Intl.NumberFormat(i18n.language)
  const hours = Math.floor(props.stats.totalBlockMinutes / MINUTES_PER_HOUR)
  const nm = Math.round(props.stats.totalNm)
  return (
    <CountCard
      stacked
      items={[
        {
          value: number.format(props.stats.totalFlights),
          label: t('home.totals.flights', { count: props.stats.totalFlights })
        },
        { value: number.format(hours), label: t('home.totals.blockHours', { count: hours }) },
        { value: number.format(nm), label: t('home.totals.nm', { count: nm }) }
      ]}
    />
  )
}

/**
 * The network filter (board 12): "Show" and the four choices as one segmented control.
 *
 * @param props The choice, and what changes it.
 * @returns The element.
 */
function OnlineFilterBar(props: {
  value: OnlineFilter
  onChange: (filter: OnlineFilter) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-2.5 pb-1">
      <span className="text-[13px] text-muted-foreground" aria-hidden="true">
        {t('logbookView.onlineFilter.label')}
      </span>
      <div
        role="group"
        aria-label={t('logbookView.onlineFilter.label')}
        className="inline-flex overflow-hidden rounded-md border border-input"
      >
        {ONLINE_FILTERS.map((choice) => (
          <Button
            key={choice}
            type="button"
            size="xs"
            variant={props.value === choice ? 'default' : 'ghost'}
            aria-pressed={props.value === choice}
            className="rounded-none"
            onClick={() => props.onChange(choice)}
          >
            {choice === 'vatsim'
              ? 'VATSIM'
              : choice === 'ivao'
                ? 'IVAO'
                : t(`logbookView.onlineFilter.${choice}`)}
          </Button>
        ))}
      </div>
    </div>
  )
}
