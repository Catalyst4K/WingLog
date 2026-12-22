/** The pilot’s own airlines on Fleet. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Airline, Aircraft } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { airlineForm } from './airline-form'
import { AirlineFields } from './AirlineFields'
import { AirlineMark } from './AirlineMark'
import { FleetEditorSheet } from '../components/FleetEditorSheet'
import { winglogApi } from '../data/winglog-api'
import { asyncHandler, reportError, runAsync } from '../report-error'

export type FleetPage = 'all' | number | null
type Props = {
  airlines: Airline[]
  active: Aircraft[]
  page: FleetPage
  select: (id: FleetPage) => void
  reload: () => Promise<void>
  editable: boolean
}
type Mode = 'new' | 'edit' | 'delete' | 'move'

/** The fleet pages and the selected airline's identity strip.
 * @param p Fleet data and selection controls.
 * @returns Page controls and their editor.
 */
export function FleetAirlines(p: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<{ mode: Mode; id: number | null } | null>(null)
  const current = p.airlines.find((a) => a.id === p.page)
  // An editor belongs to the airline it was opened on: should that one go, it must not come back on another.
  const mode = editing && (editing.mode === 'new' || editing.id === current?.id) ? editing.mode : null
  const open = (next: Mode): void => setEditing({ mode: next, id: current?.id ?? null })
  const candidates = p.active.filter((a) => a.airlineId !== p.page)
  return (
    <div className="grid w-full min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <AirlineChips
          airlines={p.airlines}
          page={p.page}
          select={p.select}
          count={(id) => p.active.filter((row) => id === 'all' || row.airlineId === id).length}
        />
        {p.editable && (
          <Button variant="ghost" size="sm" onClick={() => open('new')}>
            + {t('ownFleet.new')}
          </Button>
        )}
      </div>
      {current && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-background/30 p-3">
          <AirlineMark airline={current} />
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-semibold">{current.name}</h3>
            <p className="break-words font-mono text-xs text-muted-foreground">
              {[current.icao, current.iata, current.callsign, current.hubIcao].filter(Boolean).join(' · ')}
            </p>
          </div>
          {p.editable && (
            <>
              <Button size="sm" variant="outline" onClick={() => open('edit')}>
                {t('ownFleet.edit')}
              </Button>
              {candidates.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => open('move')}>
                  {t('ownFleet.move')}
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {mode && (
        <Editor
          {...p}
          mode={mode}
          current={mode === 'new' ? undefined : current}
          candidates={candidates}
          close={() => setEditing(null)}
        />
      )}
    </div>
  )
}

async function moveAircraft(ids: number[], airlineId: number): Promise<void> {
  if (ids.length === 1) await winglogApi().aircraftUpdate({ id: ids[0], airlineId })
  else await winglogApi().fleetMoveAircraft(ids, airlineId)
}

const saveLabels = {
  edit: 'ownFleet.save',
  new: 'ownFleet.save',
  move: 'ownFleet.move',
  delete: 'ownFleet.delete'
} as const
const editorContent = {
  new: FleetEditorSheet,
  edit: FleetEditorSheet,
  move: DialogContent,
  delete: DialogContent
}
function Editor(
  p: Props & { mode: Mode; current?: Airline; candidates: Aircraft[]; close: () => void }
): React.JSX.Element {
  const { t } = useTranslation()
  const a = p.current
  const [mode, setMode] = useState(p.mode)
  const currentId = p.page
  const [keep, setKeep] = useState(false)
  const [ids, setIds] = useState<number[]>([])
  const [form, setForm] = useState(() => airlineForm(a))
  const [used, setUsed] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { icao, iata } = form
  useEffect(() => {
    let live = true
    if (mode === 'edit' || mode === 'new') {
      const codes = winglogApi().fleetAirlineCodes(
        /^[A-Z]{3}$/.test(icao) ? icao : '',
        /^[A-Z0-9]{2}$/.test(iata) ? iata : ''
      )
      runAsync(
        'Airline codes',
        codes.then((rows) => {
          if (live) setUsed(rows)
        })
      )
    }
    return () => {
      live = false
    }
  }, [icao, iata, mode])
  async function perform(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  async function save(): Promise<void> {
    let next: FleetPage = 'all'
    if (mode === 'delete' && a) await winglogApi().fleetAirlineDelete(a.id, keep)
    else if (mode === 'move' && a) {
      await moveAircraft(ids, a.id)
      next = a.id
    } else next = (await winglogApi().fleetAirlineSave(form, a?.id)).id
    // The change is saved: a failed re-read must not leave the sheet open, whose Save would make it again.
    await p.reload().catch((err: unknown) => reportError('Reload fleet after an airline change', err))
    p.select(next)
    p.close()
  }
  const Content = editorContent[mode]
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) p.close()
      }}
    >
      <Content>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            {(mode === 'new' || mode === 'edit') && (
              <span aria-hidden="true" className="contents">
                <AirlineMark airline={form} />
              </span>
            )}
            {t(`ownFleet.${mode}`)}
          </DialogTitle>
          <DialogDescription>
            {mode === 'delete'
              ? t('ownFleet.consequences', {
                  name: a?.name,
                  total: p.active.filter((row) => row.airlineId === currentId).length
                })
              : mode === 'move'
                ? t('ownFleet.history')
                : t('ownFleet.editHint')}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-1 flex-col gap-4"
          onSubmit={asyncHandler('Save airline', async (e) => {
            e.preventDefault()
            await perform(save)
          })}
        >
          {mode === 'delete' ? (
            <label>
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />{' '}
              {t('ownFleet.keep')}
            </label>
          ) : mode === 'move' ? (
            <div className="grid max-h-72 gap-2 overflow-y-auto">
              {p.candidates.map((plane) => (
                <label key={plane.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={ids.includes(plane.id)}
                    onChange={(event) => {
                      setIds(event.target.checked ? [...ids, plane.id] : ids.filter((id) => id !== plane.id))
                    }}
                  />
                  <span>{plane.registration}</span>
                  <span className="font-mono text-xs text-muted-foreground">{plane.icaoType}</span>
                </label>
              ))}
            </div>
          ) : (
            <AirlineFields
              form={form}
              onChange={setForm}
              used={used}
              busy={busy}
              onChooseLogo={() =>
                perform(async () => {
                  const logo = await winglogApi().fleetAirlineLogo()
                  if (logo) setForm((f) => ({ ...f, logo }))
                })
              }
            />
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="mt-auto">
            {mode === 'edit' && (
              <Button
                type="button"
                variant="destructive"
                className="sm:mr-auto"
                disabled={busy}
                onClick={() => setMode('delete')}
              >
                {t('ownFleet.delete')}
              </Button>
            )}
            <Button type="button" variant="outline" disabled={busy} onClick={p.close}>
              {t('ownFleet.cancel')}
            </Button>
            <Button
              disabled={busy || (mode === 'move' && !ids.length)}
              type="submit"
              variant={mode === 'delete' ? 'destructive' : 'default'}
            >
              {t(saveLabels[mode])}
            </Button>
          </DialogFooter>
        </form>
      </Content>
    </Dialog>
  )
}

/** Selects All, Personal, or an airline.
 * @param p Airlines, selected page, and optional counts.
 * @returns The filter buttons.
 */
export function AirlineChips(p: {
  airlines: Airline[]
  page: FleetPage
  select: (id: FleetPage) => void
  count?: (id: FleetPage) => number
}): React.JSX.Element {
  const { t } = useTranslation()
  const pages = [
    { id: 'all' as const, name: t('ownFleet.all') },
    { id: null, name: t('ownFleet.personal') },
    ...p.airlines
  ]
  return (
    <div className="flex flex-wrap items-center gap-2">
      {' '}
      {pages.map((a) => (
        <button
          type="button"
          key={String(a.id)}
          aria-pressed={p.page === a.id}
          onClick={() => p.select(a.id)}
          className="inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-background/30 px-3 py-1 text-sm hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary/15"
        >
          {'logo' in a && <AirlineMark airline={a} />}
          <span className="truncate">{a.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{p.count?.(a.id)}</span>
        </button>
      ))}
    </div>
  )
}
