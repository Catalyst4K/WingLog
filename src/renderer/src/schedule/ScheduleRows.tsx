/** Schedule rows grouped by UTC date. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Airline, Aircraft, ScheduledFlight } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { RowFocusHandlers } from '../globe/use-list-focus'
import { ShowOnGlobeButton } from '../components/ShowOnGlobeButton'
import { asyncHandler } from '../report-error'
import { AirlineMark } from '../airlines/AirlineMark'
import { scheduleDays } from './schedule-data'

/**
 * @param props Schedule data and the row actions.
 * @returns The grouped rows.
 */
export function ScheduleRows(props: {
  rows: ScheduledFlight[]
  /** The row whose route the globe shows. */
  pinnedKey: string | null
  planes: Map<number, Aircraft>
  airlines: Airline[]
  expected: (aircraft: Aircraft, out: string, id: number) => string | null
  focus: (row: ScheduledFlight) => RowFocusHandlers | undefined
  onFly: (row: ScheduledFlight, plane: Aircraft) => Promise<void>
  onEdit: (row: ScheduledFlight) => void
  onDelete: (row: ScheduledFlight) => Promise<void>
  onDispatch: () => void
  onTrack: () => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const dayFormat = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long', timeZone: 'UTC' })
  if (!props.rows.length) return <p className="py-4 text-sm text-muted-foreground">{t('schedule.empty')}</p>
  return (
    <div className="border-t-[3px] border-primary">
      <p className="px-2 py-2 text-xs font-medium text-muted-foreground">{t('schedule.out')}</p>
      {[...scheduleDays(props.rows)].map(([day, rows]) => (
        <section key={day}>
          <h2 className="border-b border-border px-2 py-2 text-sm font-semibold">
            {dayFormat.format(new Date(day + 'T00:00:00Z'))}
          </h2>
          {rows.map((row) => {
            const plane = props.planes.get(row.aircraftId)
            if (!plane) return null
            const expected = props.expected(plane, row.scheduledOutUtc, row.id)
            const { onShowOnGlobe, ...rowFocus } = props.focus(row) ?? {}
            return (
              <div
                key={row.id}
                {...rowFocus}
                data-pinned={row.uuid === props.pinnedKey}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-2 py-3 hover:bg-accent/50 focus-within:bg-accent/50 data-[pinned=true]:shadow-[inset_3px_0_0_var(--foreground)]"
              >
                <time className="font-mono text-sm" dateTime={row.scheduledOutUtc}>
                  {row.scheduledOutUtc.slice(11, 16)}
                </time>
                <div className="min-w-36 flex-1">
                  <div className="flex items-center gap-2 font-semibold">
                    <AirlineMark airline={props.airlines.find((airline) => airline.id === plane.airlineId)} />
                    {row.depIcao} → {row.arrIcao}
                    <ShowOnGlobeButton onShow={onShowOnGlobe} />
                  </div>
                  <div className="font-mono text-xs text-muted-foreground">
                    {[row.flightNumber, plane.registration, plane.icaoType].filter(Boolean).join(' · ')}
                  </div>
                  {expected && expected !== row.depIcao && (
                    <p className="text-xs text-amber-800 dark:text-amber-300">
                      {t('schedule.expected', { icao: expected })}
                    </p>
                  )}
                </div>
                {row.state === 'fly-now' ? (
                  <>
                    {Date.parse(row.scheduledOutUtc) < now && (
                      <span className="text-xs text-amber-800 dark:text-amber-300">
                        {t('schedule.overdue')}
                      </span>
                    )}
                    <Button
                      size="sm"
                      onClick={asyncHandler('Open scheduled flight', () => props.onFly(row, plane))}
                    >
                      {t('schedule.fly')}
                    </Button>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button size="icon" variant="ghost" aria-label={t('schedule.actions')}>
                          ⋯
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="grid w-max min-w-40 gap-1 p-1">
                        <Button variant="ghost" onClick={() => props.onEdit(row)}>
                          {t('schedule.edit')}
                        </Button>
                        <Button
                          variant="ghost"
                          className="border-t text-destructive"
                          onClick={asyncHandler('Delete scheduled flight', () => props.onDelete(row))}
                        >
                          {t('schedule.delete')}
                        </Button>
                      </PopoverContent>
                    </Popover>
                  </>
                ) : (
                  <ScheduledState state={row.state} onDispatch={props.onDispatch} onTrack={props.onTrack} />
                )}
              </div>
            )
          })}
        </section>
      ))}
    </div>
  )
}

function ScheduledState(props: {
  state: ScheduledFlight['state']
  onDispatch: () => void
  onTrack: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  switch (props.state) {
    case 'in-dispatch':
      return (
        <>
          <span className="text-sm text-amber-800 dark:text-amber-300">● {t('schedule.inDispatch')}</span>
          <Button size="sm" variant="outline" onClick={props.onDispatch}>
            {t('schedule.openDispatch')}
          </Button>
        </>
      )
    case 'flying':
      return (
        <>
          <span className="text-sm text-green-800 dark:text-green-300">● {t('schedule.flying')}</span>
          <Button size="sm" variant="outline" onClick={props.onTrack}>
            {t('schedule.openTrack')}
          </Button>
        </>
      )
    case 'flight-not-synced':
      return <span className="text-sm text-muted-foreground">{t('schedule.syncing')}</span>
    default:
      return null
  }
}
