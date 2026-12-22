/**
 * Home's pane (docs home-page.md, step 2; glass round 4, board 02): the flight now, the last flight and where to fly from the current
 * airport. A column on the right in a wide window; a sheet under the globe, in two columns, in a narrow one. An empty logbook keeps
 * every section, each saying what fills it. "Next on the schedule" joins it with the Schedule (`virtual-airline.md`).
 */

import { useState } from 'react'
import type { ScheduledFlight } from '@shared/ipc'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Aircraft, Flight, LogbookFlight } from '@shared/ipc'
import { flightDate } from '@shared/flight-date'
import { Button } from '@/components/ui/button'
import type { DraftRoute } from '../app/use-app-state'
import { SectionHeading } from '@/components/SectionHeading'
import { cn } from '@/lib/utils'
import { AirlineLogo } from '../AirlineLogo'
import { displayIcao } from '../display-icao'
import { flightLabel } from '../flight-label'
import { formatFlightLength } from '../track-times'
import { msToFpm } from '../units'
import { useFlightTimes } from '../app/flight-times-context'
import { dateLanguage, dayHeading } from '../schedule/schedule-format'
import { shortDate } from './home-facts'
import type { FlightNow, HomeData, LastFlight } from './use-home-data'

/** Where the pane's sections lead. */
export interface PaneActions {
  onOpenSchedule?: () => void
  onOpenTrack: () => void
  onOpenDispatch: () => void
  /** Opens Dispatch with a suggested flight's two airports filled in. */
  onPlanRoute: (route: DraftRoute) => void
  onOpenFlight: (flightId: number) => void
}

/**
 * The pane's sections, laid out as a column or as the narrow window's sheet.
 *
 * @param props Home's data, the layout, and where the sections lead.
 * @returns The element.
 */
export function HomePane(
  props: { data: HomeData; layout: 'column' | 'sheet'; nextScheduled?: ScheduledFlight | null } & PaneActions
): React.JSX.Element {
  const { data } = props
  const empty = data.stats.totals.flights === 0
  // The one filled button on the page: Open Track while a flight is on, else Open Dispatch for a first flight.
  const last = (
    <LastFlightSection
      last={data.lastFlight}
      primaryDispatch={!data.flightNow}
      onOpenDispatch={props.onOpenDispatch}
      onOpenFlight={props.onOpenFlight}
    />
  )
  const from = <FromHereSection data={data} empty={empty} onPlanRoute={props.onPlanRoute} />
  const next = props.nextScheduled && (
    <NextScheduled row={props.nextScheduled} onOpen={props.onOpenSchedule} />
  )
  if (props.layout === 'sheet') {
    return (
      <div className="flex flex-col gap-3.5">
        {data.flightNow && <FlightNowSection now={data.flightNow} sheet onOpenTrack={props.onOpenTrack} />}
        {next}
        <div className="grid grid-cols-2 gap-5">
          {last}
          {from}
        </div>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3.5">
      {data.flightNow && <FlightNowSection now={data.flightNow} onOpenTrack={props.onOpenTrack} />}
      {next}
      {last}
      {from}
    </div>
  )
}

/**
 * What a client that isn't paired yet sees in the pane's place: the one way forward.
 *
 * @param props What opens Connect to a sim PC.
 * @returns The element.
 */
export function PairCard(props: { onConnect: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-start gap-3 py-2.5">
      <h2 className="m-0 font-display text-xl font-bold tracking-[-0.01em]">{t('home.pair.title')}</h2>
      <p className="m-0 text-sm text-muted-foreground">{t('clientEmpty.unpaired')}</p>
      <Button type="button" className="w-full" onClick={props.onConnect}>
        {t('settingsView.addDevice.connectTitle')}
      </Button>
    </div>
  )
}

/**
 * What Home shows when its first read failed: a line saying so, and Try again.
 *
 * @param props What reads it all again.
 * @returns The element.
 */
export function LoadFailedCard(props: { onRetry: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex flex-col items-start gap-3 py-2.5">
      <p className="m-0 text-sm">{t('home.loadFailed')}</p>
      <Button type="button" variant="outline" onClick={props.onRetry}>
        {t('home.retry')}
      </Button>
    </div>
  )
}

/**
 * The aircraft as a quiet line: its type and registration, from the fleet or, for a free flight, from the sim.
 *
 * @param flight The flight.
 * @param aircraft Its fleet aircraft, if it has one.
 * @returns For example "A320 · F-WWTD", or empty when nothing is known.
 */
function aircraftLine(flight: Flight | LogbookFlight, aircraft: Aircraft | null): string {
  const type = aircraft?.icaoType ?? flight.simIcaoType
  const registration = aircraft?.registration ?? flight.simRegistration
  return [type, registration].filter(Boolean).join(' · ')
}

/**
 * A flight's name with its airline's logo, large.
 *
 * @param props The flight, its aircraft, and the text size.
 * @returns The element.
 */
function FlightName(props: {
  flight: Flight | LogbookFlight
  aircraft: Aircraft | null
  size: 'lg' | 'md'
}): React.JSX.Element {
  return (
    <span className="mt-1 flex min-w-0 items-center gap-2.5">
      <AirlineLogo iata={props.aircraft?.operatorIata ?? null} size={26} />
      <span
        className={cn(
          'truncate font-display leading-tight font-bold tracking-[-0.01em]',
          props.size === 'lg' ? 'text-2xl' : 'text-[22px]'
        )}
      >
        {flightLabel(props.flight)}
      </span>
    </span>
  )
}

/**
 * The flight planned or under way, with Open Track.
 *
 * @param props The flight, whether it sits across the narrow sheet (the button beside it), and the handler.
 * @returns The element.
 */
function FlightNowSection(props: {
  now: FlightNow
  sheet?: boolean
  onOpenTrack: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { flight, aircraft } = props.now
  const button = (
    <Button type="button" className="w-full" onClick={props.onOpenTrack}>
      {t('home.flightNow.openTrack')}
    </Button>
  )
  const details = (
    <>
      <FlightName flight={flight} aircraft={aircraft} size="lg" />
      <span className="block font-mono text-[15px] font-semibold">
        {displayIcao(flight.depIcao)} → {displayIcao(flight.arrIcao)}
      </span>
      <span className="block text-sm text-muted-foreground">{aircraftLine(flight, aircraft)}</span>
    </>
  )
  return (
    <section>
      <SectionHeading
        title={t('home.flightNow.title')}
        aside={flight.status === 'planned' ? t('home.flightNow.planned') : t('dispatchView.flying')}
      />
      {props.sheet ? (
        <div className="grid grid-cols-2 items-end gap-5">
          <div className="min-w-0">{details}</div>
          <div className="pb-1">{button}</div>
        </div>
      ) : (
        <>
          {details}
          <div className="mt-2.5">{button}</div>
        </>
      )}
    </section>
  )
}

/**
 * The last flight, opening it in the Logbook; with none yet, the way to a first one.
 *
 * @param props The last flight (null for none), whether Open Dispatch is the page's filled button, and the handlers.
 * @returns The element.
 */
function LastFlightSection(props: {
  last: LastFlight | null
  primaryDispatch: boolean
  onOpenDispatch: () => void
  onOpenFlight: (flightId: number) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const times = useFlightTimes()
  const { last } = props
  if (!last) {
    return (
      <section className="min-w-0">
        <SectionHeading title={t('home.lastFlight.title')} />
        <p className="m-0 pt-1 pb-0.5 text-sm text-muted-foreground">{t('home.lastFlight.empty')}</p>
        <Button
          type="button"
          variant={props.primaryDispatch ? 'default' : 'outline'}
          className="mt-2.5 w-full"
          onClick={props.onOpenDispatch}
        >
          {t('home.lastFlight.openDispatch')}
        </Button>
      </section>
    )
  }
  const { flight, aircraft, landing } = last
  const date = flightDate(flight)
  const block =
    flight.blockMinutes !== null
      ? t('home.lastFlight.block', { time: formatFlightLength(flight.blockMinutes) })
      : null
  return (
    <section className="min-w-0">
      <SectionHeading title={t('home.lastFlight.title')} aside={date ? shortDate(date, times) : undefined} />
      <button
        type="button"
        title={t('home.lastFlight.open')}
        onClick={() => props.onOpenFlight(flight.id)}
        className="block w-full rounded-md text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex items-center justify-between gap-2">
          <FlightName flight={flight} aircraft={aircraft} size="md" />
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </span>
        <span className="block font-mono text-[15px]">
          {displayIcao(flight.depIcao)} → {displayIcao(flight.arrIcao)}
        </span>
        <span className="block text-sm text-muted-foreground">
          {[aircraftLine(flight, aircraft), block].filter(Boolean).join(' · ')}
        </span>
        {landing && (
          <span className="block text-sm text-muted-foreground">
            {t('home.lastFlight.landing')}{' '}
            <span className="font-mono text-foreground">
              {Math.round(msToFpm(landing.verticalSpeedMs))}&nbsp;fpm
              {landing.runwayIdent && ` · ${landing.runwayIdent}`}
            </span>
            {last.score !== null && ` · ${t('home.lastFlight.score', { score: last.score })}`}
          </span>
        )}
      </button>
    </section>
  )
}

/**
 * Where to fly from the current airport: the places flown to from there before, most flown first, each opening Dispatch
 * with the route filled in.
 *
 * @param props Home's data, whether the logbook is empty, and what plans a route.
 * @returns The element.
 */
function FromHereSection(props: {
  data: HomeData
  empty: boolean
  onPlanRoute: (route: DraftRoute) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { from, suggestions } = props.data.suggestions
  const place = from ? props.data.places[from] : undefined
  const title = !from
    ? t('home.fromHere.noAirport')
    : place
      ? t('home.fromHere.titleNamed', { place, icao: from })
      : t('home.fromHere.title', { icao: from })
  return (
    <section className="min-w-0">
      <SectionHeading
        title={from ? <span className="text-lg">{title}</span> : title}
        aside={suggestions.length > 0 ? t('home.fromHere.mostFlownFirst') : undefined}
      />
      {suggestions.length === 0 ? (
        <p className="m-0 pt-1 pb-0.5 text-sm text-muted-foreground">
          {props.empty ? t('home.fromHere.empty') : t('home.fromHere.none')}
        </p>
      ) : (
        <ul className="m-0 list-none p-0">
          {suggestions.map((suggestion) => (
            <li key={suggestion.icao} className="border-t border-border first:border-t-0">
              <button
                type="button"
                title={t('home.fromHere.openDispatch')}
                onClick={() => from && props.onPlanRoute({ depIcao: from, arrIcao: suggestion.icao })}
                className="flex min-h-[42px] w-full items-center gap-2 rounded-md text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <b className="font-mono">{suggestion.icao}</b>
                <span className="min-w-0 truncate">{props.data.places[suggestion.icao] ?? ''}</span>
                <span className="ml-auto shrink-0 text-sm whitespace-nowrap text-muted-foreground">
                  {t('home.records.times', { count: suggestion.flights })}
                  {suggestion.averageBlockMinutes !== null &&
                    ` · ${formatFlightLength(suggestion.averageBlockMinutes)}`}
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function NextScheduled(props: { row: ScheduledFlight; onOpen?: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const row = props.row
  const [now] = useState(() => Date.now())
  // The same day and 24-hour UTC time as the Schedule's own rows.
  const day = dayHeading(row.scheduledOutUtc.slice(0, 10), now, dateLanguage(i18n.language))
  const date = `${day.date} · ${row.scheduledOutUtc.slice(11, 16)}`
  return (
    <section>
      <SectionHeading title={t('schedule.next')} />
      <Button
        variant="ghost"
        className="h-auto w-full justify-between gap-2 whitespace-normal text-left"
        onClick={props.onOpen}
      >
        <span>
          {row.depIcao} → {row.arrIcao}
        </span>
        <span className="font-mono text-xs">{date} UTC</span>
      </Button>
    </section>
  )
}
