/** The Logbook's airline selector and the summaries for its selected page. */
import { useEffect, useState } from 'react'
import type { Airline, LogbookStats, RouteMap } from '@shared/ipc'
import type { FleetPage } from '../airlines/FleetAirlines'
import { winglogApi } from '../data/winglog-api'
import { useDataChanged } from '../app/use-data-changed'
import { runAsync } from '../report-error'

/** @returns Airlines, the selected page, and its matching summaries. */
export function useAirlineLogbook(): {
  airlines: Airline[]
  live: Airline[]
  current: Airline | undefined
  page: FleetPage
  select: (page: FleetPage) => void
  summaries: { stats: LogbookStats; map: RouteMap } | null
  /** Reads them again after a change made here, which nothing announces. */
  refresh: () => void
} {
  const [airlines, setAirlines] = useState<Airline[]>([])
  const [selected, select] = useState<FleetPage>('all')
  const [version, setVersion] = useState(0)
  const [summary, setSummary] = useState<{ id: number | null; stats: LogbookStats; map: RouteMap } | null>(
    null
  )
  const live = airlines.filter((a) => !a.deletedAt)
  const current = live.find((a) => a.id === selected)
  const page = typeof selected === 'number' && !current ? 'all' : selected
  const refresh = (): void => setVersion((v) => v + 1)
  useDataChanged(refresh)
  useEffect(() => {
    let active = true
    // Some browser previews supply only the base Logbook API.
    const api = winglogApi()
    if (api.fleetAirlines)
      runAsync(
        'Logbook airlines',
        api.fleetAirlines(true).then((rows) => {
          if (active) setAirlines(rows)
        })
      )
    return () => {
      active = false
    }
  }, [version])
  useEffect(() => {
    if (page === 'all') return
    let active = true
    const api = winglogApi()
    runAsync(
      'Airline Logbook totals',
      Promise.all([api.logbookGetStats(page), api.logbookGetRouteMap(page)]).then(([stats, map]) => {
        if (active) setSummary({ id: page, stats, map })
      })
    )
    return () => {
      active = false
    }
  }, [page, version])
  return { airlines, live, current, page, select, summaries: summary?.id === page ? summary : null, refresh }
}
