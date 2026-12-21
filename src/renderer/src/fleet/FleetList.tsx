/**
 * Fleet's list over the turning globe (docs glass-lists.md, step 2; board 03): the glass column with the Active and Retired tabs (only
 * when something is retired) and New aircraft in its header, the count card at the top right, and the globe behind showing where the
 * active aircraft are, turning to the airport of the aircraft the pointer or keyboard rests on. In a narrow window the column is in the
 * page's flow with the globe below it. With no active aircraft there is no globe, only the column with its empty state.
 */

import type { Airline } from '@shared/ipc'
import { useTranslation } from 'react-i18next'
import type { Aircraft, AircraftLastParked, FleetStats } from '@shared/ipc'
import { CountCard } from '../components/CountCard'
import { FolderTabs, FolderTabsContent, FolderTabsList, FolderTabsTrigger } from '../components/FolderTabs'
import { LIST_STACK_WIDTH, ListColumn } from '../components/ListColumn'
import { ListPageLayout, ListPreviewActions } from '../components/ListPreviewActions'
import { useGlobeTarget, useListPreview } from '../components/use-list-preview'
import { ListGlobe } from '../globe/ListGlobe'
import { useAirportPositions } from '../globe/use-airport-positions'
import { withGlobeReveal, type useListFocus } from '../globe/use-list-focus'
import { useNarrowWindow } from '../hooks/use-narrow-window'
import { ActiveFleetTable, RetiredFleetTable, type FleetSortKey } from './FleetTables'
import { fleetAirportCodes, fleetGlobeInputs } from './fleet-globe'

export type FleetTab = 'active' | 'retired'

/**
 * With nothing retired there are no tabs, so the active list is the one shown whichever tab was left open.
 *
 * @param tab The tab left open.
 * @param hasRetired Whether there are retired aircraft to show.
 * @returns The list shown.
 */
function shownTab(tab: FleetTab, hasRetired: boolean): FleetTab {
  return hasRetired ? tab : 'active'
}

/**
 * The Fleet list page.
 *
 * @param props The fleet, its sorted active aircraft and their stats and stands, where each aircraft is, the sort state, the empty
 *   state, New aircraft (null where this computer can't add one), and what opens an aircraft.
 * @returns The element.
 */
export function FleetList({
  savedScrollRef,
  ...props
}: {
  airlines: Airline[]
  pages: React.ReactNode
  fleet: Aircraft[]
  /** The active aircraft, sorted. */
  active: Aircraft[]
  retired: Aircraft[]
  stats: FleetStats[]
  lastParked: AircraftLastParked[]
  /** The airport an aircraft is at (its own, else its last arrival), or null. */
  airportOf: (aircraft: Aircraft) => string | null
  sortKey: FleetSortKey
  sortDir: 'asc' | 'desc'
  onSort: (key: FleetSortKey) => void
  /** What the list says with no active aircraft: the host's line, or the client's. */
  empty: React.ReactNode
  /** The New aircraft button, or null. */
  newAircraft: React.ReactNode
  onOpen: (id: number) => void
  savedScrollRef: React.RefObject<{ page: number; table: number }>
  focus: ReturnType<typeof useListFocus>
  tab: FleetTab
  onTabChange: (tab: FleetTab) => void
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const narrow = useNarrowWindow(LIST_STACK_WIDTH)
  const { previewRows, rowLimit } = useListPreview(narrow, props.expanded)
  const { onTabChange } = props
  const hasRetired = props.retired.length > 0
  const tab = shownTab(props.tab, hasRetired)
  const { turnTo, pinnedKey, rowHandlers, onGlobeMoved } = props.focus

  const located = props.active.map((a) => ({ registration: a.registration, icao: props.airportOf(a) }))
  const airportCodes = fleetAirportCodes(located)
  const positions = useAirportPositions(airportCodes, 'FleetList')
  const pinned = props.active.find((a) => String(a.id) === pinnedKey) ?? null
  const globe = fleetGlobeInputs(
    located,
    positions,
    pinned ? props.airportOf(pinned) : null,
    pinned?.registration
  )

  const number = new Intl.NumberFormat(i18n.language)
  const airportCount = airportCodes.length
  const activeIds = new Set(props.active.map((plane) => plane.id))
  const hours = props.stats.reduce(
    (sum, row) => (activeIds.has(row.aircraftId) ? sum + row.totalHours : sum),
    0
  )
  const countCard = props.active.length > 0 && (
    <CountCard
      items={[
        {
          value: number.format(props.active.length),
          label: t('home.totals.aircraft', { count: props.active.length })
        },
        { value: number.format(airportCount), label: t('home.totals.airports', { count: airportCount }) },
        {
          value: number.format(Math.floor(hours)),
          label: t('home.totals.blockHours', { count: Math.floor(hours) })
        }
      ]}
    />
  )

  const { globeTarget, showGlobe } = useGlobeTarget()
  const rowFocus = (a: Aircraft): ReturnType<typeof rowHandlers> | undefined => {
    const icao = props.airportOf(a)
    const place = positions.find((p) => p.icao === icao)
    if (!place) return undefined
    const focus = rowHandlers(String(a.id), [place.lon, place.lat])
    return withGlobeReveal(focus, narrow ? showGlobe : undefined)
  }
  const activeList =
    props.active.length === 0 ? (
      props.empty
    ) : (
      <ActiveFleetTable
        airlines={props.airlines}
        rows={props.active.slice(0, rowLimit)}
        stats={props.stats}
        lastParked={props.lastParked}
        sortKey={props.sortKey}
        sortDir={props.sortDir}
        onSort={props.onSort}
        onOpen={props.onOpen}
        rowFocus={rowFocus}
        pinnedId={pinned?.id ?? null}
      />
    )

  const currentCount = tab === 'active' ? props.active.length : props.retired.length
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      {props.pages}
      {hasRetired ? (
        <FolderTabsList className="w-auto border-b-0">
          <FolderTabsTrigger value="active">
            {t('fleetView.activeTab', { count: props.active.length })}
          </FolderTabsTrigger>
          <FolderTabsTrigger value="retired">
            {t('fleetView.retiredTab', { count: props.retired.length })}
          </FolderTabsTrigger>
        </FolderTabsList>
      ) : (
        <span />
      )}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {narrow && (
          <ListPreviewActions
            count={currentCount}
            previewRows={previewRows}
            expanded={props.expanded}
            onExpandedChange={props.onExpandedChange}
            onShowGlobe={props.active.length > 0 ? showGlobe : undefined}
          />
        )}
        {props.newAircraft}
      </div>
    </div>
  )
  const column = (
    <ListColumn label={t('fleetView.title')} header={header} countCard={countCard} narrow={narrow}>
      {hasRetired ? (
        <>
          <FolderTabsContent value="active">{activeList}</FolderTabsContent>
          <FolderTabsContent value="retired">
            <RetiredFleetTable
              airlines={props.airlines}
              rows={props.retired.slice(0, rowLimit)}
              fleet={props.fleet}
              onOpen={props.onOpen}
            />
          </FolderTabsContent>
        </>
      ) : (
        activeList
      )}
    </ListColumn>
  )
  const globeElement = props.active.length > 0 && (
    <ListGlobe
      routes={[]}
      planned={null}
      airports={globe.airports}
      openingCentre={globe.openingCentre}
      turnTo={turnTo}
      onMovedByHand={onGlobeMoved}
      narrow={narrow}
      label={t('fleetView.globeLabel')}
      className={narrow ? 'relative -mt-12 h-[640px]' : undefined}
    />
  )

  return (
    // The tabs' root is only there for Radix: `contents` keeps it out of the layout, so the column sits on the page's own box.
    <FolderTabs value={tab} onValueChange={(value) => onTabChange(value as FleetTab)} className="contents">
      <ListPageLayout
        title={t('fleetView.title')}
        narrow={narrow}
        column={column}
        globe={globeElement}
        globeRef={globeTarget}
        savedScrollRef={savedScrollRef}
      />
    </FolderTabs>
  )
}
