/** A client's link to the sim PC's WingLog, as the screens show it. */

import { useEffect, useState } from 'react'
import type { HostLinkStatus } from '@shared/ipc'
import { winglogApi } from '../data/winglog-api'
import { runAsync } from '../report-error'
import { useCapabilities } from './capabilities-context'

/**
 * Follows the link's status: read once, then pushed by the main process on every change.
 *
 * @param enabled Whether this run is a client; nothing is asked of the main process otherwise.
 * @returns The status, or null until it has been read (and always null when not enabled).
 */
export function useHostLinkStatus(enabled: boolean): HostLinkStatus | null {
  const [status, setStatus] = useState<HostLinkStatus | null>(null)
  useEffect(() => {
    if (!enabled) return
    let current = true
    runAsync(
      'useHostLinkStatus hostLinkGetStatus',
      winglogApi()
        .hostLinkGetStatus()
        .then((next) => {
          if (current) setStatus(next)
        })
    )
    const unsubscribe = winglogApi().onHostLinkStatus(setStatus)
    return () => {
      current = false
      unsubscribe()
    }
  }, [enabled])
  return status
}

/** Whether this run is the sim PC, or a client and then whether it has one: 'unknown' until the link has been read. */
export type ClientPairing = 'host' | 'unknown' | 'unpaired' | 'paired'

/**
 * Paired means the link holds the sim PC's token: it stays so while that PC is away or shows another certificate, and not while a first
 * pairing is being tried or after its code was wrong.
 *
 * @returns How this run stands with a sim PC.
 */
export function useClientPairing(): ClientPairing {
  const isClient = useCapabilities().runMode === 'client'
  const status = useHostLinkStatus(isClient)
  if (!isClient) return 'host'
  if (!status) return 'unknown'
  return status.paired ? 'paired' : 'unpaired'
}
