/** The pilot's choice of UTC or local time for finished flights, read by every screen that writes one. */

import { createContext, useContext } from 'react'
import type { FlightTimes } from '@shared/ipc'

export const FlightTimesContext = createContext<FlightTimes>('utc')

/** @returns The choice; UTC until it has been read. */
export function useFlightTimes(): FlightTimes {
  return useContext(FlightTimesContext)
}
