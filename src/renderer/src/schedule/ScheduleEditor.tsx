/** Add or edit a scheduled flight in UTC. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Aircraft, ScheduledFlight } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { FleetEditorSheet } from '../components/FleetEditorSheet'
import { winglogApi } from '../data/winglog-api'
import { asyncHandler } from '../report-error'

/** @param props Flight defaults, aircraft, and completion handlers.
 * @returns The editor.
 */
export function ScheduleEditor(props: {
  aircraft: Aircraft[]
  row: ScheduledFlight | null
  expected: (id: number, out: string) => string | null
  onClose: () => void
  onSaved: (id: number) => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation()
  const row = props.row
  const { aircraftId, setAircraft, out, setOut, typedDep, setDep, arr, setArr, number, setNumber } =
    useEditorFields(row, props.aircraft[0])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const at = props.expected(aircraftId ?? 0, out)
  // Follows the aircraft and the time until the pilot types an origin, clearing it included. A saved flight keeps its own.
  const dep = typedDep ?? at ?? ''

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!aircraftId) return
    setBusy(true)
    setError('')
    try {
      await winglogApi().scheduleSave(
        {
          aircraftId,
          depIcao: dep,
          arrIcao: arr,
          flightNumber: number,
          scheduledOutUtc: new Date(out + ':00Z').toISOString()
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
        <DialogHeader>
          <DialogTitle>{t(row ? 'schedule.edit' : 'schedule.add')}</DialogTitle>
          <DialogDescription>{t('schedule.utc')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={asyncHandler('Save scheduled flight', save)} className="flex flex-1 flex-col gap-4">
          <label className="grid gap-1">
            {t('schedule.aircraft')}
            <select
              className="rounded-md border bg-background p-2"
              required
              value={aircraftId ?? ''}
              onChange={(e) => setAircraft(Number(e.target.value))}
            >
              {props.aircraft.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.registration} · {a.icaoType}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1">
              {t('schedule.from')}
              <Input
                required
                maxLength={4}
                pattern="[A-Z0-9]{4}"
                value={dep}
                onChange={(e) => setDep(e.target.value.toUpperCase())}
              />
            </label>
            <label className="grid gap-1">
              {t('schedule.to')}
              <Input
                required
                maxLength={4}
                pattern="[A-Z0-9]{4}"
                value={arr}
                onChange={(e) => setArr(e.target.value.toUpperCase())}
              />
            </label>
          </div>
          {at && dep.length === 4 && at !== dep && (
            <p className="text-sm text-amber-800 dark:text-amber-300">
              {t('schedule.expected', { icao: at })}
            </p>
          )}
          <label className="grid gap-1">
            {t('schedule.number')}
            <Input maxLength={5} value={number} onChange={(e) => setNumber(e.target.value.toUpperCase())} />
          </label>
          <label className="grid gap-1">
            {t('schedule.out')}
            <Input type="datetime-local" required value={out} onChange={(e) => setOut(e.target.value)} />
          </label>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="mt-auto">
            <Button type="button" variant="outline" disabled={busy} onClick={props.onClose}>
              {t('ownFleet.cancel')}
            </Button>
            <Button disabled={busy || !aircraftId}>{t('ownFleet.save')}</Button>
          </DialogFooter>
        </form>
      </FleetEditorSheet>
    </Dialog>
  )
}

function useEditorFields(row: ScheduledFlight | null, first?: Aircraft) {
  const [aircraftId, setAircraft] = useState(row?.aircraftId ?? first?.id)
  const [out, setOut] = useState((row?.scheduledOutUtc ?? new Date().toISOString()).slice(0, 16))
  const [typedDep, setDep] = useState(row?.depIcao ?? null)
  const [arr, setArr] = useState(row?.arrIcao ?? '')
  const [number, setNumber] = useState(row?.flightNumber ?? '')
  return { aircraftId, setAircraft, out, setOut, typedDep, setDep, arr, setArr, number, setNumber }
}
