/** An airport's name from its code: under a Dispatch field as it is typed, and in a Logbook flight's headline. */

import { useEffect, useState } from 'react'
import { winglogApi } from './data/winglog-api'
import { runAsync } from './report-error'

/**
 * The name of an airport.
 *
 * @param icao Its code.
 * @returns The name, or null when the code is not a known airport or the lookup failed (a name is a courtesy).
 */
export function airportName(icao: string): Promise<string | null> {
  const code = icao.trim().toUpperCase()
  if (code.length !== 4) return Promise.resolve(null)
  return Promise.resolve()
    .then(() => winglogApi().airportSearch(code))
    .then((options) => options.find((o) => o.icao === code)?.name ?? null)
    .catch(() => null)
}

/**
 * Looks the airport up once the code is four letters long.
 *
 * @param icao What is typed in the field.
 * @returns The airport's name, or null while it is not a known airport.
 */
export function useAirportName(icao: string): string | null {
  const [found, setFound] = useState<{ icao: string; name: string } | null>(null)
  const code = icao.trim().toUpperCase()
  useEffect(() => {
    if (code.length !== 4) return
    let cancelled = false
    // Deferred a tick so the update runs in a timer callback, and so typing the fourth letter and the lookup do not race.
    const timer = setTimeout(() => {
      runAsync(
        'useAirportName',
        airportName(code).then((name) => {
          if (!cancelled) setFound(name === null ? null : { icao: code, name })
        })
      )
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [code])
  return found && found.icao === code ? found.name : null
}
