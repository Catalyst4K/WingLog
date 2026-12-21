/** The fields of the airline sheet, the same for a new airline and an edited one (glass round 5; board 04). */
import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { asyncHandler } from '../report-error'
import { SWATCHES, type AirlineForm } from './airline-form'
import { AirlineMark } from './AirlineMark'

const CODES = {
  icao: { maxLength: 3, pattern: '[A-Z]{3}' },
  iata: { maxLength: 2, pattern: '[A-Z0-9]{2}' },
  hubIcao: { maxLength: 4, pattern: '[A-Z0-9]{4}' }
} as const

/**
 * @param props The values, what changes them, the codes a real airline also uses, and what picks a picture.
 * @returns The fields.
 */
export function AirlineFields(props: {
  form: AirlineForm
  onChange: (form: AirlineForm) => void
  used: string[]
  busy: boolean
  onChooseLogo: () => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation()
  const { form, onChange } = props
  const code = (key: keyof typeof CODES): React.JSX.Element => (
    <label className="grid gap-1 text-sm">
      {t(`ownFleet.${key}`)}
      <Input
        className="font-mono"
        value={form[key]}
        {...CODES[key]}
        onChange={(e) => onChange({ ...form, [key]: e.target.value.toUpperCase() })}
      />
    </label>
  )
  return (
    <>
      <label className="grid gap-1 text-sm">
        {t('ownFleet.name')}
        <Input
          required
          maxLength={80}
          value={form.name}
          onChange={(e) => onChange({ ...form, name: e.target.value })}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        {code('icao')}
        {code('iata')}
      </div>
      {props.used.map((used) => (
        <p key={used} className="text-sm text-muted-foreground">
          {t('ownFleet.used', { code: used })}
        </p>
      ))}
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1 text-sm">
          {t('ownFleet.callsign')}
          <Input
            maxLength={40}
            value={form.callsign}
            onChange={(e) => onChange({ ...form, callsign: e.target.value })}
          />
        </label>
        {code('hubIcao')}
      </div>
      <ColourPicker value={form.colour} onChange={(colour) => onChange({ ...form, colour })} />
      <div className="flex flex-wrap items-center gap-2">
        <AirlineMark airline={form} />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={props.busy}
          onClick={asyncHandler('Choose logo', props.onChooseLogo)}
        >
          {t(form.logo ? 'ownFleet.replace' : 'ownFleet.choose')}
        </Button>
        {form.logo && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ ...form, logo: null })}>
            {t('ownFleet.code')}
          </Button>
        )}
      </div>
    </>
  )
}

/**
 * The eight named colours as one radio group, then the system's picker for any other.
 *
 * @param props The colour, and what changes it.
 * @returns The element.
 */
function ColourPicker(props: { value: string; onChange: (colour: string) => void }): React.JSX.Element {
  const { t } = useTranslation()
  const value = props.value.toLowerCase()
  const custom = !SWATCHES.some((swatch) => swatch.value === value)
  const swatch =
    'relative inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-white any-pointer-coarse:size-11 has-checked:ring-2 has-checked:ring-foreground has-checked:ring-offset-2 has-checked:ring-offset-background has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-ring'
  return (
    <fieldset className="grid gap-2 text-sm">
      <legend className="mb-1">{t('ownFleet.colour')}</legend>
      <div className="flex flex-wrap items-center gap-2.5">
        {SWATCHES.map(({ name, value: colour }) => (
          <label
            key={name}
            title={t(`ownFleet.colours.${name}`)}
            className={swatch}
            style={{ backgroundColor: colour }}
          >
            <input
              type="radio"
              name="airline-colour"
              className="sr-only"
              aria-label={t(`ownFleet.colours.${name}`)}
              checked={colour === value}
              onChange={() => props.onChange(colour)}
            />
            {colour === value && <Check aria-hidden="true" className="size-4" />}
          </label>
        ))}
        <label className="inline-flex cursor-pointer items-center gap-2 text-muted-foreground">
          <input
            type="color"
            data-selected={custom}
            className="size-8 cursor-pointer rounded-md border border-input bg-transparent p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring any-pointer-coarse:size-11 data-[selected=true]:ring-2 data-[selected=true]:ring-foreground data-[selected=true]:ring-offset-2 data-[selected=true]:ring-offset-background"
            value={props.value}
            onChange={(e) => props.onChange(e.target.value)}
          />
          {t('ownFleet.colours.custom')}
          {custom && <Check aria-hidden="true" className="size-4 text-foreground" />}
        </label>
      </div>
    </fieldset>
  )
}
