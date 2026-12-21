/** Add or edit a scheduled flight in UTC (board 07's right-hand sheet). */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Airline, Aircraft, ScheduledFlight } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AirlineMark } from '../airlines/AirlineMark'
import { FleetEditorSheet } from '../components/FleetEditorSheet'
import { winglogApi } from '../data/winglog-api'
import { asyncHandler } from '../report-error'
import { Note } from './ScheduleRows'
import { parseTime } from './schedule-format'

/** @param props Flight defaults, aircraft, and completion handlers.
 * @returns The editor.
 */
export function ScheduleEditor(props: {
  aircraft: Aircraft[]
  airlines: Airline[]
  row: ScheduledFlight | null
  expected: (id: number, out: string) => string | null
  onClose: () => void
  onSaved: (id: number) => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation()
  const row = props.row
  const fields = useEditorFields(row, props.aircraft[0])
  const { aircraftId, date, setDate, time, setTime, arr, setArr, number, setNumber } = fields
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const plane = props.aircraft.find((a) => a.id === aircraftId)
  const airline = props.airlines.find((a) => a.id === plane?.airlineId)
  const at = props.expected(aircraftId ?? 0, `${fields.lastDate}T${fields.lastTime}`)
  // Follows the aircraft and the time until the pilot types an origin, clearing it included. A saved flight keeps its own.
  const dep = fields.typedDep ?? at ?? ''

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    const clock = parseTime(time)
    if (!aircraftId || !date || !clock) return
    setBusy(true)
    setError('')
    try {
      await winglogApi().scheduleSave(
        {
          aircraftId,
          depIcao: dep,
          arrIcao: arr,
          flightNumber: number,
          scheduledOutUtc: new Date(`${date}T${clock}:00Z`).toISOString()
        },
        row?.id
      )
      await props.onSaved(aircraftId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose()
      }}
    >
      <FleetEditorSheet>
        <DialogHeader className="flex-row items-center gap-3 pr-10">
          <AirlineMark airline={airline} className="size-[30px]" />
          <DialogTitle className="font-display text-xl font-bold">
            {t(row ? 'schedule.edit' : 'schedule.add')}
          </DialogTitle>
          <DialogDescription className="sr-only">{t('schedule.utc')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={asyncHandler('Save scheduled flight', save)} className="flex flex-1 flex-col gap-3.5">
          <AircraftField aircraft={props.aircraft} value={aircraftId} onChange={fields.setAircraft} />
          <div className="grid grid-cols-[1fr_1fr_1.3fr] items-end gap-3">
            <IcaoField label={t('schedule.from')} value={dep} onChange={fields.setDep} />
            <IcaoField label={t('schedule.to')} value={arr} onChange={setArr} />
            <Field label={t('schedule.number')}>
              {(id) => (
                <Input
                  id={id}
                  className="font-mono"
                  maxLength={5}
                  value={number}
                  onChange={(e) => setNumber(e.target.value.toUpperCase())}
                />
              )}
            </Field>
          </div>
          {plane && at && dep.length === 4 && at !== dep && (
            <Note light="amber">
              {t('schedule.expected', { registration: plane.registration, icao: at, dep })}
            </Note>
          )}
          <div className="grid grid-cols-[1.4fr_1fr] items-end gap-3">
            <Field label={t('logbookView.fields.date')}>
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  className="dark:[color-scheme:dark]"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              )}
            </Field>
            <Field label={t('schedule.out')}>
              {(id) => (
                <Input
                  id={id}
                  className="font-mono"
                  required
                  maxLength={5}
                  placeholder="14:20"
                  pattern="([01]?[0-9]|2[0-3]):?[0-5][0-9]"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  onBlur={() => setTime(parseTime(time) ?? time)}
                />
              )}
            </Field>
          </div>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="mt-auto border-t border-border pt-3">
            <Button type="button" variant="outline" disabled={busy} onClick={props.onClose}>
              {t('ownFleet.cancel')}
            </Button>
            <Button disabled={busy || !aircraftId}>{t(row ? 'ownFleet.save' : 'schedule.addSave')}</Button>
          </DialogFooter>
        </form>
      </FleetEditorSheet>
    </Dialog>
  )
}

function Field(props: { label: string; children: (id: string) => React.ReactNode }): React.JSX.Element {
  const id = useId()
  return (
    <div className="grid min-w-0 gap-1">
      <label htmlFor={id}>{props.label}</label>
      {props.children(id)}
    </div>
  )
}

function IcaoField(props: {
  label: string
  value: string
  onChange: (value: string) => void
}): React.JSX.Element {
  return (
    <Field label={props.label}>
      {(id) => (
        <Input
          id={id}
          className="font-mono"
          required
          maxLength={4}
          pattern="[A-Z0-9]{4}"
          value={props.value}
          onChange={(e) => props.onChange(e.target.value.toUpperCase())}
        />
      )}
    </Field>
  )
}

function AircraftField(props: {
  aircraft: Aircraft[]
  value: number | undefined
  onChange: (id: number) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Field label={t('schedule.aircraft')}>
      {(id) => (
        <Select
          value={props.value === undefined ? '' : String(props.value)}
          onValueChange={(value) => props.onChange(Number(value))}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {props.aircraft.map((a) => (
              <SelectItem key={a.id} value={String(a.id)}>
                {[a.registration, a.icaoType].filter(Boolean).join(' · ')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  )
}

function useEditorFields(row: ScheduledFlight | null, first?: Aircraft) {
  const [opened] = useState(() => row?.scheduledOutUtc ?? new Date().toISOString())
  const [aircraftId, setAircraft] = useState(row?.aircraftId ?? first?.id)
  const [date, setTypedDate] = useState(opened.slice(0, 10))
  const [time, setTypedTime] = useState(opened.slice(11, 16))
  // The last whole date and time: From follows them, so it doesn't empty or jump while one is being retyped.
  const [lastDate, setLastDate] = useState(date)
  const [lastTime, setLastTime] = useState(time)
  const [typedDep, setDep] = useState(row?.depIcao ?? null)
  const [arr, setArr] = useState(row?.arrIcao ?? '')
  const [number, setNumber] = useState(row?.flightNumber ?? '')
  function setTime(text: string): void {
    setTypedTime(text)
    // Three digits may be 1420 on its way ("142"): leaving the field settles it.
    const whole = /^\d{3}$/.test(text.trim()) ? null : parseTime(text)
    if (whole) setLastTime(whole)
  }
  function setDate(text: string): void {
    setTypedDate(text)
    if (text) setLastDate(text)
  }
  return {
    lastDate,
    lastTime,
    aircraftId,
    setAircraft,
    date,
    setDate,
    time,
    setTime,
    typedDep,
    setDep,
    arr,
    setArr,
    number,
    setNumber
  }
}
