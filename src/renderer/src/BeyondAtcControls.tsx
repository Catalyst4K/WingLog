/** BeyondATC's controls: the action buttons and the radios with their frequency picker. */

import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Headset, Loader2 } from 'lucide-react'
import type {
  BeyondAtcCom2,
  BeyondAtcFacility,
  BeyondAtcFrequencyOption,
  BeyondAtcProgress,
  BeyondAtcStepClimbStatus
} from '@shared/ipc'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { formatAltitude } from './units'
import { SegmentButton, SegmentedGroup } from './settings/ui/SettingsCard'
import { AutoTuneOnlineWarning } from './online/AutoTuneOnlineWarning'
import { BeyondAtcHiddenNote } from './online/BeyondAtcHiddenNote'
import { useBeyondAtcHidden } from './live/use-online-status'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  groupFrequencies,
  normaliseFrequency,
  openingAirport,
  stationDisplayName,
  type AirportFrequencies as AirportFrequencyGroups
} from '@shared/beyondatc-frequencies'

/**
 * BeyondATC's own live "Actions" menu and the COM1/COM2 radios control (Part 2 of
 * winglog-backend's docs/plans/beyondatc-integration.md) — two separate exports, each its
 * own card in `BeyondAtcPanel`'s dispatch-style card grid
 * (winglog-backend's docs/plans/beyondatc-panel-redesign.md). Deliberately clean data/
 * action interfaces, per that plan's explicit instruction: this is what gets forwarded into
 * the LAN server (lan-web-viewer.md) once that's built, so neither depends on
 * `BeyondAtcPanel`'s own transcript/status state.
 *
 * AutoTune/AutoRespond live inside `BeyondAtcRadios`, not a separate block — Callum's own
 * call once the panel was actually split into cards: radios is where you'd look for them,
 * same as the frequencies themselves. Both commands and the frequency list are confirmed
 * working live (docs/beyondatc-notes.md).
 */
export interface BeyondAtcActionsProps {
  actions: string[]
  onSelectAction: (label: string) => void
  /** The action just pressed and not yet transmitted: shown busy so a press that BeyondATC
   *  queues behind other traffic doesn't look like nothing happened. */
  pendingLabel?: string | null
}

/**
 * The actions BeyondATC offers now, as buttons.
 *
 * @param props The actions BeyondATC offers, the select handler and the one in progress.
 * @returns The buttons, or null with no actions.
 */
export function BeyondAtcActions(props: BeyondAtcActionsProps): React.JSX.Element | null {
  if (props.actions.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {props.actions.map((label) => {
        const pending = label === props.pendingLabel
        return (
          <Button
            key={label}
            type="button"
            variant={pending ? 'secondary' : 'outline'}
            className="font-medium"
            aria-busy={pending || undefined}
            onClick={() => props.onSelectAction(label)}
          >
            {pending && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
            {label}
          </Button>
        )
      })}
    </div>
  )
}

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
  onSelect: (frequency: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { station } = props
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-auto w-full justify-start gap-2 py-1.5 text-left text-xs whitespace-normal"
      aria-current={props.tuned || undefined}
      onClick={() => props.onSelect(station.frequency)}
    >
      <span className="min-w-0 flex-1">{stationDisplayName(station.name)}</span>{' '}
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
      <span className="font-mono tabular-nums">{station.frequency}</span>
    </Button>
  )
}

/**
 * One airport's stations, a section per type in the order a flight uses them, or a note when BeyondATC listed nothing for it.
 *
 * @param props The airport's grouped frequencies (or undefined), the tuned frequency and the select handler.
 * @returns The element.
 */
function AirportFrequencies(props: {
  airport: AirportFrequencyGroups | undefined
  tunedFrequency: string | null
  onSelect: (frequency: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  if (!props.airport || props.airport.groups.length === 0)
    return <p className="px-1.5 py-1 text-xs text-muted-foreground">{t('beyondAtcPanel.noFrequencies')}</p>
  return (
    <div className="flex flex-col gap-2">
      {props.airport.groups.map((group) => {
        const typeKey = FREQUENCY_TYPE_KEY[group.type]
        return (
          <section key={group.type} aria-label={typeKey ? t(typeKey) : group.type}>
            <h3 className="px-1.5 pb-0.5 text-xs font-medium text-muted-foreground">
              {typeKey ? t(typeKey) : group.type}
            </h3>
            <ul className="flex flex-col gap-0.5">
              {group.stations.map((station) => (
                <li key={`${station.name}-${station.frequency}`}>
                  <FrequencyStationButton
                    station={station}
                    tuned={
                      props.tunedFrequency !== null &&
                      normaliseFrequency(station.frequency) === normaliseFrequency(props.tunedFrequency)
                    }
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
 * The frequency dialog: Departure and Arrival tabs (Callum's call), opened on the one the flight is at, each airport's
 * stations grouped by type with the en-route entries last. In a centered dialog since the list is long.
 *
 * @param props The frequencies, the flight's airports and progress, the tuned frequency and the select handler.
 * @returns The element.
 */
function FrequencyPicker(props: {
  /** The thin strip: a smaller button. */
  compact?: boolean
  departureAirport: string | null
  arrivalAirport: string | null
  progressPct: number | null
  tunedFrequency: string | null
  options: BeyondAtcFrequencyOption[]
  onSelect: (frequency: string) => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const airports = useMemo(() => groupFrequencies(props.options), [props.options])

  if (props.options.length === 0) return null

  function select(frequency: string): void {
    props.onSelect(frequency)
    setOpen(false)
  }

  /**
   * One tab's content: the airport's stations, then the en-route ones every tab shares.
   *
   * @param icao The tab's airport.
   * @returns The element.
   */
  function tabContent(icao: string | null): React.JSX.Element {
    const airport = airports.find((a) => a.airport === icao)
    const enroute = airports.find((a) => a.airport === '')
    return (
      <div className="flex max-h-96 flex-col gap-3 overflow-y-auto">
        {airport?.airportName && (
          <p className="px-1.5 text-xs font-medium">{`${airport.airport} ${airport.airportName}`}</p>
        )}
        <AirportFrequencies airport={airport} tunedFrequency={props.tunedFrequency} onSelect={select} />
        {enroute && (
          <div className="flex flex-col gap-1">
            <p className="px-1.5 text-xs font-medium">{t('beyondAtcPanel.frequencyPicker.enroute')}</p>
            <AirportFrequencies airport={enroute} tunedFrequency={props.tunedFrequency} onSelect={select} />
          </div>
        )}
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={props.compact ? 'h-7 px-2 text-xs' : 'h-8 px-2.5 text-[13px]'}
        >
          <Headset className="size-3.5 text-muted-foreground" aria-hidden />
          {t('beyondAtcPanel.changeFrequency')}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('beyondAtcPanel.selectFrequency')}</DialogTitle>
        </DialogHeader>
        <Tabs defaultValue={openingAirport(props.progressPct)}>
          <TabsList className="w-full">
            <TabsTrigger value="departure">{t('beyondAtcPanel.departure')}</TabsTrigger>
            <TabsTrigger value="arrival">{t('beyondAtcPanel.arrival')}</TabsTrigger>
          </TabsList>
          <TabsContent value="departure">{tabContent(props.departureAirport)}</TabsContent>
          <TabsContent value="arrival">{tabContent(props.arrivalAirport)}</TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}

/**
 * One frequency control: the tuned station's name, the frequency in a field that holds the tuned value (and can be edited and set),
 * and the dialog of known stations. Only a frequency the user is part-way through typing is held back from a change coming from
 * BeyondATC, until it is set or the field loses focus.
 *
 * @param props The label, the tuned station and frequency, the options and flight, and the setter.
 * @returns The row.
 */
function FrequencyRow(props: {
  /** The thin strip: a smaller name, box and buttons, so a radio takes less width and its line wraps later. */
  compact?: boolean
  label: string
  stationName: string | null
  frequency: string | null
  options: BeyondAtcFrequencyOption[]
  departureAirport: string | null
  arrivalAirport: string | null
  progressPct: number | null
  onSet: (frequency: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? props.frequency ?? ''

  function commit(): void {
    const trimmed = shown.trim()
    setDraft(null)
    if (trimmed === '' || trimmed === (props.frequency ?? '').trim()) return
    props.onSet(trimmed)
  }

  // As on the canvas (r3-beyondatc): the radio's name, its frequency in the mono face with the station beside it, and Change on the
  // right. The frequency is the field, so it can be typed over; Set appears once it has been.
  return (
    <div
      className={cn(
        'grid items-center border-b border-border',
        props.compact
          ? 'grid-cols-[2.5rem_minmax(0,1fr)_auto] gap-2 py-1'
          : 'grid-cols-[4rem_minmax(0,1fr)_auto] gap-3 py-2.5'
      )}
      // Moving between the field and this row's own buttons keeps what was typed; leaving the row abandons it.
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDraft(null)
      }}
    >
      <span className={cn('text-muted-foreground', props.compact ? 'text-xs' : 'text-sm')}>
        {props.label}
      </span>
      <span
        className={cn(
          'flex min-w-0 flex-wrap items-baseline gap-y-0.5',
          props.compact ? 'gap-x-2' : 'gap-x-2.5'
        )}
      >
        <Input
          type="text"
          inputMode="decimal"
          aria-label={t('beyondAtcPanel.frequencyField', { radio: props.label })}
          placeholder={t('beyondAtcPanel.frequencyPlaceholder')}
          value={shown}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
          className={cn(
            'shrink-0 font-mono',
            props.compact ? 'h-8 w-[5.5rem] px-2 text-base' : 'h-10 w-28 text-lg'
          )}
        />
        <span
          className={cn('min-w-0 break-words text-muted-foreground', props.compact ? 'text-xs' : 'text-sm')}
        >
          {props.stationName ?? t('beyondAtcPanel.frequencyUnknown')}
        </span>
      </span>
      <span className="flex items-center gap-2">
        {draft !== null && (
          <Button
            type="button"
            size="sm"
            className={props.compact ? 'h-7 px-2 text-xs' : 'h-8 px-2.5 text-[13px]'}
            onClick={commit}
          >
            {t('beyondAtcPanel.setFrequency')}
          </Button>
        )}
        <FrequencyPicker
          compact={props.compact}
          options={props.options}
          departureAirport={props.departureAirport}
          arrivalAirport={props.arrivalAirport}
          progressPct={props.progressPct}
          tunedFrequency={props.frequency}
          onSelect={props.onSet}
        />
      </span>
    </div>
  )
}

function AutoToggle(props: {
  label: string
  value: boolean | null
  onSet: (value: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <span>{props.label}</span>
      {props.value === null ? (
        <span className="text-sm text-muted-foreground">{t('beyondAtcPanel.settings.unknown')}</span>
      ) : (
        <SegmentedGroup label={props.label}>
          <SegmentButton small pressed={!props.value} onClick={() => props.onSet(false)}>
            {t('beyondAtcPanel.settings.off')}
          </SegmentButton>
          <SegmentButton small pressed={props.value} onClick={() => props.onSet(true)}>
            {t('beyondAtcPanel.settings.on')}
          </SegmentButton>
        </SegmentedGroup>
      )}
    </div>
  )
}

export interface BeyondAtcRadiosProps {
  /** The station name + frequency currently tuned, not just the raw frequency digits — this
   *  is the "what you're tuned to" surface now, moved out of the top info card per Callum's
   * own call (redesign conversation). */
  facility: BeyondAtcFacility | null
  com2: BeyondAtcCom2 | null
  /** Drives the frequency picker's Departure/Arrival tab split — `from`/`to` are the same
   *  ICAO codes the real `Frequencies` entries' own `airport` field uses. */
  progress: BeyondAtcProgress | null
  onSetFrequency: (frequency: string) => void
  onSetFrequencyCom2: (frequency: string) => void
  /** BeyondATC's own real frequency list for the flight's airports (`frequencies`,
   *  requested automatically on connect) — lets a station be picked directly instead of
   *  typed blind. Manual entry stays available regardless, for anything not listed. */
  frequencyOptions: BeyondAtcFrequencyOption[]
  autoTune: boolean | null
  autoRespond: boolean | null
  onSetAutoTune: (value: boolean) => void
  onSetAutoRespond: (value: boolean) => void
  /** WingLog's own auto step climb — not a BeyondATC setting (winglog-backend's
   *  docs/plans/beyondatc-auto-step-climb.md). */
  stepClimb: BeyondAtcStepClimbStatus
  onSetStepClimb: (enabled: boolean) => void
  /** On the phone the three switches sit behind one Automation row that says how they are set (Round 7). */
  compact?: boolean
  /** The PC's thin strip across the page: COM1 and COM2 side by side when there is room, the three switches in one line below them. */
  strip?: boolean
}

/**
 * A level as the step climb line shows it: the flight level, with the metres first when SimBrief planned it in metres
 * ("11,300 m (FL371)"), since the flight level alone hides what the plan and the controller say.
 *
 * @param feet The level, feet.
 * @param metres The level in metres, when it is a metric one.
 * @returns The text.
 */
function flightLevel(feet: number, metres: number | null = null): string {
  const fl = `FL${String(Math.round(feet / 100)).padStart(3, '0')}`
  return metres === null ? fl : `${formatAltitude(feet, 'hybrid', { unit: 'm', value: metres })} (${fl})`
}

/**
 * One line under the toggles: what auto step climb is doing — a request in progress, the
 * last result, an FCU level waiting on the climb, or the next planned step.
 *
 * @param props The step climb status.
 * @returns The line, or null with nothing to say.
 */
function StepClimbStatusLine(props: { status: BeyondAtcStepClimbStatus }): React.JSX.Element | null {
  const { t } = useTranslation()
  const { status } = props
  if (!status.enabled) return null
  const lines: string[] = []
  if (status.pendingAltitudeFt !== null) {
    lines.push(
      t('beyondAtcPanel.stepClimb.pending', {
        level: flightLevel(status.pendingAltitudeFt, status.pendingMetres)
      })
    )
  } else if (status.last) {
    const outcome = t(`beyondAtcPanel.stepClimb.outcome.${status.last.outcome}`)
    lines.push(
      status.last.dropped
        ? t('beyondAtcPanel.stepClimb.dropped', {
            level: flightLevel(status.last.altitudeFt, status.last.metres),
            outcome
          })
        : t('beyondAtcPanel.stepClimb.last', {
            level: flightLevel(status.last.altitudeFt, status.last.metres),
            outcome
          })
    )
  }
  if (status.waitingForClimbFt !== null) {
    lines.push(
      t('beyondAtcPanel.stepClimb.waitingForClimb', { level: flightLevel(status.waitingForClimbFt) })
    )
  }
  if (status.pastTopOfDescent) {
    lines.push(t('beyondAtcPanel.stepClimb.pastTopOfDescent'))
  } else if (status.nextStep) {
    lines.push(
      t('beyondAtcPanel.stepClimb.next', {
        level: flightLevel(status.nextStep.altitudeFt, status.nextStep.metres),
        fix: status.nextStep.ident,
        distance: status.nextStep.distanceNm
      })
    )
  }
  if (lines.length === 0) lines.push(t('beyondAtcPanel.stepClimb.watching'))
  return (
    <div className="flex flex-col text-xs text-muted-foreground">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  )
}

/**
 * COM1 and COM2 with the frequency picker, or the note that the network's controllers give the frequencies while the pilot is online.
 *
 * @param props What is tuned and the frequencies on offer.
 * @returns The element.
 */
function FrequencyRows(props: BeyondAtcRadiosProps): React.JSX.Element {
  // Online, the network's controllers give the frequencies: BeyondATC's suggestions are not offered.
  return useBeyondAtcHidden() ? <BeyondAtcHiddenNote /> : <FrequencyRowPair {...props} />
}

/**
 * @param strip Whether the radios are the thin strip across the page.
 * @returns The classes of the block holding COM1 and COM2: side by side when there is room in the strip, otherwise stacked.
 */
function frequencyRowsClass(strip: boolean | undefined): string {
  return strip ? 'grid grid-cols-1 gap-x-8 @3xl:grid-cols-2 [&>div]:border-b-0' : 'flex flex-col'
}

/**
 * COM1 and COM2 with the frequency picker.
 *
 * @param props What is tuned and the frequencies on offer.
 * @returns The element.
 */
function FrequencyRowPair(props: BeyondAtcRadiosProps): React.JSX.Element {
  const departureAirport = props.progress?.from ?? null
  const arrivalAirport = props.progress?.to ?? null
  const progressPct = props.progress?.pct ?? null
  return (
    <>
      <div className={frequencyRowsClass(props.strip)}>
        <FrequencyRow
          compact={props.strip}
          label="COM1"
          stationName={props.facility?.name ?? null}
          frequency={props.facility?.frequency ?? null}
          options={props.frequencyOptions}
          departureAirport={departureAirport}
          arrivalAirport={arrivalAirport}
          progressPct={progressPct}
          onSet={props.onSetFrequency}
        />
        {/* A switched-off COM2 comes through as {"label":"Radio Off","frequency":""}: the label alone, and an empty field. */}
        <FrequencyRow
          compact={props.strip}
          label="COM2"
          stationName={props.com2?.label ?? null}
          frequency={props.com2?.frequency || null}
          options={props.frequencyOptions}
          departureAirport={departureAirport}
          arrivalAirport={arrivalAirport}
          progressPct={progressPct}
          onSet={props.onSetFrequencyCom2}
        />
      </div>
    </>
  )
}

/**
 * The auto tune, respond and step climb switches.
 *
 * @param props The radios' props.
 * @returns The element.
 */
function AutomationToggles(props: BeyondAtcRadiosProps): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col">
      <AutoToggle
        label={t('beyondAtcPanel.settings.autoTune')}
        value={props.autoTune}
        onSet={props.onSetAutoTune}
      />
      <AutoToggle
        label={t('beyondAtcPanel.settings.autoRespond')}
        value={props.autoRespond}
        onSet={props.onSetAutoRespond}
      />
      <AutoToggle
        label={t('beyondAtcPanel.settings.stepClimb')}
        value={props.stepClimb.enabled}
        onSet={props.onSetStepClimb}
      />
    </div>
  )
}

/**
 * The phone's one Automation row: how the three are set in a line, and a tap opens the switches under it.
 *
 * @param props The radios' props.
 * @returns The element.
 */
function AutomationMenu(props: BeyondAtcRadiosProps): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const word = (on: boolean | null): string =>
    on === null
      ? t('beyondAtcPanel.settings.unknown')
      : t(on ? 'beyondAtcPanel.settings.on' : 'beyondAtcPanel.settings.off').toLowerCase()
  const summary = [
    `${t('beyondAtcPanel.settings.autoTune')} ${word(props.autoTune)}`,
    `${t('beyondAtcPanel.settings.autoRespond')} ${word(props.autoRespond)}`,
    `${t('beyondAtcPanel.settings.stepClimb')} ${word(props.stepClimb.enabled)}`
  ].join(' · ')
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'flex items-center justify-between gap-3 text-left',
          props.strip ? 'min-h-9' : 'min-h-12'
        )}
      >
        {/* Closed, the three switches show only how they are set, as small text; in the strip the name and the text share a line. */}
        <span
          className={cn(
            'flex min-w-0',
            props.strip ? 'flex-wrap items-baseline gap-x-3 gap-y-0.5' : 'flex-col'
          )}
        >
          <span className="font-display text-sm font-bold tracking-[-0.01em]">
            {t('beyondAtcPanel.automation')}
          </span>
          <span className="text-xs text-muted-foreground">{summary}</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div className="rounded-md border border-input px-3">
          <AutomationToggles {...props} strip={false} />
        </div>
      )}
    </div>
  )
}

/**
 * COM1 and COM2, the frequency picker, and the auto tune, respond and step climb toggles (behind one Automation row on the phone), with a
 * warning above them while auto tune is on and the pilot is online.
 *
 * @param props What is tuned, the frequencies on offer, the toggles and their handlers.
 * @returns The element.
 */
export function BeyondAtcRadios(props: BeyondAtcRadiosProps): React.JSX.Element {
  return (
    <div className={props.strip ? 'flex flex-col gap-1' : 'flex flex-col gap-3'}>
      <FrequencyRows {...props} />
      <AutoTuneOnlineWarning />
      {props.compact || props.strip ? <AutomationMenu {...props} /> : <AutomationToggles {...props} />}
      <StepClimbStatusLine status={props.stepClimb} />
    </div>
  )
}
