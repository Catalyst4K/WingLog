/** The Fleet tab: the aircraft list, one aircraft's detail page, and the add / edit / replace flows. */

import type { Airline } from '@shared/ipc'
import { FleetAirlines, type FleetPage } from './airlines/FleetAirlines'
import { winglogApi } from './data/winglog-api'
import { useDataChanged } from './app/use-data-changed'
import { useClientPairing } from './app/use-host-link'
import { ClientEmpty } from './ClientEmpty'
import { useEffect, useRef, useState } from 'react'
import { useListFocus } from './globe/use-list-focus'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { isRetired } from '@shared/aircraft'
import type { Aircraft, AircraftLastParked, FleetStats, NewAircraft } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { AircraftForm } from './AircraftForm'
import { PaddedPage } from './components/PaddedPage'
import { AircraftDetail } from './fleet/AircraftDetail'
import { FleetList, type FleetTab } from './fleet/FleetList'
import type { FleetSortKey } from './fleet/FleetTables'
import { airportAndStand } from './fleet/fleet-format'
import { ReplaceAircraftDialog } from './fleet/ReplaceAircraftDialog'
import { useConfirm } from './hooks/use-confirm'
import { useResetSignal } from './hooks/use-reset-signal'
import { useSortable } from './hooks/use-sortable'
import { asyncHandler, runAsync, reportError } from './report-error'

type View = { kind: 'list' } | { kind: 'detail'; id: number } | { kind: 'new' } | { kind: 'edit'; id: number }

/**
 * The Fleet tab.
 *
 * @param props The handler that opens a flight in the Logbook, an aircraft to open first, and the tab's reset signal.
 * @returns The element.
 */
export function FleetView(props: {
  onOpenFlightInLogbook: (flightId: number, fromAircraftId: number) => void
  /** Set when Logbook's "Back" returns here for a specific aircraft, rather than the
   *  user picking one from the list. Mirrors LogbookView's own initialFlightId prop. */
  initialAircraftId?: number | null
  /** Called once initialAircraftId has been consumed — see LogbookView's
   *  onInitialFlightConsumed for why this needs to happen exactly once. */
  onInitialAircraftConsumed?: () => void
  /** Bumped by App.tsx when the Fleet tab is clicked while already active — returns to
   *  the aircraft list (docs/plans/navigation-tab-behaviour.md). See useResetSignal. */
  resetSignal?: number
  /** Opens Connect to a sim PC, offered by a client that has none while its fleet is empty. */
  onConnect?: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const pairing = useClientPairing()
  const [airlines, setAirlines] = useState<Airline[]>([])
  const [selected, setSelected] = useState<FleetPage>('all')
  const page = typeof selected === 'number' && !airlines.some((a) => a.id === selected) ? 'all' : selected
  const inPage = (a: Aircraft): boolean => page === 'all' || a.airlineId === page
  const [aircraft, setAircraft] = useState<Aircraft[]>([])
  const [stats, setStats] = useState<FleetStats[]>([])
  const [lastParked, setLastParked] = useState<AircraftLastParked[]>([])
  const [view, setView] = useState<View>(
    props.initialAircraftId != null ? { kind: 'detail', id: props.initialAircraftId } : { kind: 'list' }
  )
  const [fleetTab, setFleetTab] = useState<FleetTab>('active')
  const focus = useListFocus()
  const savedScrollRef = useRef({ page: 0, table: 0 })
  const [expanded, setExpanded] = useState(false)
  const [replaceTarget, setReplaceTarget] = useState<Aircraft | null>(null)
  const [confirm, confirmDialog] = useConfirm()

  useResetSignal(props.resetSignal, () => {
    setSelected('all')
    setView({ kind: 'list' })
  })

  useEffect(() => {
    if (props.initialAircraftId != null) props.onInitialAircraftConsumed?.()
    // Only ever meant to run once, against the initial prop value — see the state
    // initializer above, which already captured it.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, for the initial prop
  }, [])

  const activeAircraft = aircraft.filter((a) => !isRetired(a))
  const retiredAircraft = aircraft.filter((a) => isRetired(a) && inPage(a))

  function statsFor(aircraftId: number): FleetStats | undefined {
    return stats.find((s) => s.aircraftId === aircraftId)
  }

  /**
   * An aircraft's airport and stand as text to sort by: an unknown one sorts as empty.
   *
   * @param a The aircraft.
   * @returns Its airport and stand.
   */
  function whereIs(a: Aircraft): { airport: string; stand: string } {
    const icao = a.currentIcao ?? statsFor(a.id)?.lastArrIcao ?? null
    const where = airportAndStand(
      icao,
      lastParked.find((p) => p.aircraftId === a.id)
    )
    return { airport: where.airport ?? '', stand: where.stand ?? '' }
  }

  const fleetComparators: Record<FleetSortKey, (a: Aircraft, b: Aircraft) => number> = {
    registration: (a, b) => a.registration.localeCompare(b.registration),
    type: (a, b) => a.icaoType.localeCompare(b.icaoType),
    airline: (a, b) => (a.operator ?? '').localeCompare(b.operator ?? ''),
    location: (a, b) => {
      const [wa, wb] = [whereIs(a), whereIs(b)]
      return (
        wa.airport.localeCompare(wb.airport) || wa.stand.localeCompare(wb.stand, undefined, { numeric: true })
      )
    },
    stand: (a, b) => {
      const [wa, wb] = [whereIs(a), whereIs(b)]
      return (
        wa.stand.localeCompare(wb.stand, undefined, { numeric: true }) || wa.airport.localeCompare(wb.airport)
      )
    },
    hours: (a, b) => (statsFor(a.id)?.totalHours ?? 0) - (statsFor(b.id)?.totalHours ?? 0),
    flights: (a, b) => (statsFor(a.id)?.totalCycles ?? 0) - (statsFor(b.id)?.totalCycles ?? 0)
  }
  const {
    sortKey: activeSortKey,
    sortDir: activeSortDir,
    sortedRows: sortedActiveAircraft,
    handleSort: handleActiveSort
  } = useSortable<Aircraft, FleetSortKey>(activeAircraft.filter(inPage), fleetComparators, 'registration')

  function reload(): Promise<void> {
    return Promise.all([
      winglogApi().aircraftList(),
      winglogApi().logbookFleetStats(),
      winglogApi().fleetListLastParked(),
      winglogApi().fleetAirlines()
    ]).then(([aircraftList, fleetStats, parked, rows]) => {
      setAirlines(rows)
      setAircraft(aircraftList)
      setStats(fleetStats)
      setLastParked(parked)
    })
  }

  useEffect(() => {
    runAsync('FleetView reload', reload())
  }, [])
  useDataChanged(() => runAsync('FleetView reload', reload()))

  async function handleCreate(data: NewAircraft): Promise<void> {
    await winglogApi().aircraftCreate(data)
    if (page !== 'all') setSelected(data.airlineId ?? null)
    await reload()
    setView({ kind: 'list' })
  }

  async function handleUpdate(id: number, changes: Partial<NewAircraft>): Promise<void> {
    await winglogApi().aircraftUpdate({ id, ...changes })
    if (page !== 'all' && changes.airlineId !== undefined) setSelected(changes.airlineId)
    await reload()
    setView({ kind: 'detail', id })
  }

  /**
   * @param description What the dialog says of the aircraft.
   * @param aircraftId The aircraft about to be retired or deleted.
   * @returns That, with how many of its scheduled flights go with it.
   */
  async function withScheduled(description: string, aircraftId: number): Promise<string> {
    try {
      const count = (await winglogApi().scheduleList()).filter((row) => row.aircraftId === aircraftId).length
      return count ? `${description} ${t('fleetView.scheduledToo', { count })}` : description
    } catch (error) {
      reportError('FleetView: count scheduled flights', error)
      return description
    }
  }

  async function handleDelete(target: Aircraft): Promise<void> {
    const ok = await confirm({
      title: t('fleetView.confirmDelete.title', { registration: target.registration }),
      description: await withScheduled(t('fleetView.confirmDelete.description'), target.id),
      confirmLabel: t('fleetView.confirmDelete.confirmLabel'),
      destructive: true
    })
    if (!ok) return
    try {
      await winglogApi().aircraftDelete(target.id)
      await reload()
      setView({ kind: 'list' })
      toast.success(t('fleetView.toasts.deleted', { registration: target.registration }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  async function handleRetire(target: Aircraft): Promise<void> {
    const ok = await confirm({
      title: t('fleetView.confirmRetire.title', { registration: target.registration }),
      description: await withScheduled(t('fleetView.confirmRetire.description'), target.id),
      confirmLabel: t('fleetView.confirmRetire.confirmLabel')
    })
    if (!ok) return
    try {
      await winglogApi().aircraftRetire(target.id)
      await reload()
      toast.success(t('fleetView.toasts.retired', { registration: target.registration }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  async function handleUnretire(target: Aircraft): Promise<void> {
    try {
      await winglogApi().aircraftUnretire(target.id)
      await reload()
      toast.success(t('fleetView.toasts.unretired', { registration: target.registration }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * Replaces the aircraft being replaced with the chosen one, reloads the fleet, says so and opens
   * the replacement's page. A failure is shown as a toast and rethrown.
   *
   * @param replacementId The aircraft that takes over.
   */
  async function handleConfirmReplace(replacementId: number): Promise<void> {
    /* v8 ignore start -- defensive only: only ever called (as ReplaceAircraftDialog's
     * onConfirm) while that dialog is mounted, which only happens while replaceTarget is
     * set. */
    if (!replaceTarget) return
    /* v8 ignore stop */
    const target = replaceTarget
    // replacementId always comes from activeAircraft (the same `aircraft` state this closes
    // over), so it's always found — the `?? replacementId` fallback below is defensive only.
    const replacement = aircraft.find((a) => a.id === replacementId)
    try {
      await winglogApi().aircraftReplace(target.id, replacementId)
      await reload()
      /* v8 ignore start -- see the defensive-only note above `replacement` */
      toast.success(
        t('fleetView.toasts.replaced', {
          registration: target.registration,
          replacement: replacement?.registration ?? replacementId
        })
      )
      /* v8 ignore stop */
      setView({ kind: 'detail', id: replacementId })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
      throw err
    }
  }

  if (view.kind === 'new') {
    return (
      <PaddedPage>
        <AircraftForm
          airlines={airlines}
          defaultFleet={typeof page === 'number' ? page : null}
          title={t('fleetView.newAircraft')}
          onSubmit={handleCreate}
          onCancel={() => setView({ kind: 'list' })}
        />
      </PaddedPage>
    )
  }

  if (view.kind === 'edit') {
    const existing = aircraft.find((a) => a.id === view.id)
    /* v8 ignore start -- defensive only: `view.id` is only ever set (via onEdit) to an id
     * that was just found in `aircraft` on the detail page a moment earlier, and nothing in
     * this component removes an aircraft out from under an open edit view. */
    if (!existing) return <NotFound />
    /* v8 ignore stop */
    return (
      <PaddedPage>
        <AircraftForm
          title={t('fleetView.editAircraft', { registration: existing.registration })}
          airlines={airlines}
          initial={existing}
          onSubmit={(data) => handleUpdate(view.id, data)}
          onCancel={() => setView({ kind: 'detail', id: view.id })}
        />
      </PaddedPage>
    )
  }

  if (view.kind === 'detail') {
    const existing = aircraft.find((a) => a.id === view.id)
    if (!existing) return <NotFound />
    return (
      <PaddedPage>
        <AircraftDetail
          aircraft={existing}
          stats={stats.find((s) => s.aircraftId === existing.id)}
          lastParked={lastParked.find((p) => p.aircraftId === existing.id)}
          replacedBy={aircraft.find((a) => a.id === existing.replacedByAircraftId)}
          onEdit={() => setView({ kind: 'edit', id: view.id })}
          onDelete={asyncHandler('FleetView handleDelete', () => handleDelete(existing))}
          onReplace={() => setReplaceTarget(existing)}
          onRetire={asyncHandler('FleetView handleRetire', () => handleRetire(existing))}
          onUnretire={asyncHandler('FleetView handleUnretire', () => handleUnretire(existing))}
          onViewAircraft={(id) => setView({ kind: 'detail', id })}
          onOpenFlight={(flightId) => props.onOpenFlightInLogbook(flightId, existing.id)}
          onBack={() => setView({ kind: 'list' })}
        />
        {confirmDialog}
        {replaceTarget && (
          <ReplaceAircraftDialog
            aircraft={replaceTarget}
            candidates={activeAircraft.filter((a) => a.id !== replaceTarget.id)}
            open={replaceTarget !== null}
            onOpenChange={(open) => !open && setReplaceTarget(null)}
            onConfirm={handleConfirmReplace}
          />
        )}
      </PaddedPage>
    )
  }

  const emptyList =
    pairing === 'host' ? (
      <p className="text-sm text-muted-foreground">{t('fleetView.noActiveAircraft')}</p>
    ) : (
      <ClientEmpty pairing={pairing} pairedMessage={t('clientEmpty.fleet')} onConnect={props.onConnect} />
    )

  // A second computer can add aircraft before it has paired: sync matches them to the sim PC's by registration (v2-merge.md R8). Only the
  // not-yet-known state holds the button back, so it never shows and then goes.
  const newAircraftButton = pairing !== 'unknown' && (
    // The filled button as on board 03, like Fly and Finish and save: the words, semibold, no icon.
    <Button
      type="button"
      size="sm"
      className="font-semibold any-pointer-coarse:min-h-11"
      onClick={() => setView({ kind: 'new' })}
    >
      {t('fleetView.newAircraft')}
    </Button>
  )

  return (
    <FleetList
      tab={fleetTab}
      onTabChange={setFleetTab}
      focus={focus}
      savedScrollRef={savedScrollRef}
      expanded={expanded}
      onExpandedChange={setExpanded}
      airlines={airlines}
      pages={
        <FleetAirlines
          airlines={airlines}
          page={page}
          select={setSelected}
          active={activeAircraft}
          // Airlines are not matched that way, so a second computer makes none until it has the sim PC's.
          editable={pairing === 'host' || pairing === 'paired'}
          reload={reload}
        />
      }
      fleet={aircraft}
      active={sortedActiveAircraft}
      retired={retiredAircraft}
      stats={stats}
      lastParked={lastParked}
      airportOf={(a) => a.currentIcao ?? statsFor(a.id)?.lastArrIcao ?? null}
      sortKey={activeSortKey}
      sortDir={activeSortDir}
      onSort={handleActiveSort}
      empty={emptyList}
      newAircraft={newAircraftButton || null}
      onOpen={(id) => setView({ kind: 'detail', id })}
    />
  )
}

/**
 * What the page says for an aircraft that is no longer in the fleet.
 *
 * @returns The element, in the padded frame.
 */
function NotFound(): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <PaddedPage>
      <p className="text-sm text-muted-foreground">{t('fleetView.aircraftNotFound')}</p>
    </PaddedPage>
  )
}
