/**
 * The Logbook's Stats tab (docs home-page.md, D5 and step 2; glass round 4, board 13): six totals, the nine records (a dot on the seven
 * that take turns on Home; a record naming a flight opens it), the last 12 months, and the five most flown routes and aircraft types.
 * Plain HTML bars, no chart library. Wide, the records sit on the left and the charts on the right; narrow, one column.
 */

import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { METRES_PER_NM } from '@shared/geo'
import type { HomeStats } from '@shared/ipc'
import { SectionHeading } from '@/components/SectionHeading'
import { Skeleton } from '@/components/ui/skeleton'
import { useDataChanged } from '../app/use-data-changed'
import { winglogApi } from '../data/winglog-api'
import { ALL_RECORDS, ROTATING_FACTS, recordWords, type RecordKey } from '../home/home-facts'
import { reportError } from '../report-error'
import { LoadFailedCard } from '../home/HomePane'
import { appLocale } from '../app-locale'
import { useFlightTimes } from '../app/flight-times-context'

const MINUTES_PER_HOUR = 60

/**
 * The Stats tab: reads the stats when it opens and again when another WingLog changes the data behind it.
 *
 * @param props What opens a flight a record names.
 * @returns The element.
 */
export function StatsView(props: {
  airlineId?: number | null
  onOpenFlight: (flightId: number) => void
}): React.JSX.Element {
  const [stats, setStats] = useState<HomeStats | null>(null)
  const [failed, setFailed] = useState(false)
  const reload = (): void => {
    const api = winglogApi()
    const request =
      props.airlineId === undefined ? api.logbookGetHomeStats() : api.logbookGetHomeStats(props.airlineId)
    request.then(
      (next) => {
        setStats(next)
        setFailed(false)
      },
      (error: unknown) => {
        reportError('StatsView logbookGetHomeStats', error)
        setFailed(true)
      }
    )
  }
  useEffect(reload, [props.airlineId])
  useDataChanged(reload)
  if (!stats) return failed ? <LoadFailedCard onRetry={reload} /> : <Skeleton className="h-40 w-full" />
  return <Stats stats={stats} onOpenFlight={props.onOpenFlight} />
}

/**
 * The stats as read.
 *
 * @param props The stats, and what opens a flight.
 * @returns The element.
 */
function Stats(props: { stats: HomeStats; onOpenFlight: (flightId: number) => void }): React.JSX.Element {
  const { t } = useTranslation()
  const { stats } = props
  if (stats.totals.flights === 0) {
    return (
      <div className="flex flex-col gap-4">
        <Totals stats={stats} />
        <p className="m-0 border-t-[3px] border-foreground pt-3 text-sm text-muted-foreground">
          {t('logbookStats.empty')}
        </p>
      </div>
    )
  }
  return (
    <div className="@container flex flex-col gap-4">
      <Totals stats={stats} />
      <div className="grid grid-cols-1 gap-x-7 gap-y-5 @3xl:grid-cols-2">
        <Records stats={stats} onOpenFlight={props.onOpenFlight} />
        <div className="flex min-w-0 flex-col gap-5">
          <Months months={stats.months} />
          <Bars
            title={t('logbookStats.mostFlownRoutes')}
            aside={t('logbookStats.bothWays')}
            rows={stats.topRoutes.map((route) => ({
              label: `${route.depIcao} ⇄ ${route.arrIcao}`,
              value: route.flights
            }))}
          />
          <Bars
            title={t('logbookStats.aircraftTypes')}
            aside={t('logbookStats.topOf', { shown: stats.topTypes.length, count: stats.typeCount })}
            rows={stats.topTypes.map((type) => ({ label: type.icaoType, value: type.flights }))}
          />
        </div>
      </div>
    </div>
  )
}

/**
 * The six totals, large.
 *
 * @param props The stats.
 * @returns The element.
 */
function Totals(props: { stats: HomeStats }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const number = new Intl.NumberFormat(i18n.language)
  const { totals } = props.stats
  const hours = Math.floor(totals.blockMinutes / MINUTES_PER_HOUR)
  const nm = Math.round(totals.distanceM / METRES_PER_NM)
  const cells: [number, string][] = [
    [totals.flights, t('home.totals.flights', { count: totals.flights })],
    [hours, t('home.totals.blockHours', { count: hours })],
    [nm, t('home.totals.nm', { count: nm })],
    [totals.airports, t('home.totals.airports', { count: totals.airports })],
    [totals.countries, t('home.totals.countries', { count: totals.countries })],
    [totals.aircraft, t('home.totals.aircraft', { count: totals.aircraft })]
  ]
  return (
    <dl className="m-0 flex flex-wrap gap-x-8 gap-y-3">
      {cells.map(([value, label]) => (
        <div key={label} className="flex flex-col-reverse">
          <dt className="text-[13px] text-muted-foreground">{label}</dt>
          <dd className="m-0 font-display text-[28px] leading-tight font-bold tracking-[-0.01em] tabular-nums">
            {number.format(value)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The nine records, with a dot on the seven that take turns on Home. One the logbook can't give yet is left out.
 *
 * @param props The stats, and what opens a flight.
 * @returns The element.
 */
function Records(props: { stats: HomeStats; onOpenFlight: (flightId: number) => void }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const times = useFlightTimes()
  const rotating = new Set<RecordKey>(ROTATING_FACTS)
  const rows = ALL_RECORDS.flatMap((key) => {
    const words = recordWords(props.stats.records, key, t, i18n.language, 'stats', times)
    return words ? [{ key, words }] : []
  })
  return (
    <section className="min-w-0">
      <SectionHeading title={t('logbookStats.records')} aside={`• ${t('logbookStats.takesTurns')}`} />
      <ul className="m-0 list-none p-0">
        {rows.map(({ key, words }) => {
          const detail =
            key === 'smoothestLanding'
              ? `${words.detail ?? ''} · ${t('logbookStats.landingsRecorded', { count: props.stats.flightsWithLanding })}`
              : words.detail
          const body = (
            <>
              <span className="w-40 shrink-0 text-sm text-muted-foreground">
                {words.label}
                {rotating.has(key) && (
                  <>
                    <span aria-hidden="true"> •</span>
                    <span className="sr-only">, {t('logbookStats.takesTurns')}</span>
                  </>
                )}
              </span>
              <span className="min-w-0 flex-1 text-sm">
                <b className="font-semibold">{words.value}</b>
                {detail && <span className="text-muted-foreground"> {detail}</span>}
              </span>
            </>
          )
          const flightId = words.flightId
          return (
            <li key={key} className="border-t border-border first:border-t-0" data-testid={`record-${key}`}>
              {flightId !== null ? (
                <button
                  type="button"
                  onClick={() => props.onOpenFlight(flightId)}
                  className="flex min-h-11 w-full items-center gap-2 rounded-md px-1 text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {body}
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ) : (
                <div className="flex min-h-11 items-center gap-2 px-1">{body}</div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/**
 * Flights a month for the last 12 months, as ink bars with their counts; the year under January and the first month.
 *
 * @param props The months, oldest first.
 * @returns The element.
 */
function Months(props: { months: HomeStats['months'] }): React.JSX.Element {
  const { t } = useTranslation()
  const most = Math.max(1, ...props.months.map((m) => m.flights))
  return (
    <section>
      <SectionHeading title={t('logbookStats.lastMonths')} aside={t('logbookStats.flights')} />
      <ol className="m-0 flex h-40 list-none gap-1.5 p-0 pt-5">
        {props.months.map((month, i) => {
          const date = new Date(`${month.month}-01T00:00:00Z`)
          const name = date.toLocaleDateString(appLocale(), { month: 'short', timeZone: 'UTC' })
          const showYear = i === 0 || date.getUTCMonth() === 0
          return (
            <li key={month.month} className="flex h-full min-w-0 flex-1 flex-col items-center">
              {/* The bars share one area, so equal counts are equal bars whatever the label under them. */}
              <span className="flex w-full flex-1 items-end">
                <span
                  className="relative w-full bg-foreground"
                  style={{ height: `${(month.flights / most) * 100}%` }}
                >
                  <span className="absolute bottom-full left-0 w-full text-center font-mono text-[11px] tabular-nums">
                    {month.flights}
                  </span>
                </span>
              </span>
              <span className="mt-1 h-[2lh] text-center text-[11px] leading-tight text-muted-foreground">
                {name}
                {showYear && <span className="block">{date.getUTCFullYear()}</span>}
              </span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/**
 * A top-five list as bars, each as long as its share of the longest.
 *
 * @param props The title, the note on the right, and the rows.
 * @returns The element.
 */
function Bars(props: {
  title: string
  aside: string
  rows: { label: string; value: number }[]
}): React.JSX.Element {
  const most = Math.max(1, ...props.rows.map((row) => row.value))
  return (
    <section>
      <SectionHeading title={props.title} aside={props.aside} />
      <ul className="m-0 list-none p-0">
        {props.rows.map((row) => (
          <li
            key={row.label}
            className="flex min-h-7 items-center gap-3 border-t border-border first:border-t-0"
          >
            <span className="w-28 shrink-0 truncate font-mono text-sm" title={row.label}>
              {row.label}
            </span>
            <span aria-hidden="true" className="h-2 flex-1 bg-foreground/15">
              <span
                className="block h-full bg-foreground"
                style={{ width: `${(row.value / most) * 100}%` }}
              />
            </span>
            <span className="w-8 shrink-0 text-right font-mono text-sm tabular-nums">{row.value}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
