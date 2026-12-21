/** The next unflown Schedule row in Home's pane. */
import { useEffect, useState } from 'react'
import type { ScheduledFlight } from '@shared/ipc'
import { winglogApi } from '../data/winglog-api'
import { useDataChanged } from '../app/use-data-changed'
import { runAsync } from '../report-error'

/**
 * @param enabled Whether Home can reach the Schedule.
 * @returns The next future flight waiting for Dispatch.
 */
export function useNextScheduledFlight(enabled: boolean): ScheduledFlight | null {
  const [next, setNext] = useState<ScheduledFlight | null>(null)
  const [version, setVersion] = useState(0)
  useDataChanged(() => setVersion((v) => v + 1))
  useEffect(() => {
    if (!enabled) return
    let active = true
    const api = winglogApi()
    if (api.scheduleList)
      runAsync(
        'Home schedule',
        api.scheduleList().then((rows) => {
          if (active)
            setNext(
              rows.find((row) => row.state === 'fly-now' && Date.parse(row.scheduledOutUtc) >= Date.now()) ??
                null
            )
        })
      )
    return () => {
      active = false
    }
  }, [enabled, version])
  return enabled ? next : null
}
