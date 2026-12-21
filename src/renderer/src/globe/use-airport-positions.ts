/**
 * Where a list's airports are, for its globe (docs glass-lists.md): asked of the main process (`airport:positions`, the vendored airport
 * list) whenever the set of airports changes.
 */

import { useEffect, useState } from 'react'
import type { RouteMapAirport } from '@shared/ipc'
import { winglogApi } from '../data/winglog-api'
import { runAsync } from '../report-error'

/**
 * @param icaos The airports, in a stable order (the same set gives the same list, so it is asked once).
 * @param context What is asking, for the error log.
 * @returns Each known airport's position; empty until the answer comes, and for an airport not in the list.
 */
export function useAirportPositions(icaos: readonly string[], context: string): RouteMapAirport[] {
  const [positions, setPositions] = useState<RouteMapAirport[]>([])
  const key = icaos.join(',')
  useEffect(() => {
    if (key === '') return undefined
    let cancelled = false
    runAsync(
      `${context} airportPositions`,
      winglogApi()
        .airportPositions(key.split(','))
        .then((found) => {
          if (!cancelled) setPositions(found)
        })
    )
    return () => {
      cancelled = true
    }
  }, [key, context])
  // With no airports there is nothing to show, whatever an earlier answer said.
  return key === '' ? [] : positions
}
