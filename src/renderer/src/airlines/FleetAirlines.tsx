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
import { FleetEditorSheet } from '../components/FleetEditorSheet'
import { Input } from '@/components/ui/input'
import { winglogApi } from '../data/winglog-api'
import { asyncHandler, runAsync } from '../report-error'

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

/** The saved picture or the airline's code on its own colour.
 * @param props Airline to identify, absent on Personal.
 * @returns The mark or nothing.
 */
export function AirlineMark({
  airline: a
}: {
  airline?: Pick<Airline, 'name' | 'colour' | 'logo' | 'iata'>
}): React.JSX.Element | null {
  if (!a) return null
  const rgb = a.colour?.match(/[a-f0-9]{2}/gi)?.map((hex) => parseInt(hex, 16))
  const light = rgb && rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114 > 140000
  return (
    <span
      title={a.name}
      className="inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary align-middle text-xs font-semibold text-primary-foreground"
      style={{ backgroundColor: a.colour ?? undefined, color: rgb ? (light ? 'black' : 'white') : undefined }}
    >
      {a.logo ? (
        <img className="size-full" src={a.logo} alt="" />
      ) : (
        a.iata || a.name.slice(0, 2).toUpperCase()
      )}
    </span>
  )
}

/** The fleet pages and the selected airline's identity strip.
 * @param p Fleet data and selection controls.
 * @returns Page controls and their editor.
 */
export function FleetAirlines(p: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [mode, setMode] = useState<Mode | null>(null)
  const current = p.airlines.find((a) => a.id === p.page)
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
          <Button variant="ghost" size="sm" onClick={() => setMode('new')}>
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
              <Button size="sm" variant="outline" onClick={() => setMode('edit')}>
                {t('ownFleet.edit')}
              </Button>
              {candidates.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => setMode('move')}>
                  {t('ownFleet.move')}
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {mode && (mode === 'new' || current) && (
        <Editor
          {...p}
          mode={mode}
          current={mode === 'new' ? undefined : current}
          candidates={candidates}
          close={() => setMode(null)}
        />
      )}
    </div>
  )
}

function initialForm(
  a?: Airline
): Pick<Airline, 'logo'> & Record<'name' | 'icao' | 'iata' | 'callsign' | 'hubIcao' | 'colour', string> {
  return {
    name: a?.name ?? '',
    icao: a?.icao ?? '',
    iata: a?.iata ?? '',
    callsign: a?.callsign ?? '',
    hubIcao: a?.hubIcao ?? '',
    colour: a?.colour ?? '#31568a',
    logo: a?.logo ?? null
  }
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
  const [ids, setIds] = useState(() => p.candidates.slice(0, 1).map((plane) => plane.id))
  const [form, setForm] = useState(() => initialForm(a))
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
      setError(String(err))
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
    await p.reload()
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
          <DialogTitle>{t(`ownFleet.${mode}`)}</DialogTitle>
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
            <>
              <div className="grid grid-cols-2 gap-3">
                {(['name', 'icao', 'iata', 'callsign', 'hubIcao', 'colour'] as const).map((key) => (
                  <label key={key} className="grid gap-1 text-sm">
                    {t(`ownFleet.${key}`)}
                    <Input
                      required={key === 'name'}
                      type={key === 'colour' ? 'color' : 'text'}
                      value={form[key]}
                      maxLength={{ name: 80, icao: 3, iata: 2, callsign: 40, hubIcao: 4, colour: 7 }[key]}
                      pattern={
                        key === 'icao'
                          ? '[A-Z]{3}'
                          : key === 'iata'
                            ? '[A-Z0-9]{2}'
                            : key === 'hubIcao'
                              ? '[A-Z0-9]{4}'
                              : undefined
                      }
                      onChange={(e) =>
                        setForm({
                          ...form,
                          [key]: ['icao', 'iata', 'hubIcao'].includes(key)
                            ? e.target.value.toUpperCase()
                            : e.target.value
                        })
                      }
                    />
                  </label>
                ))}
              </div>
              {used.map((code) => (
                <p key={code} className="text-sm text-muted-foreground">
                  {t('ownFleet.used', { code })}
                </p>
              ))}
              <div className="flex flex-wrap items-center gap-2">
                <AirlineMark airline={form} />
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={asyncHandler('Choose logo', () =>
                    perform(async () => {
                      const logo = await winglogApi().fleetAirlineLogo()
                      if (logo) setForm((f) => ({ ...f, logo }))
                    })
                  )}
                >
                  {t(form.logo ? 'ownFleet.replace' : 'ownFleet.choose')}
                </Button>
                {form.logo && (
                  <Button type="button" variant="ghost" onClick={() => setForm({ ...form, logo: null })}>
                    {t('ownFleet.code')}
                  </Button>
                )}
              </div>
            </>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="mt-auto">
            {mode === 'edit' && (
              <Button type="button" variant="destructive" disabled={busy} onClick={() => setMode('delete')}>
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
