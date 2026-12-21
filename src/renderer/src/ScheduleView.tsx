/** The glass schedule and its routes. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isRetired } from '@shared/aircraft'
import type { Airline, Aircraft, FleetStats, ScheduledFlight, ScheduleDispatch } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { AirlineChips, type FleetPage } from './airlines/FleetAirlines'
import { CountCard } from './components/CountCard'
import { ListColumn } from './components/ListColumn'
import { ListGlobe } from './globe/ListGlobe'
import { useAirportPositions } from './globe/use-airport-positions'
import { useListFocus } from './globe/use-list-focus'
import { useNarrowWindow } from './hooks/use-narrow-window'
import { useConfirm } from './hooks/use-confirm'
import { useDataChanged } from './app/use-data-changed'
import { winglogApi } from './data/winglog-api'
import { runAsync } from './report-error'
import { logbookGlobeInputs, routeCentre, routeMapPositions } from './logbook/logbook-globe'
import { ScheduleEditor } from './schedule/ScheduleEditor'
import { ScheduleRows } from './schedule/ScheduleRows'
import { expectedAirport } from './schedule/schedule-data'

/**
 * @param props Navigation and the current Dispatch state.
 * @returns Schedule and route globe.
 */
export function ScheduleView(props: {
  onFly: (fill: ScheduleDispatch) => void
  onDispatch: () => void
  onTrack: () => void
  hasPlan: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [data, setData] = useState<{
    rows: ScheduledFlight[]
    aircraft: Aircraft[]
    airlines: Airline[]
    stats: FleetStats[]
  }>({ rows: [], aircraft: [], airlines: [], stats: [] })
  const [selected, setSelected] = useState<FleetPage>('all')
  const page =
    typeof selected === 'number' && !data.airlines.some((a) => a.id === selected) ? 'all' : selected
  const [editor, setEditor] = useState<ScheduledFlight | null | undefined>()
  const [confirm, dialog] = useConfirm()
  const [loadError, setLoadError] = useState(false)
  const narrow = useNarrowWindow()
  const focus = useListFocus()

  async function reload(): Promise<void> {
    const api = winglogApi()
    try {
      const [rows, aircraft, airlines, stats] = await Promise.all([
        api.scheduleList(),
        api.aircraftList(),
        api.fleetAirlines(),
        api.logbookFleetStats()
      ])
      setData({ rows, aircraft: aircraft.filter((a) => !isRetired(a)), airlines, stats })
      setLoadError(false)
    } catch {
      setLoadError(true)
    }
  }
  useEffect(() => runAsync('Load schedule', Promise.resolve().then(reload)), [])
  useDataChanged(() => runAsync('Refresh schedule', reload()))
  const planes = new Map(data.aircraft.map((a) => [a.id, a]))
  const matches = (a: Aircraft | undefined, id: FleetPage): boolean =>
    !!a && (id === 'all' || a.airlineId === id)
  const rows = data.rows.filter((row) => matches(planes.get(row.aircraftId), page))
  const positions = useAirportPositions([...new Set(rows.flatMap((r) => [r.depIcao, r.arrIcao]))], 'Schedule')
  const airports = new Map(positions.map((a) => [a.icao, a]))
  const map = {
    skippedRoutes: 0,
    routes: rows.flatMap((row) => {
      const a = airports.get(row.depIcao),
        b = airports.get(row.arrIcao)
      return a && b ? [{ a, b, flights: 1, lastFlownUtc: null }] : []
    })
  }
  const at = routeMapPositions(map)
  const globe = logbookGlobeInputs(map, null)
  const aircraft = data.aircraft.filter((a) => matches(a, page))
  const expected = (a: Aircraft, out: string, id?: number): string | null =>
    expectedAirport(data.rows, a, data.stats, out, id)

  async function fly(row: ScheduledFlight, plane: Aircraft): Promise<void> {
    if (
      props.hasPlan &&
      !(await confirm({
        title: t('schedule.replace'),
        description: t('schedule.replaceHint'),
        confirmLabel: t('schedule.fly')
      }))
    )
      return
    props.onFly({ flight: row, operatorIcao: plane.operatorIcao ?? '' })
  }
  async function remove(row: ScheduledFlight): Promise<void> {
    if (
      !(await confirm({
        title: t('schedule.delete'),
        description: t('schedule.deleteHint'),
        confirmLabel: t('schedule.delete'),
        destructive: true
      }))
    )
      return
    try {
      await winglogApi().scheduleDelete(row.id)
      await reload()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  const count = rows.length > 0 && (
    <CountCard
      items={[
        {
          value: new Intl.NumberFormat(i18n.language).format(rows.length),
          label: t('home.totals.flights', { count: rows.length })
        }
      ]}
    />
  )
  const column = (
    <ListColumn
      label={t('app.tabs.schedule')}
      narrow={narrow}
      countCard={count}
      header={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <AirlineChips
            airlines={data.airlines}
            page={page}
            select={setSelected}
            count={(id) => data.rows.filter((row) => matches(planes.get(row.aircraftId), id)).length}
          />
          {narrow && count}
          <Button disabled={!aircraft.length} onClick={() => setEditor(null)}>
            {t('schedule.add')}
          </Button>
        </div>
      }
    >
      {loadError ? (
        <p role="alert">{t('schedule.loadError')}</p>
      ) : (
        <ScheduleRows
          rows={rows}
          planes={planes}
          airlines={data.airlines}
          expected={expected}
          focus={(row) => {
            const centre = routeCentre(at, row.depIcao, row.arrIcao)
            return centre ? focus.rowHandlers(row.uuid, centre) : undefined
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
      {...globe}
      routes={globe.routes.map((route) => ({ ...route, scheduled: true }))}
      planned={null}
      turnTo={focus.turnTo}
      onMovedByHand={focus.onGlobeMoved}
      narrow={narrow}
      label={t('app.tabs.schedule')}
      className={narrow ? 'relative -mt-12 h-[640px]' : undefined}
    />
  )
  return (
    <div
      className={
        narrow ? '@container h-full overflow-y-auto pb-4' : '@container relative h-full overflow-hidden'
      }
    >
      <h1 className="sr-only">{t('app.tabs.schedule')}</h1>
      {!narrow && globeElement}
      {column}
      {narrow && globeElement}
      {editor !== undefined && (
        <ScheduleEditor
          row={editor}
          aircraft={editor ? data.aircraft : aircraft}
          onClose={() => setEditor(undefined)}
          expected={(id, out) => {
            const a = planes.get(id)
            return a ? expected(a, out + ':00.000Z', editor?.id) : null
          }}
          onSaved={async (id) => {
            if (page !== 'all') setSelected(planes.get(id)?.airlineId ?? null)
            setEditor(undefined)
            await reload()
          }}
        />
      )}
      {dialog}
    </div>
  )
}
