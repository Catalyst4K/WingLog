/** The Dispatch tab: plan or fetch a SimBrief flight, pick its aircraft, and fly it. */

import { uiMemory } from './ui-memory'
import { winglogApi } from './data/winglog-api'
import { useEffect, useState, useRef } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import type { ScheduleDispatch } from '@shared/ipc'
import type { DraftRoute } from './app/use-app-state'
import type { AltitudeUnit, DispatchOfp, ProcedureSelection, WeightUnit, WindSpeedUnit } from '@shared/ipc'
import { Card, CardContent } from '@/components/ui/card'
import { DispatchAdvancedDialog } from './DispatchAdvancedDialog'
import { useConfirm } from './hooks/use-confirm'
import { MetarPanel } from './MetarPanel'
import { NavdataCycleNote } from './navdata/NavdataCycle'
import { ProcedureSelector } from './ProcedureSelector'
import { flightLabel } from './flight-label'
import { useLiveWaypoints } from './procedure-selection'
import { useDefaultApproach } from './use-default-approach'
import { OfpCard, PlanFlightCard } from './dispatch/DispatchCards'
import { PANEL_OPENER_CLASS } from './dispatch/panel-classes'
import {
  flightFromOfp,
  scheduledUuidFor,
  planRequest,
  useDispatchLists,
  usePlanForm
} from './dispatch/use-dispatch-state'

/**
 * The aircraft of an unflown plan when Dispatch is opened again: the pilot's pick for it, else the one it matched.
 *
 * @param ofp The plan held, if any.
 * @param flownOfpId The plan already being flown.
 * @returns The aircraft, or null.
 */
function aircraftForPlan(ofp: DispatchOfp | null, flownOfpId: string | null): number | null {
  if (!ofp || ofp.ofpId === flownOfpId) return null
  const memory = uiMemory().dispatchAircraft
  return memory?.ofpId === ofp.ofpId ? memory.aircraftId : ofp.matchedAircraftId
}

/**
 * The Dispatch tab.
 *
 * @param props The unit settings, the OFP in progress and its change handler, and what to do once planned.
 * @returns The element.
 */
export function DispatchView(props: {
  weightUnit: WeightUnit
  altitudeUnit: AltitudeUnit
  windSpeedUnit: WindSpeedUnit
  /** Called after a planned flight is saved, so the app can switch to Track to preview it. */
  onPlanned?: () => void
  /** The currently fetched/created OFP — lifted to App so it survives switching away to
   *  another tab and back, and so Track can preview it before it's saved as a flight. */
  ofp: DispatchOfp | null
  onOfpChange: (ofp: DispatchOfp | null) => void
  /** ofpId of the OFP that's already been turned into a flight, if any — also lifted, so
   *  "still planning this" vs. "already flying this, shown for reference" survives a
   *  tab switch the same way `ofp` does. */
  scheduled?: ScheduleDispatch | null
  clearScheduled?: () => void
  /** A route suggested on Home, to open the form with; taken once. */
  draftRoute?: DraftRoute | null
  onDraftRouteTaken?: () => void
  dispatchedOfpId: string | null
  onDispatchedOfpIdChange: (ofpId: string | null) => void
  /** Discard plan was confirmed: the plan shown goes, and a flight's own plan comes back if one is going. */
  onDiscardPlan: () => void
  /** The live procedure selection — lifted to App.tsx so Dispatch and Track always agree on
   *  what's currently chosen (docs/plans/navdata-without-navigraph.md, Phase 5). */
  selection: ProcedureSelection
  onSelectionChange: (next: ProcedureSelection) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { ofp } = props
  const fields = usePlanForm(props.scheduled, props.draftRoute)
  useEffect(() => {
    if (props.draftRoute) props.onDraftRouteTaken?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, for the route Dispatch opened with
  }, [])
  const form = {
    ...fields,
    setDepIcao: (icao: string) => {
      if (icao !== props.scheduled?.flight.depIcao) props.clearScheduled?.()
      fields.setDepIcao(icao)
    },
    setDestIcao: (icao: string) => {
      if (icao !== props.scheduled?.flight.arrIcao) props.clearScheduled?.()
      fields.setDestIcao(icao)
    }
  }
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [selectedAircraftId, setSelectedAircraftId] = useState<number | null>(
    () => props.scheduled?.flight.aircraftId ?? aircraftForPlan(props.ofp, props.dispatchedOfpId)
  )
  // Whether that is the pilot's own choice: one matched from a plan must not carry over to the next plan.
  const picked = useRef(
    props.scheduled != null || (props.ofp != null && uiMemory().dispatchAircraft?.ofpId === props.ofp.ofpId)
  )
  const [fetching, setFetching] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirm, confirmDialog] = useConfirm()
  // Set after a fetch whose OFP was generated against a custom airframe that differs from
  // (or is missing on) the matched fleet aircraft — offered, not applied silently, same
  // as the registration-match heuristic (docs/decisions.md, fleet-simbrief-airframe entry).
  const [airframeCapture, setAirframeCapture] = useState<{ aircraftId: number; airframeId: string } | null>(
    null
  )
  // The live route with the current selection spliced in — single source of truth this and
  // Track's map both render from (docs/plans/navdata-without-navigraph.md, Phase 5).
  const liveWaypoints = useLiveWaypoints(ofp, props.selection)
  // Only for a plan not yet saved as a flight: once it is, the main process suggests the approach for it.
  useDefaultApproach(
    ofp,
    props.selection,
    props.onSelectionChange,
    liveWaypoints,
    false,
    ofp != null && ofp.ofpId !== props.dispatchedOfpId
  )
  // Called after useLiveWaypoints, so the tab's loads start in the same order as before.
  const { aircraft, setAircraft, lastParked, fleetStats, pastFlights, generationAvailable } =
    useDispatchLists()

  function handlePlanAircraftChange(id: number): void {
    if (id !== props.scheduled?.flight.aircraftId) props.clearScheduled?.()
    form.chooseAircraft(id, aircraft, fleetStats)
    picked.current = id != null
    setSelectedAircraftId(id)
  }

  async function handleOpenSimBrief(): Promise<void> {
    const selected = aircraft.find((a) => a.id === form.planAircraftId)
    if (!selected || !form.depIcao || !form.destIcao) return
    await winglogApi().dispatchOpenSimBrief(planRequest(form, selected))
  }

  // Shared by handleFetch and handleGenerate — both end up with a DispatchOfp and need
  // to run the same matched-aircraft / airframe-capture logic on it.
  /**
   * Takes a freshly fetched OFP: passes it up, picks the aircraft (the one already chosen, otherwise
   * the registration match) and fills the plan fields from it.
   *
   * @param fetched The OFP.
   */
  function applyFetchedOfp(fetched: DispatchOfp): void {
    setAirframeCapture(null)
    props.onOfpChange(fetched)
    // A flight already chosen in the "Plan a flight" panel above takes priority over the
    // registration-match heuristic — that heuristic stays as a fallback for anyone who
    // fetches without going through that panel first.
    const aircraftId = (picked.current ? selectedAircraftId : null) ?? fetched.matchedAircraftId
    // The pilot's pick goes with this plan too, so leaving Dispatch does not put the match in its place.
    if (picked.current && aircraftId != null)
      uiMemory().dispatchAircraft = { ofpId: fetched.ofpId, aircraftId }
    setSelectedAircraftId(aircraftId)

    const matched = aircraftId != null ? aircraft.find((a) => a.id === aircraftId) : undefined
    if (matched) {
      if (fetched.simbriefIsCustom && fetched.simbriefInternalId) {
        // simbriefInternalId is only a real airframe ID (not a bare type code) when
        // simbriefIsCustom is true — see the field's doc comment in simbrief-client.ts.
        if (matched.simbriefAirframeId !== fetched.simbriefInternalId) {
          setAirframeCapture({ aircraftId: matched.id, airframeId: fetched.simbriefInternalId })
        }
      } else if (matched.simbriefAirframeId) {
        // The aircraft has a saved profile, but this plan didn't use it — either the ID
        // is wrong or the plan was generated without it. Surface it rather than staying
        // silent (docs/decisions.md, fleet-simbrief-airframe entry, "make a wrong ID
        // visible").
        toast.warning(
          t('dispatchView.usedDefaultAirframe', {
            registration: matched.registration,
            airframeId: matched.simbriefAirframeId
          })
        )
      }
    }
  }

  // A plan for another route is not the scheduled flight picked on Schedule. Changing the aircraft drops the link where it is chosen,
  // and Fly checks the aircraft and route again.
  function keepScheduledLinkFor(fetched: DispatchOfp): void {
    const flight = props.scheduled?.flight
    if (fetched.depIcao !== flight?.depIcao || fetched.arrIcao !== flight?.arrIcao) props.clearScheduled?.()
  }

  // The plan shown is replaced only by one that arrives: a fetch or Generate that fails leaves it, which during a flight is the flight's.
  async function handleFetch(): Promise<void> {
    setFetching(true)
    try {
      const fetched = await winglogApi().dispatchFetchOfp()
      keepScheduledLinkFor(fetched)
      applyFetchedOfp(fetched)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setFetching(false)
    }
  }

  async function handleGenerate(): Promise<void> {
    const selected = aircraft.find((a) => a.id === form.planAircraftId)
    if (!selected || !form.depIcao || !form.destIcao) return
    setGenerating(true)
    try {
      const fetched = await winglogApi().dispatchGenerateOfp(planRequest(form, selected))
      keepScheduledLinkFor(fetched)
      applyFetchedOfp(fetched)
      toast.success(t('dispatchView.planGenerated'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setGenerating(false)
    }
  }

  async function handleSaveAirframe(): Promise<void> {
    if (!airframeCapture) return
    const target = aircraft.find((a) => a.id === airframeCapture.aircraftId)
    if (!target) return
    try {
      // Only the airframe: the rest of this list's copy may be older than what sync has since brought.
      const updated = await winglogApi().aircraftUpdate({
        id: target.id,
        simbriefAirframeId: airframeCapture.airframeId
      })
      setAircraft((current) => current.map((a) => (a.id === updated.id ? updated : a)))
      setAirframeCapture(null)
      toast.success(t('dispatchView.savedAirframeTo', { registration: updated.registration }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  // Fly creates a new flight, and the app only ever tracks one flight "in progress" at a
  // time (main/index.ts's flightCreate handler abandons whatever was already active or
  // planned) — so pressing Fly while Track already has something going on would silently
  // abandon it with no warning. Check first and confirm before doing anything destructive.
  /**
   * Starts the flight from the OFP, asking first about a flight already in progress or other planned
   * flights.
   */
  async function handleFlyClick(): Promise<void> {
    if (!ofp || selectedAircraftId == null) return
    const [active, flights] = await Promise.all([winglogApi().trackingGetActive(), winglogApi().flightList()])
    const activeFlight = active ? flights.find((f) => f.id === active.flightId) : undefined
    const otherPlanned = flights.filter((f) => f.status === 'planned')
    const warning = activeFlight
      ? t('dispatchView.willDeleteTracked', { label: flightLabel(activeFlight) })
      : otherPlanned.length === 1
        ? t('dispatchView.willAbandonOne', { label: flightLabel(otherPlanned[0]) })
        : otherPlanned.length > 1
          ? t('dispatchView.willAbandonMany', { count: otherPlanned.length })
          : null
    if (warning) {
      const ok = await confirm({
        title: t('dispatchView.flyThisPlanInstead'),
        description: warning,
        confirmLabel: t('dispatchView.fly')
      })
      if (!ok) return
    }
    await handleSaveFlight()
  }

  async function handleDiscardPlan(): Promise<void> {
    const ok = await confirm({
      title: t('dispatchView.discardThisPlan'),
      description: t('dispatchView.canFetchAgain'),
      // Not red: the plan can be fetched again (glass round 4, decision 8).
      confirmLabel: t('dispatchView.discardPlan')
    })
    if (!ok) return
    setAirframeCapture(null)
    picked.current = false
    uiMemory().dispatchAircraft = null
    setSelectedAircraftId(null)
    props.onDiscardPlan()
  }

  // Sibling of Logbook's handleViewOfpPdf (docs/plans/dispatch-action-buttons.md) — works
  // for a plan that's only fetched, not flown yet, since it passes the OFP JSON the
  // renderer already holds rather than looking a flight row up by id.
  async function handleViewOfpPdf(): Promise<void> {
    if (!ofp) return
    const opened = await winglogApi().dispatchOpenOfpPdf(ofp.ofpJson)
    if (!opened) toast.error(t('dispatchView.noOfpPdfAvailable'))
  }

  async function handleSaveFlight(): Promise<void> {
    if (!ofp || selectedAircraftId == null) return
    setSaving(true)
    try {
      const input = flightFromOfp(ofp, selectedAircraftId, props.selection)
      input.scheduledFlightUuid = await scheduledUuidFor(props.scheduled?.flight.uuid, input)
      await winglogApi().flightCreate(input)
      props.clearScheduled?.()
      // The OFP itself stays put — Dispatch doubles as a weights/info reference for
      // whatever's currently dispatched until it's overwritten by the next fetch (see
      // alreadyFlown below) or the app closes. Only the "start a new plan" side resets.
      props.onDispatchedOfpIdChange(ofp.ofpId)
      // The plan shown is now the flight's: matched to the aircraft flying it, for the logo beside its flight number once the choice
      // below is cleared (flight-447-notes step 3), as a restored flight's plan is.
      props.onOfpChange({ ...ofp, matchedAircraftId: selectedAircraftId })
      picked.current = false
      setSelectedAircraftId(null)
      form.reset()
      props.onPlanned?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const metarAirports = ofp
    ? { depIcao: ofp.depIcao, arrIcao: ofp.arrIcao, altnIcao: ofp.altnIcao }
    : { depIcao: form.depIcao || null, arrIcao: form.destIcao || null, altnIcao: null }
  const alreadyFlown = ofp != null && ofp.ofpId === props.dispatchedOfpId

  return (
    <div className="@container flex flex-col gap-6">
      <h1 className="sr-only">{t('dispatchView.title')}</h1>

      {/* As on the canvas (r7-full-dispatch): the plan form and procedures on the left, the weather above the fetched plan on the right.
          Below the app's wrap width (about 48 rem) the two columns dissolve into one in the phone's order: Plan a flight, Weather, the plan,
          Procedures. */}
      <div className="flex flex-col gap-5 @3xl:flex-row @3xl:items-start">
        <div className="contents @3xl:flex @3xl:min-w-72 @3xl:flex-[1_1_0] @3xl:flex-col @3xl:gap-5">
          <div className="order-1 min-w-0">
            <PlanFlightCard
              form={form}
              aircraft={aircraft}
              lastParked={lastParked}
              generationAvailable={generationAvailable}
              fetching={fetching}
              generating={generating}
              saving={saving}
              onChooseAircraft={handlePlanAircraftChange}
              onFetch={handleFetch}
              onGenerate={handleGenerate}
              onOpenSimBrief={handleOpenSimBrief}
              onAdvanced={() => setAdvancedOpen(true)}
            />
          </div>

          {ofp && (
            <div className="order-4 min-w-0">
              <Card className="[--card-spacing:--spacing(5)]">
                <CardContent className="flex flex-col gap-3">
                  <h2
                    className={`m-0 font-display text-[17px] font-bold tracking-[-0.01em] ${PANEL_OPENER_CLASS}`}
                  >
                    {t('dispatchView.procedures')}
                  </h2>
                  <NavdataCycleNote planAirac={ofp.airac} />
                  <ProcedureSelector
                    airports={ofp}
                    selection={props.selection}
                    onSelectionChange={props.onSelectionChange}
                  />
                </CardContent>
              </Card>
            </div>
          )}
        </div>

        <div className="contents @3xl:flex @3xl:min-w-72 @3xl:flex-[1.15_1_0] @3xl:flex-col @3xl:gap-5">
          <div className="order-2 min-w-0">
            <MetarPanel
              depIcao={metarAirports.depIcao}
              arrIcao={metarAirports.arrIcao}
              altnIcao={metarAirports.altnIcao}
              windSpeedUnit={props.windSpeedUnit}
            />
          </div>

          {ofp && (
            <div className="order-3 min-w-0">
              <OfpCard
                ofp={ofp}
                aircraft={aircraft}
                lastParked={lastParked}
                weightUnit={props.weightUnit}
                altitudeUnit={props.altitudeUnit}
                alreadyFlown={alreadyFlown}
                saving={saving}
                replacing={fetching || generating}
                airframeCapture={airframeCapture}
                selectedAircraftId={selectedAircraftId}
                onSelectAircraft={(id) => {
                  if (id !== props.scheduled?.flight.aircraftId) props.clearScheduled?.()
                  picked.current = id != null
                  uiMemory().dispatchAircraft =
                    ofp && id != null ? { ofpId: ofp.ofpId, aircraftId: id } : null
                  setSelectedAircraftId(id)
                }}
                onViewOfpPdf={handleViewOfpPdf}
                onSaveAirframe={handleSaveAirframe}
                onFly={handleFlyClick}
                onDiscard={handleDiscardPlan}
              />
            </div>
          )}
        </div>
      </div>

      {confirmDialog}

      <DispatchAdvancedDialog
        open={advancedOpen}
        onOpenChange={setAdvancedOpen}
        options={form.dispatchOptions}
        onOptionsChange={form.setDispatchOptions}
        flights={pastFlights}
      />
    </div>
  )
}
