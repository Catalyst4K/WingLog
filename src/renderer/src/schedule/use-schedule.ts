/** The Schedule's data, kept current, and the time it is measured against. */
import { useEffect, useState } from 'react'
import { isRetired } from '@shared/aircraft'
import type { Airline, Aircraft, FleetStats, ScheduledFlight } from '@shared/ipc'
import { useDataChanged } from '../app/use-data-changed'
import { winglogApi } from '../data/winglog-api'
import { runAsync } from '../report-error'

const CLOCK_MS = 30_000

/** What the page reads. */
export interface ScheduleData {
  rows: ScheduledFlight[]
  /** The aircraft still in the fleet. */
  aircraft: Aircraft[]
  airlines: Airline[]
  stats: FleetStats[]
}

/**
 * @returns The schedule and fleet, whether the last read failed, and a function that reads them again.
 */
export function useSchedule(): { data: ScheduleData; loadError: boolean; reload: () => Promise<void> } {
  const [data, setData] = useState<ScheduleData>({ rows: [], aircraft: [], airlines: [], stats: [] })
  const [loadError, setLoadError] = useState(false)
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
  return { data, loadError, reload }
}

/**
 * @returns The time now, in epoch milliseconds, moving on every half minute.
 */
export function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}
