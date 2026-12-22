/** Home's totals box (docs home-page.md, D1 and D4): flights, block hours and distance large, then airports, aircraft and one fact. */

import { useTranslation } from 'react-i18next'
import { METRES_PER_NM } from '@shared/geo'
import type { HomeStats } from '@shared/ipc'
import { WingLogMark } from '../components/WingLogMark'
import { cn } from '@/lib/utils'
import { useFlightTimes } from '../app/flight-times-context'
import { recordWords, type RecordKey } from './home-facts'

const MINUTES_PER_HOUR = 60

/**
 * The totals as one glass button that opens the Logbook's Stats tab. An empty logbook shows them at zero, with a line saying the records
 * start with the first flight in the fact's place.
 *
 * @param props The stats, the fact picked for this visit (null for none), the open handler and the glass's classes.
 * @returns The element.
 */
export function HomeTotals(props: {
  stats: HomeStats
  fact: RecordKey | null
  onOpenStats: () => void
  className?: string
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const number = new Intl.NumberFormat(i18n.language)
  const times = useFlightTimes()
  const { totals } = props.stats
  const fact = props.fact
    ? recordWords(props.stats.records, props.fact, t, i18n.language, 'home', times)
    : null
  const hours = Math.floor(totals.blockMinutes / MINUTES_PER_HOUR)
  const nm = Math.round(totals.distanceM / METRES_PER_NM)
  const big: [string, string][] = [
    [number.format(totals.flights), t('home.totals.flights', { count: totals.flights })],
    [number.format(hours), t('home.totals.blockHours', { count: hours })],
    [number.format(nm), t('home.totals.nm', { count: nm })]
  ]
  return (
    <button
      type="button"
      title={t('home.totals.openStats')}
      onClick={props.onOpenStats}
      className={cn(
        'glass-panel block max-w-full px-4 pt-2.5 pb-3 text-left text-foreground outline-none hover:bg-[var(--glass-solid)] focus-visible:ring-2 focus-visible:ring-ring',
        props.className
      )}
    >
      <span
        aria-hidden="true"
        className="mb-1.5 flex items-center gap-2 border-b border-border pb-1.5 font-display text-base font-bold"
      >
        <WingLogMark />
        WingLog
      </span>
      <span className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
        {big.map(([value, label]) => (
          <span key={label} className="flex flex-col">
            <span className="font-display text-2xl leading-tight font-bold tracking-[-0.01em] tabular-nums">
              {value}
            </span>
            <span className="text-[13px] text-muted-foreground">{label}</span>
          </span>
        ))}
      </span>
      <span className="mt-1.5 block text-sm text-muted-foreground">
        <span className="text-foreground tabular-nums">{number.format(totals.airports)}</span>{' '}
        {t('home.totals.airports', { count: totals.airports })} ·{' '}
        <span className="text-foreground tabular-nums">{number.format(totals.aircraft)}</span>{' '}
        {t('home.totals.aircraft', { count: totals.aircraft })}
        {totals.flights === 0 ? (
          <> · {t('home.totals.noRecords')}</>
        ) : (
          fact && (
            <>
              {' · '}
              {fact.label} <b className="font-mono font-medium text-foreground">{fact.value}</b>
              {fact.detail && `, ${fact.detail}`}
            </>
          )
        )}
      </span>
    </button>
  )
}
