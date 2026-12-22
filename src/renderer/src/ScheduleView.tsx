/** The glass schedule and its routes. */
import { useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from './app-locale'
import type { Aircraft, Airline, DispatchOfp, ScheduledFlight, ScheduleDispatch } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { AirlineChips, type FleetPage } from './airlines/FleetAirlines'
import { CountCard } from './components/CountCard'
import { LIST_STACK_WIDTH, ListColumn } from './components/ListColumn'
import { ListPageLayout, ListPreviewActions } from './components/ListPreviewActions'
import { useGlobeTarget, useListPreview } from './components/use-list-preview'
import { ListGlobe } from './globe/ListGlobe'
import { useListFocus, withGlobeReveal } from './globe/use-list-focus'
import { useNarrowWindow } from './hooks/use-narrow-window'
import { useConfirm } from './hooks/use-confirm'
import { ScheduleEditor } from './schedule/ScheduleEditor'
import { ScheduleRows } from './schedule/ScheduleRows'
import { expectedAirport } from './schedule/schedule-data'
import { dateLanguage, formatWait } from './schedule/schedule-format'
import { useScheduleGlobe } from './schedule/use-schedule-globe'
import { useNow, useSchedule } from './schedule/use-schedule'
import { useScheduleActions } from './schedule/use-schedule-actions'

/**
 * @param props Navigation and the current Dispatch state.
 * @returns Schedule and route globe.
 */
export function ScheduleView(props: {
  onFly: (fill: ScheduleDispatch) => void
  onDispatch: () => void
  onTrack: () => void
  hasPlan: boolean
  /** The SimBrief plan Dispatch holds and hasn't flown, if that is what it holds. */
  dispatchPlan: DispatchOfp | null
}): React.JSX.Element {
  const { t } = useTranslation()
  const { data, loadError, reload } = useSchedule()
  const now = useNow()
  const [selected, setSelected] = useState<FleetPage>('all')
  const page = shownPage(selected, data.airlines)
  const airline = data.airlines.find((a) => a.id === page)
  const [editor, setEditor] = useState<ScheduledFlight | null | undefined>()
  const [confirm, dialog] = useConfirm()
  const narrow = useNarrowWindow(LIST_STACK_WIDTH)
  const focus = useListFocus()
  const [expanded, setExpanded] = useState(false)
  const { previewRows, rowLimit } = useListPreview(narrow, expanded)
  const { globeTarget, showGlobe } = useGlobeTarget()
  const savedScrollRef = useRef({ page: 0, table: 0 })

  const planes = new Map(data.aircraft.map((a) => [a.id, a]))
  const matches = (a: Aircraft | undefined, id: FleetPage): boolean =>
    !!a && (id === 'all' || a.airlineId === id)
  const rows = data.rows.filter((row) => matches(planes.get(row.aircraftId), page))
  // Only a row in the chosen fleet keeps its route drawn: another airline's row leaves with the filter.
  const pinned = rows.find((row) => row.uuid === focus.pinnedKey)
  const { globe, centreOf, distanceNm } = useScheduleGlobe(rows, pinned)
  const aircraft = data.aircraft.filter((a) => matches(a, page))
  const expected = (a: Aircraft, out: string, id?: number): string | null =>
    expectedAirport(data.rows, a, data.stats, out, id)

  const { fly, remove } = useScheduleActions({
    hasPlan: props.hasPlan,
    plan: props.dispatchPlan,
    airlines: data.airlines,
    confirm,
    onFly: props.onFly,
    reload
  })

  const count = rows.length > 0 && <ScheduleCount rows={rows} now={now} />
  const column = (
    <ListColumn
      label={t('app.tabs.schedule')}
      narrow={narrow}
      countCard={!narrow && count}
      header={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <AirlineChips
            airlines={data.airlines}
            page={page}
            select={setSelected}
            count={(id) => data.rows.filter((row) => matches(planes.get(row.aircraftId), id)).length}
          />
          <div className="ml-auto flex flex-wrap items-center gap-2 max-[1080px]:w-full max-[1080px]:justify-end">
            {narrow && <div className="mr-auto">{count}</div>}
            {narrow && (
              <ListPreviewActions
                count={rows.length}
                previewRows={previewRows}
                expanded={expanded}
                onExpandedChange={setExpanded}
                onShowGlobe={rows.length > 0 ? showGlobe : undefined}
              />
            )}
            <Button
              size="sm"
              className="font-semibold any-pointer-coarse:min-h-11"
              disabled={!aircraft.length}
              onClick={() => setEditor(null)}
            >
              <Plus aria-hidden="true" />
              {t('schedule.add')}
            </Button>
          </div>
        </div>
      }
    >
      {loadError ? (
        <p role="alert">{t('schedule.loadError')}</p>
      ) : rows.length === 0 ? (
        <EmptySchedule airline={airline} />
      ) : (
        <ScheduleRows
          now={now}
          distanceNm={distanceNm}
          rows={rows.slice(0, rowLimit)}
          pinnedKey={pinned?.uuid ?? null}
          planes={planes}
          airlines={data.airlines}
          expected={expected}
          focus={(row) => {
            const centre = centreOf(row)
            return centre
              ? withGlobeReveal(focus.rowHandlers(row.uuid, centre), narrow ? showGlobe : undefined)
              : undefined
          }}
          onFly={fly}
          onEdit={setEditor}
          onDelete={remove}
          onDispatch={props.onDispatch}
          onTrack={props.onTrack}
        />
      )}
    </ListColumn>
  )
  const globeElement = (
    <ListGlobe
      routes={globe.routes.map((route) => ({ ...route, scheduled: true }))}
      planned={null}
      highlight={globe.highlight}
      highlightScheduled
      quietRoutes
      routeCaption={globe.caption}
      airports={globe.airports}
      openingCentre={globe.openingCentre}
      turnTo={pinned ? focus.turnTo : null}
      onMovedByHand={focus.onGlobeMoved}
      narrow={narrow}
      label={t('app.tabs.schedule')}
      className={narrow ? 'relative -mt-12 h-[640px]' : undefined}
    />
  )
  return (
    <>
      <ListPageLayout
        title={t('app.tabs.schedule')}
        narrow={narrow}
        column={column}
        globe={globeElement}
        globeRef={globeTarget}
        savedScrollRef={savedScrollRef}
      />
      {editor !== undefined && (
        <ScheduleEditor
          row={editor}
          aircraft={editor ? data.aircraft : aircraft}
          airlines={data.airlines}
          onClose={() => setEditor(undefined)}
          expected={(id, out) => {
            const a = planes.get(id)
            // A departure time being retyped is briefly empty: there is no moment to predict for.
            return a && out ? expected(a, out + ':00.000Z', editor?.id) : null
          }}
          onSaved={async (id) => {
            if (page !== 'all') setSelected(planes.get(id)?.airlineId ?? null)
            setEditor(undefined)
            await reload()
          }}
        />
      )}
      {dialog}
    </>
  )
}

/**
 * @param selected The page chosen.
 * @param airlines The airlines there are.
 * @returns That page, or All once its airline has gone.
 */
function shownPage(selected: FleetPage, airlines: Airline[]): FleetPage {
  const gone = typeof selected === 'number' && !airlines.some((a) => a.id === selected)
  return gone ? 'all' : selected
}

/**
 * @param props The flights shown and the time now.
 * @returns How many there are, and how long until the next one leaves.
 */
function ScheduleCount(props: { rows: ScheduledFlight[]; now: number }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const { rows, now } = props
  const items = [
    {
      value: formatNumber(rows.length),
      label: t('home.totals.flights', { count: rows.length })
    }
  ]
  const next = rows.find((row) => row.state === 'fly-now' && Date.parse(row.scheduledOutUtc) >= now)
  if (next) {
    const wait = Date.parse(next.scheduledOutUtc) - now
    items.push({ value: formatWait(wait, dateLanguage(i18n.language)), label: t('schedule.toNext') })
  }
  return <CountCard items={items} />
}

function EmptySchedule(props: { airline: Airline | undefined }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <p className="m-0 border-t-[3px] border-foreground px-2 py-6 text-[15px] text-muted-foreground">
      {props.airline ? t('schedule.emptyAirline', { name: props.airline.name }) : t('schedule.empty')}
    </p>
  )
}
