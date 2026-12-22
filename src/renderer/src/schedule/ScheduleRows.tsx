/**
 * The Schedule's rows, grouped by UTC day (board 07): a table in a wide window, two lines a flight in a narrow one. The columns are one
 * grid that every row shares, so they line up whatever the language makes of the buttons.
 */
import { useState } from 'react'
import { Ellipsis } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../app-locale'
import type { Airline, Aircraft, ScheduledFlight } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import type { RowFocusHandlers } from '../globe/use-list-focus'
import { ShowOnGlobeButton } from '../components/ShowOnGlobeButton'
import { asyncHandler } from '../report-error'
import { AirlineMark } from '../airlines/AirlineMark'
import { scheduleDays } from './schedule-data'
import { dateLanguage, dayHeading, flightCode } from './schedule-format'

/** A line across the shared grid. */
const LINE_CLASS = '@3xl:col-span-full @3xl:grid @3xl:grid-cols-subgrid'
/** Fly now is solid on the row pointed at, focused or with its menu open, and outlined on the others. */
const FLY_CLASS =
  '[[data-scheduled]:not(:hover,:focus-within,:has([aria-expanded=true]))_&]:border-input [[data-scheduled]:not(:hover,:focus-within,:has([aria-expanded=true]))_&]:bg-transparent [[data-scheduled]:not(:hover,:focus-within,:has([aria-expanded=true]))_&]:text-foreground'
/** In a wide window with only a mouse, a row's actions show while it is the one in hand. */
const QUIET_ACTIONS_CLASS =
  '@3xl:not-any-pointer-coarse:opacity-0 group-hover/row:opacity-100! group-focus-within/row:opacity-100! has-aria-expanded:opacity-100!'

interface RowActions {
  onFly: (row: ScheduledFlight, plane: Aircraft) => Promise<void>
  onEdit: (row: ScheduledFlight) => void
  onDelete: (row: ScheduledFlight, plane: Aircraft) => Promise<void>
  onDispatch: () => void
  onTrack: () => void
}

/**
 * @param props Schedule data and the row actions.
 * @returns The grouped rows.
 */
export function ScheduleRows(
  props: RowActions & {
    rows: ScheduledFlight[]
    /** The time now, for the day names and what is overdue. */
    now: number
    /** The row whose route the globe shows. */
    pinnedKey: string | null
    planes: Map<number, Aircraft>
    airlines: Airline[]
    expected: (aircraft: Aircraft, out: string, id: number) => string | null
    /** The great-circle distance, once both airports are known. */
    distanceNm: (row: ScheduledFlight) => number | null
    focus: (row: ScheduledFlight) => RowFocusHandlers | undefined
  }
): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const language = dateLanguage(i18n.language)
  return (
    <div className="border-t-[3px] border-foreground @3xl:grid @3xl:grid-cols-[auto_auto_auto_minmax(0,1fr)_auto_auto] @3xl:gap-x-3">
      <div
        data-testid="schedule-headings"
        className={cn(LINE_CLASS, 'hidden px-2 pt-2 pb-1.5 text-[13px] text-muted-foreground')}
      >
        <span>
          {t('schedule.out')} <span aria-hidden="true">↑</span>
        </span>
        <span>{t('logbookView.sortColumns.flight')}</span>
        <span>{t('logbookView.sortColumns.route')}</span>
        <span>{t('logbookView.sortColumns.aircraft')}</span>
        <span className="text-right">{t('home.totals.nm', { count: 0 })}</span>
      </div>
      {[...scheduleDays(props.rows)].map(([day, rows]) => {
        const heading = dayHeading(day, props.now, language)
        return (
          <section key={day} className={LINE_CLASS}>
            <h2 className="col-span-full px-2 pt-3 pb-1 font-display text-sm font-semibold text-muted-foreground">
              {heading.name} <span className="font-medium">· {heading.date}</span>
            </h2>
            {rows.map((row) => {
              const plane = props.planes.get(row.aircraftId)
              if (!plane) return null
              return (
                <ScheduleRow
                  key={row.id}
                  row={row}
                  plane={plane}
                  airline={props.airlines.find((airline) => airline.id === plane.airlineId)}
                  overdue={row.state === 'fly-now' && Date.parse(row.scheduledOutUtc) < props.now}
                  expected={props.expected(plane, row.scheduledOutUtc, row.id)}
                  distanceNm={props.distanceNm(row)}
                  pinned={row.uuid === props.pinnedKey}
                  focus={props.focus(row)}
                  actions={props}
                />
              )
            })}
          </section>
        )
      })}
    </div>
  )
}

function ScheduleRow(props: {
  row: ScheduledFlight
  plane: Aircraft
  airline: Airline | undefined
  overdue: boolean
  expected: string | null
  distanceNm: number | null
  pinned: boolean
  focus: RowFocusHandlers | undefined
  actions: RowActions
}): React.JSX.Element {
  const { t } = useTranslation()
  const { row, plane, airline } = props
  const { onShowOnGlobe, ...rowFocus } = props.focus ?? {}
  const elsewhere = props.expected && props.expected !== row.depIcao ? props.expected : null
  return (
    <div
      {...rowFocus}
      data-scheduled
      data-pinned={props.pinned}
      className={cn(
        LINE_CLASS,
        'group/row flex flex-wrap items-center gap-x-3 rounded-[4px] border-t border-border px-2 py-2 hover:bg-[var(--glass-solid)] focus-within:bg-[var(--glass-solid)] has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset has-aria-expanded:bg-[var(--glass-solid)] has-aria-expanded:ring-2 has-aria-expanded:ring-ring has-aria-expanded:ring-inset data-[pinned=true]:shadow-[inset_3px_0_0_var(--foreground)] @3xl:min-h-[50px] @3xl:py-1'
      )}
    >
      <time className="font-mono text-base" dateTime={row.scheduledOutUtc}>
        {row.scheduledOutUtc.slice(11, 16)}
      </time>
      <span className="flex items-center gap-2.5 font-display text-base font-bold">
        <AirlineMark airline={airline} />
        {flightCode(airline?.icao ?? plane.operatorIcao, row.flightNumber) ?? '—'}
      </span>
      {/* In a wide window (1080 and up) the globe button shows only on focus, in a slot after the route that is always kept: the
          route stays readable and the columns don't move under the keyboard. */}
      <span className="relative flex items-center font-mono text-[15px] whitespace-nowrap min-[1080px]:not-any-pointer-coarse:pr-9 min-[1080px]:not-any-pointer-coarse:[&_button]:absolute! min-[1080px]:not-any-pointer-coarse:[&_button]:right-0">
        {row.depIcao} → {row.arrIcao}
        <ShowOnGlobeButton onShow={onShowOnGlobe} />
      </span>
      {/* The second line of a narrow row; in a wide one its parts are cells of the grid. */}
      <div className="order-last flex basis-full flex-wrap items-center gap-x-3.5 gap-y-1 pl-[60px] text-sm @3xl:contents">
        <span className="text-muted-foreground @3xl:text-[15px]">
          <span className="font-display font-semibold whitespace-nowrap text-foreground">
            {plane.registration}
          </span>
          {plane.icaoType && <span className="whitespace-nowrap"> · {plane.icaoType}</span>}
        </span>
        <span className="font-mono whitespace-nowrap text-muted-foreground @3xl:text-right @3xl:text-[15px] @3xl:text-foreground">
          {props.distanceNm === null ? '—' : formatNumber(Math.round(props.distanceNm))}
          <span className="@3xl:hidden"> {t('home.totals.nm', { count: 0 })}</span>
        </span>
        <div className="flex flex-wrap gap-x-3.5 gap-y-1 empty:hidden @3xl:col-start-2 @3xl:-col-end-1 @3xl:row-start-2 @3xl:-mt-0.5 @3xl:pb-1.5">
          <StateNote state={row.state} />
          {props.overdue && <Note light="amber">{t('schedule.overdue')}</Note>}
          {elsewhere && (
            <Note light="amber">
              {t('schedule.expected', {
                registration: plane.registration,
                icao: elsewhere,
                dep: row.depIcao
              })}
            </Note>
          )}
        </div>
      </div>
      <div className="ml-auto flex items-center justify-end gap-2 @3xl:col-start-6 @3xl:row-start-1">
        <Actions row={row} plane={plane} actions={props.actions} />
      </div>
    </div>
  )
}

/**
 * A line with its light, as the boards draw a warning or a state.
 *
 * @param props The light's colour and the words.
 * @returns The element.
 */
export function Note(props: { light: 'amber' | 'green'; children: React.ReactNode }): React.JSX.Element {
  return (
    <span className="flex items-center gap-1.5 text-[13.5px] text-muted-foreground">
      <span
        aria-hidden="true"
        className={cn(
          'size-2 shrink-0 rounded-full',
          props.light === 'amber' ? 'bg-amber-500' : 'bg-green-500'
        )}
      />
      <span>{props.children}</span>
    </span>
  )
}

function StateNote(props: { state: ScheduledFlight['state'] }): React.JSX.Element | null {
  const { t } = useTranslation()
  if (props.state === 'in-dispatch') return <Note light="amber">{t('schedule.inDispatch')}</Note>
  if (props.state === 'flying') return <Note light="green">{t('schedule.flying')}</Note>
  if (props.state === 'flight-not-synced') {
    return <span className="text-[13.5px] text-muted-foreground">{t('schedule.syncing')}</span>
  }
  return null
}

function Actions(props: {
  row: ScheduledFlight
  plane: Aircraft
  actions: RowActions
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const { row, plane, actions } = props
  if (row.state === 'in-dispatch') {
    return (
      <Button size="sm" variant="outline" onClick={actions.onDispatch}>
        {t('schedule.openDispatch')}
      </Button>
    )
  }
  if (row.state === 'flying') {
    return (
      <Button size="sm" variant="outline" onClick={actions.onTrack}>
        {t('schedule.openTrack')}
      </Button>
    )
  }
  const remove = asyncHandler('Delete scheduled flight', () => actions.onDelete(row, plane))
  // The flight it names may never arrive: the row can still be got rid of.
  if (row.state === 'flight-not-synced') {
    return (
      <div className={cn('flex items-center gap-2', QUIET_ACTIONS_CLASS)}>
        <RowMenu onDelete={remove} />
      </div>
    )
  }
  if (row.state !== 'fly-now') return null
  return (
    <div className={cn('flex items-center gap-2', QUIET_ACTIONS_CLASS)}>
      <Button
        size="sm"
        className={FLY_CLASS}
        onClick={asyncHandler('Open scheduled flight', () => actions.onFly(row, plane))}
      >
        {t('schedule.fly')}
      </Button>
      <RowMenu onEdit={() => actions.onEdit(row)} onDelete={remove} />
    </div>
  )
}

function RowMenu(props: { onEdit?: () => void; onDelete: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const pick = (action: () => void) => () => {
    setOpen(false)
    action()
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={t('schedule.actions')}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-max min-w-40 flex-col p-1">
        {props.onEdit && (
          <>
            <Button variant="ghost" size="sm" className="justify-start" onClick={pick(props.onEdit)}>
              {t('schedule.editMenu')}
            </Button>
            <div className="my-1 h-px bg-border" />
          </>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="justify-start text-destructive hover:text-destructive"
          onClick={pick(props.onDelete)}
        >
          {t('fleetView.detail.delete')}
        </Button>
      </PopoverContent>
    </Popover>
  )
}
