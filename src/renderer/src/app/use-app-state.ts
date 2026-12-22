/**
 * The app shell's state, one hook per concern: the dispatched flight plan,
 * an unfinished flight from a previous run, BeyondATC clearances, GSX's important menus,
 * navigation between tabs, the sim connection, and first-launch setup. The display settings
 * are in use-display-settings.ts.
 */

import { createTelemetryStore, type TelemetryStore } from './telemetry-store'
import { winglogApi } from '../data/winglog-api'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  AppPage,
  ScheduleDispatch,
  DispatchOfp,
  Flight,
  ProcedureSelection,
  SimConnectionStatus
} from '@shared/ipc'
import i18n from '../i18n'
import type { LogbookTab } from '../logbook/logbook-tabs'
import {
  emptyProcedureSelection,
  seedProcedureSelectionFromOfp,
  selectionFromFlight
} from '@shared/procedure-selection'
import { reportError, runAsync } from '../report-error'
import { useDataChanged } from './use-data-changed'
import { ATC_CLEARANCE_POPUP_MS, useAtcClearancePrompt, useImportantGsxMenu } from './use-prompts'

/** The two airports of a suggested flight. */
export interface DraftRoute {
  depIcao: string
  arrIcao: string
}

/** What a plan can start from: a flight on the Schedule, or a route suggested on Home. */
type Draft = { scheduled: ScheduleDispatch } | { route: DraftRoute }

/** The dispatched OFP and procedure selection Dispatch and Track share, and their handlers. */
export interface FlightPlan {
  /** True while Dispatch holds something of the pilot's a new draft would replace: a plan not yet flown, or a scheduled flight. */
  hasDraft: boolean
  /** The SimBrief plan Dispatch holds and hasn't flown, when that is what it holds. */
  unflownOfp: DispatchOfp | null
  /** Starts a plan from a scheduled flight or a route suggested on Home, replacing the draft. A flight in progress keeps its own plan. */
  startDraft: (draft: Draft) => void
  /** The suggested route Dispatch opens with. */
  draftRoute: DraftRoute | null
  clearDraftRoute: () => void
  scheduled: ScheduleDispatch | null
  setScheduled: (value: ScheduleDispatch | null) => void
  dispatchOfp: DispatchOfp | null
  /** The ofpId of the OFP that's already been turned into a flight. */
  dispatchedOfpId: string | null
  setDispatchedOfpId: (ofpId: string | null) => void
  procedureSelection: ProcedureSelection
  /** Whether the choice held for the flight has been asked for and answered: until then `procedureSelection` is only the empty start. */
  selectionRead: boolean
  /** The saved flight's own choice. It differs from `procedureSelection` only while a plan for another leg is drafted. */
  flightSelection: ProcedureSelection
  setFlightSelection: (action: React.SetStateAction<ProcedureSelection>) => void
  /** The choice an ATC clearance changes: the flight's, or the plan's while nothing has been flown. */
  liveSelection: ProcedureSelection
  setLiveSelection: (action: React.SetStateAction<ProcedureSelection>) => void
  /** Changes the choice. For a flight that has been saved it is also sent to the main process, which holds the choice and tells every
   *  screen; for a plan not yet saved as a flight (Dispatch's) it stays here until Fly saves it. */
  setProcedureSelection: (action: React.SetStateAction<ProcedureSelection>) => void
  /** Sets the OFP, re-seeding the selection when it's a different one. */
  onDispatchOfpChange: (ofp: DispatchOfp | null) => void
  /** Clears Dispatch's view once a flight stops being current. */
  onFlightEnded: () => void
  /** Discard plan, offered on a plan not yet flown: it goes, and the plan of a flight going meanwhile is shown again. */
  onDiscardPlan: () => void
}

/**
 * Ends the flight shown when it completes by itself (shutdown detection). That can happen while the user is on any tab, not just Track —
 * TrackView's own onTrackingPoint subscription only exists while it's mounted, so relying on that alone left Dispatch showing a finished
 * flight's OFP/route indefinitely whenever Track wasn't open at the moment shutdown fired. Subscribed once, at the top level, so it fires
 * no matter what's currently on screen.
 *
 * @param onFlightEnded Clears what is shown of the flight.
 * @returns The latest `onFlightEnded`, for other subscriptions made once: none of them may call one from an earlier render.
 */
function useEndsOnShutdown(onFlightEnded: () => void): React.RefObject<() => void> {
  // Kept in sync with the latest closure on every render (same pattern as TrackView's own onFlightEndedRef).
  const latest = useRef(onFlightEnded)
  useEffect(() => {
    latest.current = onFlightEnded
  })
  useEffect(() => {
    return winglogApi().onTrackingPoint((point) => {
      if (point.phase === 'shutdown') latest.current()
    })
  }, [])
  return latest
}

/**
 * Follows the procedure choice the main process holds: the one held now, for a window that opens after it was last announced (a
 * restart, or a flight chosen on a phone), then each announcement.
 *
 * @param follow Takes a choice; the latest one is called, so it may close over current state.
 * @returns Whether the choice held has been asked for and answered.
 */
function useHeldChoice(follow: (held: ProcedureSelection | null) => void): boolean {
  const [read, setRead] = useState(false)
  const latest = useRef(follow)
  useEffect(() => {
    latest.current = follow
  })
  useEffect(() => {
    const take = (held: ProcedureSelection | null): void => latest.current(held)
    runAsync(
      'App trackingGetProcedureSelection',
      winglogApi()
        .trackingGetProcedureSelection()
        .then(take)
        .finally(() => setRead(true))
    )
    return winglogApi().onProcedureSelection(take)
  }, [])
  return read
}

/**
 * What Dispatch's form opens with: one of the two at most.
 *
 * @returns The scheduled flight or the suggested route, and what sets and clears them.
 */
function useDraft(): Pick<FlightPlan, 'scheduled' | 'setScheduled' | 'draftRoute' | 'clearDraftRoute'> & {
  openDraft: (draft: Draft) => void
} {
  const [scheduled, setScheduled] = useState<ScheduleDispatch | null>(null)
  const [draftRoute, setDraftRoute] = useState<DraftRoute | null>(null)
  return {
    scheduled,
    setScheduled,
    draftRoute,
    clearDraftRoute: () => setDraftRoute(null),
    openDraft: (draft) => {
      setScheduled('scheduled' in draft ? draft.scheduled : null)
      setDraftRoute('route' in draft ? draft.route : null)
    }
  }
}

/**
 * One procedure choice, with a ref that has the latest for changes arriving in the same moment and for listeners made once.
 *
 * @returns The choice, the ref, and what sets both.
 */
function useSelection(): [
  ProcedureSelection,
  React.RefObject<ProcedureSelection>,
  (next: ProcedureSelection) => void
] {
  const [selection, setSelection] = useState<ProcedureSelection>(emptyProcedureSelection())
  const ref = useRef(selection)
  const apply = useCallback((next: ProcedureSelection): void => {
    ref.current = next
    setSelection(next)
  }, [])
  return [selection, ref, apply]
}

/**
 * The procedure choices, lifted here (not local to either view) so Dispatch and Track always agree. There are two, as a plan for the next
 * leg can be fetched while a flight is being flown:
 * - the flight's, for a flight that has been saved: the main process holds it (winglog-backend's
 *   docs/plans/taxi-and-second-screen-robustness.md, stage 4), changes are sent there and its copy comes back, so the PC window, a phone
 *   and a restart agree;
 * - the draft's, for a plan not yet saved as a flight (a fetched OFP, before Fly): only here.
 *
 * Whether there is a flight at all is the main process's to say (it sends a choice for the flight it shows, and null when it shows none), as
 * this window has no plan of its own for a free flight, or for one the sim PC started while a plan was drafted here.
 *
 * @param unsaved Whether Dispatch shows a plan not yet saved as a flight.
 * @returns Both choices, and what changes them.
 */
function useProcedureChoices(unsaved: boolean) {
  const [flightSelection, flightRef, applyFlight] = useSelection()
  const [draftSelection, draftRef, applyDraft] = useSelection()
  const [hasFlight, setHasFlight] = useState(false)

  // A choice announced or answered by the main process. Null keeps what is shown: the flight's plan goes, when it goes, by itself.
  const follow = useCallback(
    (announced: ProcedureSelection | null): void => {
      setHasFlight(announced !== null)
      if (announced && JSON.stringify(flightRef.current) !== JSON.stringify(announced)) applyFlight(announced)
    },
    [flightRef, applyFlight]
  )

  // Asks the main process for the choice it holds now.
  const readHeld = (): void =>
    runAsync('App trackingGetProcedureSelection', winglogApi().trackingGetProcedureSelection().then(follow))

  const setFlightSelection = (action: React.SetStateAction<ProcedureSelection>): void => {
    const next = typeof action === 'function' ? action(flightRef.current) : action
    if (JSON.stringify(next) === JSON.stringify(flightRef.current)) return
    const previous = flightRef.current
    applyFlight(next)
    winglogApi()
      .trackingSetProcedureSelection(next)
      .catch((error: unknown) => {
        reportError('App trackingSetProcedureSelection', error)
        // Said to the pilot too: a client's choice the sim PC left out (it shows another flight now) arrives here in their language.
        toast.error(error instanceof Error ? error.message : String(error))
        // Nobody heard it (a client whose link to the sim PC is down): show the choice that is really held, unless a newer one was made since.
        if (JSON.stringify(flightRef.current) === JSON.stringify(next)) applyFlight(previous)
      })
  }

  // Changes the choice of the plan Dispatch shows.
  const setProcedureSelection = (action: React.SetStateAction<ProcedureSelection>): void => {
    if (!unsaved) return setFlightSelection(action)
    applyDraft(typeof action === 'function' ? action(draftRef.current) : action)
  }

  // An ATC clearance is for the flight; while there is none, and a plan is drafted, it is for the plan.
  const forDraft = unsaved && !hasFlight

  return {
    flightSelection,
    applyFlight,
    draftRef,
    applyDraft,
    follow,
    readHeld,
    procedureSelection: unsaved ? draftSelection : flightSelection,
    setProcedureSelection,
    setFlightSelection,
    liveSelection: forDraft ? draftSelection : flightSelection,
    setLiveSelection: forDraft ? setProcedureSelection : setFlightSelection
  }
}

/**
 * The flight plan lifted out of Dispatch and Track: the fetched OFP, which one has been flown,
 * and the live procedure selection. Restored after a restart from the flight in progress, and
 * cleared when tracking auto-completes on whatever tab the user is on.
 *
 * @returns The plan and its handlers.
 */
export function useFlightPlan(): FlightPlan {
  // Lifted out of DispatchView (rather than local state there) for two reasons: Track
  // needs to preview a fetched-but-not-yet-saved OFP, and Dispatch itself needs the OFP
  // to survive switching away to Track and back — Dispatch doubles as a weights/info
  // reference for whatever's currently dispatched, not just a one-shot planning form.
  const { openDraft, ...draft } = useDraft()
  const [dispatchOfp, setDispatchOfp] = useState<DispatchOfp | null>(null)
  // ofpId of the OFP that's already been turned into a flight — lets Dispatch tell "still
  // planning this" from "already flying this, showing it for reference" apart, and that
  // distinction has to survive the same tab-switch-and-back as dispatchOfp itself.
  const [dispatchedOfpId, setDispatchedOfpId] = useState<string | null>(null)
  // A plan not yet turned into a flight: main's copy (an older flight's) must not change its choice or be changed by it.
  const unsaved = dispatchOfp !== null && dispatchedOfpId !== dispatchOfp.ofpId
  const choices = useProcedureChoices(unsaved)
  const { applyFlight, applyDraft, follow, readHeld, setFlightSelection, setProcedureSelection } = choices
  const unsavedRef = useRef(unsaved)
  const shownOfpIdRef = useRef(dispatchOfp?.ofpId ?? null)
  // The flight this window already knows was dispatched, shown or not (a plan not yet flown may be shown over it).
  const dispatchedOfpIdRef = useRef(dispatchedOfpId)
  useEffect(() => {
    unsavedRef.current = unsaved
    shownOfpIdRef.current = dispatchOfp?.ofpId ?? null
    dispatchedOfpIdRef.current = dispatchedOfpId
  })

  // Fly has saved the plan shown as a flight: its choice is the flight's from now on, as the main process then holds it (it may have
  // suggested an approach).
  function onDispatched(ofpId: string | null): void {
    if (ofpId !== null && ofpId === shownOfpIdRef.current && unsavedRef.current) {
      applyFlight(choices.draftRef.current)
      readHeld()
    }
    setDispatchedOfpId(ofpId)
  }

  // Wraps setDispatchOfp so a *new* OFP (a different ofpId, including "cleared to null")
  // always re-seeds the procedure selection from its own SimBrief choice — the previous
  // plan's selection must never leak onto a different one. Re-fetching/re-saving the exact
  // same OFP the user's already been editing (ofpId unchanged) leaves the selection alone,
  // or every dropdown edit would be wiped out from under them.
  function onDispatchOfpChange(ofp: DispatchOfp | null): void {
    // Compared with what is shown now, not what was when this function was made: a fetched plan arrives long after the click, and the
    // flight may have ended meanwhile.
    if ((ofp?.ofpId ?? null) !== shownOfpIdRef.current) {
      applyDraft(ofp ? seedProcedureSelectionFromOfp(ofp.ofpJson) : emptyProcedureSelection())
    }
    shownOfpIdRef.current = ofp?.ofpId ?? null
    setDispatchOfp(ofp)
  }

  // Called whenever a flight stops being current — cancelled, finished manually, or
  // auto-completed via shutdown detection — so Dispatch's own OFP/route reference doesn't
  // go on claiming to reference a flight that's no longer in progress. Passed to TrackView
  // as onFlightEnded for the manual cases (only reachable while Track is actually mounted),
  // and also driven directly below for the auto-detected shutdown case, which must clear
  // this regardless of which tab the user is on when it fires — see the effect below.
  function onFlightEnded(): void {
    // A plan fetched for the next leg and not yet flown is still the pilot's: only the flight that ended is forgotten.
    if (!unsavedRef.current) onDispatchOfpChange(null)
    setDispatchedOfpId(null)
    applyFlight(emptyProcedureSelection())
    // Another planned flight may be the one shown now.
    readHeld()
  }

  const onFlightEndedRef = useEndsOnShutdown(onFlightEnded)

  // Restores Dispatch's own view of whatever flight is currently "in progress" (planned
  // or already active) after a restart — its own dispatchOfp/dispatchedOfpId are
  // renderer-only state that don't survive one, unlike Track's flight list, which reads
  // the DB directly and was never the problem. Uses the raw setters, not
  // onDispatchOfpChange, so this doesn't also re-seed procedureSelection from
  // SimBrief's own choice — selectionFromFlight below already restores whatever was last
  // actually chosen (SimBrief's plan if nothing was ever touched, a live edit otherwise —
  // see handleSaveFlight, which persists props.selection at the moment Fly is pressed).
  // Read again each time another WingLog changes the data behind this window: a sync on a client (a flight dispatched on the sim PC reaches
  // a twin after its window opened) or a twin's command on the sim PC (a Mac cancelling the flight). A plan being drafted here is left alone,
  // and so is the flight this window already dispatched; a flight shown that is no longer in progress is cleared, as this window's own Cancel would.
  const restoreInProgress = (): void => {
    runAsync(
      'App dispatchGetInProgressFlight',
      winglogApi()
        .dispatchGetInProgressFlight()
        .then((result) => {
          if (unsavedRef.current) return
          if (!result) {
            if (shownOfpIdRef.current !== null) onFlightEndedRef.current()
            return
          }
          if (result.ofp.ofpId === dispatchedOfpIdRef.current) return
          dispatchedOfpIdRef.current = result.ofp.ofpId
          setDispatchOfp(result.ofp)
          setDispatchedOfpId(result.ofp.ofpId)
          applyFlight(selectionFromFlight(result.flight))
        })
    )
  }
  useEffect(restoreInProgress, [onFlightEndedRef, applyFlight])
  useDataChanged(restoreInProgress)

  // The procedures can also be chosen on a second screen (a phone on the home network), and the suggested approach is chosen in the main
  // process: it announces each change, so Dispatch and Track here follow it, whichever page is open. An announcement equal to what is
  // already chosen changes nothing, which is what stops the echo of our own changes. It is the flight's: a plan being drafted keeps its own.
  const selectionRead = useHeldChoice(follow)

  function onDiscardPlan(): void {
    draft.setScheduled(null)
    onDispatchOfpChange(null)
    // Forget which flight's plan this window has shown, so that the read below brings it back. The refs are set here too, since the
    // read can answer before the window has rendered again, and it leaves a plan not yet flown alone.
    setDispatchedOfpId(null)
    unsavedRef.current = false
    dispatchedOfpIdRef.current = null
    restoreInProgress()
    // The flight's own row can lag behind the choice held for it (a second computer before its next sync): the held one is the newer.
    readHeld()
  }

  function startDraft(next: Draft): void {
    if (unsaved) onDiscardPlan()
    openDraft(next)
  }

  return {
    ...draft,
    hasDraft: unsaved || draft.scheduled !== null,
    unflownOfp: unsaved ? dispatchOfp : null,
    startDraft,
    dispatchOfp,
    dispatchedOfpId,
    setDispatchedOfpId: onDispatched,
    procedureSelection: choices.procedureSelection,
    flightSelection: choices.flightSelection,
    setFlightSelection,
    liveSelection: choices.liveSelection,
    setLiveSelection: choices.setLiveSelection,
    selectionRead,
    setProcedureSelection,
    onDispatchOfpChange,
    onFlightEnded,
    onDiscardPlan
  }
}

/**
 * The one flight left "in progress" (planned or already active) by a previous process —
 * either a genuine crash/quit mid-track, or just Fly pressed and never followed through
 * (no crash at all, tracking simply never started). Its own DB row (OFP, route,
 * everything Dispatch/Track need) was never at risk either way, only TrackingController's
 * in-memory phase-detection state, which only exists once a flight reaches 'active'.
 * Neither resuming nor continuing is automatic — only the user can judge whether it's
 * still relevant — so this drives a one-time prompt instead, checked once at startup.
 *
 * @param plan The flight plan, which resuming or discarding updates.
 * @param onResumed Called after the flight is resumed, to show Track.
 * @param onDiscarded Called after the flight is discarded: the app opened on Track for it, so it goes back to the first page.
 * @returns The flight (null when there's none or it's been answered), and the prompt's handlers.
 */
export function useOrphanedFlight(
  plan: FlightPlan,
  onResumed: () => void,
  onDiscarded: () => void = () => {}
): {
  orphanedFlight: Flight | null
  onClose: () => void
  onResume: () => Promise<void>
  onDiscard: () => Promise<void>
} {
  const [orphanedFlight, setOrphanedFlight] = useState<Flight | null>(null)
  useEffect(() => {
    runAsync(
      'App trackingGetOrphanedFlight',
      winglogApi().trackingGetOrphanedFlight().then(setOrphanedFlight)
    )
  }, [])

  return {
    orphanedFlight,
    onClose: () => setOrphanedFlight(null),
    onResume: async () => {
      if (!orphanedFlight) return
      await winglogApi().trackingResumeOrphaned(orphanedFlight.id)
      // The flight's own persisted selection (whatever was last chosen before the crash),
      // not a blank one — matches how a completed flight's Logbook map reads its selection
      // back (selectionFromFlight), just resuming instead of reviewing.
      plan.setFlightSelection(selectionFromFlight(orphanedFlight))
      onResumed()
      setOrphanedFlight(null)
    },
    onDiscard: async () => {
      if (!orphanedFlight) return
      await winglogApi().trackingDiscardOrphaned(orphanedFlight.id)
      // The dispatch-hydration effect may have already restored Dispatch's view of this
      // exact flight (it runs independently, before the user gets a chance to answer this
      // prompt) — clear it back out rather than leaving Dispatch showing a "Flying" badge
      // for a flight that's now abandoned.
      if (orphanedFlight.ofpId && orphanedFlight.ofpId === plan.dispatchOfp?.ofpId) {
        plan.onFlightEnded()
      }
      onDiscarded()
      setOrphanedFlight(null)
    }
  }
}

/** Which tab is showing, the cross-tab hand-offs, and the handlers that navigate. */
export interface Navigation {
  /** The tab showing — the chosen one, or Home when the chosen tab has since been hidden. */
  effectivePage: AppPage
  setPage: (page: AppPage) => void
  /** Back to the first page from Track, for a launch that opened on Track for a flight since discarded. */
  leaveStartTrack: () => void
  /** A flight Fleet or Home asked Logbook to open, with the aircraft it came from (null from Home). */
  pendingLogbookFlight: { flightId: number; fromAircraftId: number | null } | null
  clearPendingLogbookFlight: () => void
  /** The Logbook tab Home's totals asked to open (its Stats). */
  pendingLogbookTab: LogbookTab | null
  clearPendingLogbookTab: () => void
  /** An aircraft Logbook's "Back" asked Fleet to open. */
  pendingFleetAircraftId: number | null
  clearPendingFleetAircraftId: () => void
  fleetResetSignal: number
  logbookResetSignal: number
  settingsResetSignal: number
  /**
   * Settings is to open Devices on Connect to a sim PC: set at start when this PC chose "Use another PC's sim" before restarting, and by
   * the end of a client's setup.
   */
  openConnectOnStart: boolean
  clearOpenConnectOnStart: () => void
  openConnect: () => void
  goToTab: (page: AppPage) => void
  openFlightInLogbook: (flightId: number, fromAircraftId: number | null) => void
  /** Opens the Logbook on its Stats tab. */
  openLogbookStats: () => void
  openFleetAircraft: (aircraftId: number) => void
}

/** The page the app opens on (docs home-page.md): Home, unless the main process says a flight is planned or in progress. */
const FIRST_PAGE: AppPage = 'home'

/**
 * Tab navigation, including the Fleet ↔ Logbook hand-offs and the "return to your default
 * view" signal a click on the active tab sends.
 *
 * @param gsxRemoteEnabled Whether the GSX tab exists.
 * @param beyondAtcEnabled Whether the BeyondATC tab exists.
 * @returns The navigation state and handlers.
 */
export function useNavigation(gsxRemoteEnabled: boolean, beyondAtcEnabled: boolean): Navigation {
  const [page, setPage] = useState<AppPage>(FIRST_PAGE)
  // Set when Fleet's per-aircraft flight list navigates to a specific flight's Logbook
  // detail. Lifted here (rather than local to LogbookView) because it has to survive the
  // page switch from Fleet to Logbook that triggers it. Carries the originating aircraft
  // id too, so Logbook's back button can return to that aircraft instead of always
  // landing on Logbook's own list — see openFleetAircraft below for the reverse trip.
  const [pendingLogbookFlight, setPendingLogbookFlight] = useState<{
    flightId: number
    fromAircraftId: number | null
  } | null>(null)
  const [pendingLogbookTab, setPendingLogbookTab] = useState<LogbookTab | null>(null)
  // Mirror of the above for the trip back — set when Logbook's "Back" returns to a
  // specific aircraft rather than the Fleet list.
  const [pendingFleetAircraftId, setPendingFleetAircraftId] = useState<number | null>(null)
  // Bumped to tell an already-mounted view "return to your default view" — a tab click
  // while already on that tab doesn't change `page`, so it doesn't remount the view (which
  // would otherwise reset it for free) or fire Radix's onValueChange at all (docs/plans/
  // navigation-tab-behaviour.md). Only Fleet/Logbook/Settings have a real list -> detail
  // drill-down to reset this way; Dispatch/Track don't get one, see goToTab below.
  const [fleetResetSignal, setFleetResetSignal] = useState(0)
  const [logbookResetSignal, setLogbookResetSignal] = useState(0)
  const [settingsResetSignal, setSettingsResetSignal] = useState(0)
  const [openConnectOnStart, setOpenConnectOnStart] = useState(false)
  // The app opens on Track while a flight is planned or in progress. Asked of the main process, so a page the user has already moved to
  // (or Settings, from a first-run pairing) is never taken from them; a failed question leaves the first page as it is.
  useEffect(() => {
    runAsync(
      'useNavigation appGetStartPage',
      winglogApi()
        .appGetStartPage()
        .then((start) => {
          if (start === 'track') setPage((current) => (current === FIRST_PAGE ? 'track' : current))
        })
    )
  }, [])
  useEffect(() => {
    runAsync(
      'useNavigation appTakeOpenConnectOnStart',
      winglogApi()
        .appTakeOpenConnectOnStart()
        .then((open) => {
          if (!open) return
          setOpenConnectOnStart(true)
          setPage('settings')
        })
    )
  }, [])

  // Disabling the tab you're currently viewing (from Settings, in the same window) shouldn't
  // strand you on a now-hidden page — derived during render rather than an effect calling
  // setPage, per this project's own "don't setState-in-effect what you can compute" rule
  // (winglog-backend's docs/decisions.md, the GSX command-bar SimBrief-loading fix).
  const effectivePage: AppPage =
    (page === 'gsx' && !gsxRemoteEnabled) || (page === 'beyondatc' && !beyondAtcEnabled) ? FIRST_PAGE : page

  /**
   * Always navigates to `targetPage` — including "return to its default view" when
   * already there, which a bare `setPage` can't do (Radix's Tabs only fires
   * `onValueChange` on an actual value change, so clicking the active tab is normally a
   * no-op). Dispatch and Track are deliberate exceptions: their lifted state
   * (`dispatchOfp`/`dispatchedOfpId`, Track's own in-progress tracking) is work in
   * progress, not navigation history — clearing it because the user clicked the tab
   * they're already on would be a data-loss bug wearing a UX fix's clothing.
   *
   * @param targetPage The tab clicked.
   */
  function goToTab(targetPage: AppPage): void {
    if (targetPage !== effectivePage) {
      setPage(targetPage)
      return
    }
    if (targetPage === 'fleet') setFleetResetSignal((n) => n + 1)
    if (targetPage === 'logbook') setLogbookResetSignal((n) => n + 1)
    if (targetPage === 'settings') setSettingsResetSignal((n) => n + 1)
  }

  return {
    effectivePage,
    setPage,
    leaveStartTrack: () => setPage((current) => (current === 'track' ? FIRST_PAGE : current)),
    pendingLogbookFlight,
    clearPendingLogbookFlight: () => setPendingLogbookFlight(null),
    pendingLogbookTab,
    clearPendingLogbookTab: () => setPendingLogbookTab(null),
    pendingFleetAircraftId,
    clearPendingFleetAircraftId: () => setPendingFleetAircraftId(null),
    fleetResetSignal,
    logbookResetSignal,
    settingsResetSignal,
    openConnectOnStart,
    clearOpenConnectOnStart: () => setOpenConnectOnStart(false),
    openConnect: () => {
      setOpenConnectOnStart(true)
      setPage('settings')
    },
    goToTab,
    openFlightInLogbook: (flightId, fromAircraftId) => {
      setPendingLogbookFlight({ flightId, fromAircraftId })
      setPage('logbook')
    },
    openLogbookStats: () => {
      setPendingLogbookTab('stats')
      setPage('logbook')
    },
    openFleetAircraft: (aircraftId) => {
      setPendingFleetAircraftId(aircraftId)
      setPage('fleet')
    }
  }
}

/**
 * The sim connection's status and its latest telemetry.
 *
 * @returns The status, and the store the telemetry is kept in (empty while not connected).
 */
export function useSimConnection(): { simStatus: SimConnectionStatus; telemetry: TelemetryStore } {
  const [simStatus, setSimStatus] = useState<SimConnectionStatus>({ state: 'disconnected' })
  const [telemetry] = useState(createTelemetryStore)
  useEffect(() => {
    // Pull current status in case the initial connect (main process starts it immediately
    // on app launch) already resolved before this component mounted — the push channel
    // below only delivers *future* changes, Electron doesn't replay missed IPC sends.
    runAsync('App getSimConnectionStatus', winglogApi().getSimConnectionStatus().then(setSimStatus))
    const unsubscribeStatus = winglogApi().onSimConnectionStatus((status) => {
      setSimStatus(status)
      // The sim stopped sending updates — clear the last-known values rather than
      // leaving them frozen on screen (e.g. Track's map overlay) looking current.
      if (status.state !== 'connected') telemetry.set(null)
    })
    const unsubscribeTelemetry = winglogApi().onSimTelemetry((sample) => telemetry.set(sample))
    return () => {
      unsubscribeStatus()
      unsubscribeTelemetry()
    }
  }, [telemetry])
  return { simStatus, telemetry }
}

/**
 * First-launch setup (winglog-backend's docs/plans/first-launch-setup.md): shown to a new
 * install; someone upgrading with a fleet or logbook gets a one-off "what's new" instead.
 * Also reports, once, whether GSX was found on the app's first-ever launch.
 *
 * @returns Whether the setup dialog is open, and its setter.
 */
export function useFirstLaunchSetup(): { setupOpen: boolean; setSetupOpen: (open: boolean) => void } {
  const [setupOpen, setSetupOpen] = useState(false)
  useEffect(() => {
    runAsync(
      'App setupGetState',
      winglogApi()
        .setupGetState()
        .then(async (setup) => {
          if (setup.show) setSetupOpen(true)
          if (setup.whatsNew)
            toast.info(i18n.t('app.whatsNewTitle'), {
              description: i18n.t('app.whatsNewBody'),
              duration: 15_000
            })
          // A no-op (returns null) on every launch after the app's actual first-ever one —
          // see settingsCheckGsxFirstLaunch's doc comment.
          const result = await winglogApi().settingsCheckGsxFirstLaunch()
          // The setup's add-ons step shows what this found, so no separate toast on top of it.
          if (!result || setup.show) return
          // i18n.t directly, not the hook's t — this only runs once at mount (checking a
          // one-time flag), so it must not depend on a value that changes on every language
          // switch just to satisfy the exhaustive-deps rule.
          if (result.found) {
            toast.success(i18n.t('app.gsxFirstLaunch.found'))
          } else {
            toast.info(i18n.t('app.gsxFirstLaunch.notFound'))
          }
        })
    )
  }, [])
  return { setupOpen, setSetupOpen }
}

export { ATC_CLEARANCE_POPUP_MS, useAtcClearancePrompt, useImportantGsxMenu }
