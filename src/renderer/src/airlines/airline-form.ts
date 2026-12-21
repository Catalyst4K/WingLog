/** What the airline sheet holds while it is open, and the colours it offers. */
import type { Airline } from '@shared/ipc'

/** The airline as the sheet holds it: every text field a string, empty for none. */
export type AirlineForm = Pick<Airline, 'logo'> &
  Record<'name' | 'icao' | 'iata' | 'callsign' | 'hubIcao' | 'colour', string>

/** Board 04's eight colours, each dark enough for white letters. */
export const SWATCHES = [
  { name: 'teal', value: '#0d6d8b' },
  { name: 'navy', value: '#1a3a6d' },
  { name: 'brick', value: '#792d1e' },
  { name: 'green', value: '#2e6a39' },
  { name: 'purple', value: '#5e249e' },
  { name: 'orange', value: '#b45309' },
  { name: 'charcoal', value: '#373736' },
  { name: 'crimson', value: '#9e1138' }
] as const

/**
 * @param airline The airline to edit, or none for a new one.
 * @returns The sheet's starting values.
 */
export function airlineForm(airline?: Airline): AirlineForm {
  return {
    name: airline?.name ?? '',
    icao: airline?.icao ?? '',
    iata: airline?.iata ?? '',
    callsign: airline?.callsign ?? '',
    hubIcao: airline?.hubIcao ?? '',
    colour: airline?.colour ?? SWATCHES[0].value,
    logo: airline?.logo ?? null
  }
}
