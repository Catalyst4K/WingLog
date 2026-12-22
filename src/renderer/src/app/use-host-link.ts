/** A client's link to the sim PC's WingLog, as the screens show it. */

import { useEffect, useRef, useState } from 'react'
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

/** Why a client can't say what a sim PC setting is: no sim PC is paired, or it can't be asked. Null when it can, and on the sim PC. */
export type SimPcAway = 'unpaired' | 'unreachable' | null

/**
 * A setting that lives on the sim PC, for the page it switches: read when the page opens, and again each time the link comes back. A
 * client asks only while connected, since the main process answers "off" for a sim PC it can't ask: what is held here is always
 * something the sim PC said.
 *
 * @param where Where it is read, for a report.
 * @param read The read.
 * @returns The setting (null until read), and why the sim PC can't be asked now.
 */
export function useSimPcSetting<T>(
  where: string,
  read: () => Promise<T>
): { setting: T | null; away: SimPcAway } {
  const isClient = useCapabilities().runMode === 'client'
  const link = useHostLinkStatus(isClient)
  const [setting, setSetting] = useState<T | null>(null)
  const latest = useRef(read)
  useEffect(() => {
    latest.current = read
  })
  const ask = !isClient || link?.state === 'connected'
  useEffect(() => {
    if (!ask) return undefined
    let current = true
    runAsync(
      where,
      latest.current().then((next) => {
        if (current) setSetting(next)
      })
    )
    return () => {
      current = false
    }
  }, [where, ask])

  let away: SimPcAway = null
  // Until the link has been read, a client says nothing either way.
  if (isClient && link && link.state !== 'connected') away = link.paired ? 'unreachable' : 'unpaired'
  return { setting, away }
}

/**
 * @param isClient Whether this computer uses another's simulator.
 * @param link The connection to it, once read.
 * @returns Whether a paired sim PC can't be reached now.
 */
export function simPcUnreachable(isClient: boolean, link: HostLinkStatus | null): boolean {
  return isClient && link?.paired === true && link.state !== 'connected'
}
