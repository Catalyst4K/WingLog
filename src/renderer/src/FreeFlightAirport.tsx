/** A tracked free flight's departure or destination, editable while it flies. */

import { winglogApi } from './data/winglog-api'
import { useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { AirportSearch } from './AirportSearch'
import { asyncHandler } from './report-error'

const VALID_ICAO = /^[A-Z0-9]{2,5}$/

/**
 * The departure or destination of a free flight that's already being tracked — the start
 * dialog leaves either optional, and this is how one is added or changed afterwards
 * (v1.1.1 destination, v1.1.2 departure). Both feed the Weather (METAR) dialog. The
 * destination is a plan until the aircraft lands, since the touchdown resolves the actual
 * arrival; changed on the ground afterwards, it is a correction and is kept.
 *
 * @param props Which end, the flight, and the save handler.
 * @returns The element.
 */
export function FreeFlightAirport(props: {
  kind: 'departure' | 'destination'
  /** The flight's current airport — `ZZZZ` when none has been set. */
  icao: string
  onChanged: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const noun =
    props.kind === 'departure' ? t('freeFlightAirport.departure') : t('freeFlightAirport.destination')
  const isSet = props.icao !== 'ZZZZ'
  const [value, setValue] = useState(isSet ? props.icao : '')
  const [saving, setSaving] = useState(false)
  const candidate = value.trim().toUpperCase()
  const canSet = VALID_ICAO.test(candidate) && candidate !== props.icao

  async function save(icao: string | null): Promise<void> {
    setSaving(true)
    try {
      if (props.kind === 'departure') await winglogApi().trackingSetDeparture(icao)
      else await winglogApi().trackingSetDestination(icao)
      if (icao === null) setValue('')
      props.onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="grid grid-cols-[auto_auto] items-start gap-x-2 gap-y-1">
      <span className="col-span-full text-sm text-muted-foreground">{noun}</span>
      {/* The box is as wide as a code (board 09); the list of airports found is wider. */}
      <div className="w-[130px] [&_ul]:w-72">
        <AirportSearch
          value={value}
          onChange={setValue}
          placeholder={t('freeFlightAirport.notSet')}
          inputClassName="font-mono"
        />
      </div>
      {canSet && (
        <Button
          type="button"
          size="sm"
          className="mt-0.5"
          variant="outline"
          aria-label={
            props.kind === 'departure'
              ? t('freeFlightAirport.setDeparture')
              : t('freeFlightAirport.setDestination')
          }
          disabled={saving}
          onClick={asyncHandler('FreeFlightAirport set airport', () => save(candidate))}
        >
          {t('freeFlightAirport.set')}
        </Button>
      )}
      {isSet && !canSet && (
        <Button
          type="button"
          size="sm"
          className="mt-0.5"
          variant="outline"
          aria-label={
            props.kind === 'departure'
              ? t('freeFlightAirport.clearDeparture')
              : t('freeFlightAirport.clearDestination')
          }
          disabled={saving}
          onClick={asyncHandler('FreeFlightAirport clear airport', () => save(null))}
        >
          {t('freeFlightAirport.clear')}
        </Button>
      )}
    </div>
  )
}
