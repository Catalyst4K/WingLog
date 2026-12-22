/** Formatting shared by the Fleet list and an aircraft's detail page. */

import { useTranslation } from 'react-i18next'
import type { AircraftLastParked } from '@shared/ipc'
import { appLocale } from '../app-locale'
import { displayIcao } from '../display-icao'

/**
 * A date and time, this computer's own, in the app's language.
 *
 * @param iso An ISO timestamp, or null.
 * @returns The formatted text, or a dash when there is none.
 */
export function formatDate(iso: string | null): string {
  return iso
    ? new Date(iso).toLocaleString(appLocale(), { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })
    : '—'
}

/**
 * "VHHH · stand N32" — the stand only when it's at the airport the aircraft is at now
 * (stand-positions.md).
 *
 * @returns A function giving an aircraft's location text from its airport and where it last parked.
 */
export function useLocationLabel(): (icao: string | null, parked: AircraftLastParked | undefined) => string {
  const { t } = useTranslation()
  return (icao, parked) => {
    if (!icao) return '—'
    const airport = displayIcao(icao)
    return parked && parked.icao === icao
      ? `${airport} · ${t('fleetView.atStand', { stand: parked.stand })}`
      : airport
  }
}

/**
 * Where an aircraft is, as the Fleet list's two columns: the airport, and the stand when it last parked at that airport
 * (stand-positions.md). v2 shows them apart so each can be sorted and read on its own.
 *
 * @param icao The airport the aircraft is at, or null.
 * @param parked Where it last parked, if recorded.
 * @returns The airport as shown (null when unknown) and the stand (null when not recorded or at another airport).
 */
export function airportAndStand(
  icao: string | null,
  parked: AircraftLastParked | undefined
): { airport: string | null; stand: string | null } {
  if (!icao) return { airport: null, stand: null }
  return { airport: displayIcao(icao), stand: parked && parked.icao === icao ? parked.stand : null }
}
