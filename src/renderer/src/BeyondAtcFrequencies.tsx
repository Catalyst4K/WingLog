/** BeyondATC's station rows and desktop radio choice. */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Headset } from 'lucide-react'
import type { BeyondAtcFrequencyOption } from '@shared/ipc'
import {
  routeFrequencies,
  validFrequency,
  normaliseFrequency,
  stationDisplayName,
  type AirportFrequencies as AirportFrequencyGroups
} from '@shared/beyondatc-frequencies'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { BeyondAtcRadiosProps } from './BeyondAtcControls'

/** BeyondATC's own `type` field, mapped to a clear translated heading: the station `name` alone isn't reliably clear about what a
 *  frequency is *for* (real captures: WSSS's delivery frequency is named just "SINGAPORE", its ATIS "WSSS"). BeyondATC's `Clearance`
 *  is shown as "Delivery", the term pilots use. An unrecognised type falls back to BeyondATC's own raw text. */
const FREQUENCY_TYPE_KEY: Record<string, string> = {
  Approach: 'beyondAtcPanel.frequencyType.approach',
  Departure: 'beyondAtcPanel.frequencyType.departure',
  Tower: 'beyondAtcPanel.frequencyType.tower',
  Ground: 'beyondAtcPanel.frequencyType.ground',
  Clearance: 'beyondAtcPanel.frequencyType.delivery',
  ATIS: 'beyondAtcPanel.frequencyType.atis',
  Center: 'beyondAtcPanel.frequencyType.center'
}

interface RadioChoice {
  selected: string | null
  tune: (radio: 'COM1' | 'COM2', frequency: string) => void
}

/**
 * @param props The selected station and the two live radio commands.
 * @returns Inline radio targets, with no command sent until one is pressed.
 */
function RadioButtons(props: { frequency: string; choice: RadioChoice }): React.JSX.Element {
  const frequency = validFrequency(props.frequency)
  return (
    <span className="inline-flex shrink-0 gap-1" role="group" aria-label={props.frequency}>
      {(['COM1', 'COM2'] as const).map((radio) => (
        <Button
          key={radio}
          type="button"
          size="sm"
          className="h-8 px-2 text-xs"
          variant={radio === 'COM1' ? 'default' : 'outline'}
          disabled={!frequency}
          onClick={() => {
            if (frequency) props.choice.tune(radio, frequency)
          }}
        >
          {radio}
        </Button>
      ))}
    </span>
  )
}

/**
 * One selectable station: its name, the runways it serves when known (BeyondATC's list carries none; they are learned from the station
 * once tuned), its frequency, and a mark on the one already tuned.
 *
 * @param props The station, whether it is the tuned one, and the select handler.
 * @returns The element.
 */
function FrequencyStationButton(props: {
  station: BeyondAtcFrequencyOption
  tuned: boolean
  onSelect: (frequency: string, key: string) => void
  choice?: RadioChoice
}): React.JSX.Element {
  const { t } = useTranslation()
  const { station } = props
  const key = useId()
  const selected = props.choice?.selected === key
  return (
    <div className="flex flex-wrap items-center justify-between gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-auto min-w-0 flex-1 basis-[7ch] flex-wrap justify-start gap-2 px-1.5 py-1.5 text-left text-sm whitespace-normal"
        aria-current={props.tuned || undefined}
        aria-expanded={props.choice && selected}
        onClick={() => props.onSelect(station.frequency, key)}
      >
        <span className="min-w-[7ch] flex-1 [overflow-wrap:anywhere]">
          {stationDisplayName(station.name)}
        </span>{' '}
        {station.runways && (
          <>
            <Badge variant="outline" className="font-normal">
              {t('beyondAtcPanel.frequencyPicker.runways', { runways: station.runways })}
            </Badge>{' '}
          </>
        )}
        {props.tuned && (
          <>
            <Badge>{t('beyondAtcPanel.frequencyPicker.tuned')}</Badge>{' '}
          </>
        )}
        {!selected && <span className="font-mono tabular-nums">{station.frequency}</span>}
      </Button>
      {selected && props.choice && <RadioButtons choice={props.choice} frequency={station.frequency} />}
    </div>
  )
}

/**
 * One airport's stations, a section per type in the order a flight uses them, or a note when BeyondATC listed nothing for it.
 *
 * @param props The airport's grouped frequencies (or undefined), the tuned frequency and the select handler.
 * @returns The element.
 */
export function AirportFrequencies(props: {
  airport: AirportFrequencyGroups | undefined
  secondFrequency?: string
  tunedFrequency: string | null
  onSelect: (frequency: string, key: string) => void
  choice?: RadioChoice
}): React.JSX.Element {
  const { t } = useTranslation()
  if (!props.airport || props.airport.groups.length === 0)
    return <p className="px-1.5 py-1 text-xs text-muted-foreground">{t('beyondAtcPanel.noFrequencies')}</p>
  return (
    <div className="@container/stations flex flex-col gap-1">
      {props.airport.groups.map((group) => {
        const typeKey = FREQUENCY_TYPE_KEY[group.type]
        return (
          <section
            className="@min-[17rem]/stations:grid @min-[17rem]/stations:grid-cols-[4.5rem_minmax(0,1fr)]"
            key={group.type}
            aria-label={typeKey ? t(typeKey) : group.type}
          >
            <h3 className="px-1.5 py-1 text-xs break-words font-medium text-muted-foreground">
              {typeKey ? t(typeKey) : group.type}
            </h3>
            <ul className="flex flex-col gap-0.5">
              {group.stations.map((station, index) => (
                <li key={`${station.name}-${station.frequency}-${index}`}>
                  <FrequencyStationButton
                    station={station}
                    tuned={[props.tunedFrequency, props.secondFrequency].some(
                      (f) => !!f && normaliseFrequency(station.frequency) === normaliseFrequency(f)
                    )}
                    choice={props.choice}
                    onSelect={props.onSelect}
                  />
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/**
 * @param instruction Explicit contact field from the clearance.
 * @returns A tuneable station only when the instruction gives a valid frequency.
 */
function handoff(instruction = ''): { name: string; frequency: string } | null {
  const frequency = validFrequency(instruction.match(/\b1[123]\d(?:\.\d{1,3})?\b/)?.[0])
  return frequency ? { frequency, name: instruction.replace(frequency, '').trim() } : null
}

/** The desktop list shares the phone's station rows. Choosing a radio is the only action that tunes it.
 * @param props Current radios, route, frequencies and the explicit handoff if any.
 * @returns The frequency column.
 */
export function FrequencyList(props: BeyondAtcRadiosProps & { contact?: string }): React.JSX.Element | null {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const groups = useMemo(
    () =>
      routeFrequencies(
        props.frequencyOptions.filter((option) => validFrequency(option.frequency) !== null),
        props.progress
      ),
    [props.frequencyOptions, props.progress]
  )
  const contact = handoff(props.contact)
  const contactKey = `contact-${contact?.frequency}`
  const toggle = (key: string): void => setSelected((current) => (current === key ? null : key))
  const choice: RadioChoice = {
    selected,
    tune: (radio, frequency) => {
      const send = radio === 'COM1' ? props.onSetFrequency : props.onSetFrequencyCom2
      send(frequency)
      setSelected(null)
      setDraft('')
    }
  }
  return (
    <section
      className="flex min-w-0 flex-col gap-3"
      onKeyDown={(event) => {
        if (event.key === 'Escape') setSelected(null)
      }}
    >
      <div className="glass-panel p-4 ring-2 ring-inset ring-foreground/75">
        <h2 className="mb-3 flex items-center gap-2 font-display text-[17px] font-bold">
          <Headset className="size-4" />
          {t('beyondAtcPanel.changeFrequency')}
        </h2>
        <div className="flex items-baseline justify-between gap-2">
          <strong>{props.facility?.name ?? t('beyondAtcPanel.frequencyUnknown')}</strong>
          <span className="text-sm text-muted-foreground">COM1</span>
        </div>
        <div className="font-mono text-3xl font-bold">{props.facility?.frequency || '—'}</div>
      </div>
      {contact && (
        <div className="glass-panel p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <strong>{contact.name}</strong>
            <span className="text-sm text-muted-foreground">
              {t('beyondAtcPanel.instruction.field.contact')}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xl">{normaliseFrequency(contact.frequency)}</span>
            {selected === contactKey ? (
              <RadioButtons frequency={contact.frequency} choice={choice} />
            ) : (
              <Button size="sm" variant="outline" onClick={() => toggle(contactKey)}>
                {t('beyondAtcPanel.tuneStation')}
              </Button>
            )}
          </div>
        </div>
      )}
      {groups.length === 0 && <p className="glass-panel p-4 text-sm">{t('beyondAtcPanel.noFrequencies')}</p>}
      {groups.map((group) => (
        <div className="glass-panel p-3" key={group.airport}>
          <h3 className="mb-2 flex flex-wrap items-baseline justify-between gap-1 border-b px-1 pb-2 font-bold">
            {group.airport || t('beyondAtcPanel.frequencyPicker.enroute')}
            <span className="text-sm font-normal text-muted-foreground">{group.airportName}</span>
          </h3>
          <AirportFrequencies
            airport={group}
            tunedFrequency={props.facility?.frequency ?? null}
            secondFrequency={props.com2?.frequency}
            choice={choice}
            onSelect={(_, key) => toggle(key)}
          />
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        className="self-end"
        aria-expanded={selected === 'manual'}
        onClick={() => toggle('manual')}
      >
        {t('beyondAtcPanel.otherFrequency')}
      </Button>
      {selected === 'manual' && (
        <div className="glass-panel flex flex-wrap items-center gap-2 p-3">
          <Input
            className="min-w-24 flex-1"
            inputMode="decimal"
            aria-label={t('beyondAtcPanel.otherFrequency')}
            value={draft}
            placeholder={t('beyondAtcPanel.frequencyPlaceholder')}
            onChange={(event) => setDraft(event.target.value)}
          />
          <RadioButtons frequency={draft} choice={choice} />
        </div>
      )}
    </section>
  )
}
