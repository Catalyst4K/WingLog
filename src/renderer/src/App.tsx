/** The app shell: the tabs, the settings they share, and the app-wide banners and dialogs. */

import { useAirborne, useTelemetry, type TelemetryStore } from './app/telemetry-store'
import { FlightTimesContext } from './app/flight-times-context'
import { Suspense, useEffect } from 'react'
import type { AppPage as AppPageId } from '@shared/ipc'
import { SetupDialog } from './SetupDialog'
import { UpdateBanner } from './UpdateBanner'
import { CloseConfirm } from './CloseConfirm'
import { StorageBanner } from './StorageBanner'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs } from '@/components/ui/tabs'
import { Toaster } from '@/components/ui/sonner'
import { HomeView } from './home/HomeView'
import { asyncHandler, runAsync } from './report-error'
import { AppHeader } from './app/AppHeader'
import { AtcClearanceDialog, ImportantGsxMenuDialog, OrphanedFlightDialog } from './app/AppDialogs'
import { AtcClearanceBackupContext } from './app/atc-clearance-backup-context'
import {
  ATC_CLEARANCE_POPUP_MS,
  useAtcClearancePrompt,
  useFirstLaunchSetup,
  useFlightPlan,
  useImportantGsxMenu,
  useNavigation,
  useOrphanedFlight,
  useSimConnection,
  type FlightPlan,
  type Navigation
} from './app/use-app-state'
import { lazyView } from './app/lazy-view'
import { ErrorBoundary } from './ErrorBoundary'
import { SkyGround } from './sky/SkyGround'
import { cn } from '@/lib/utils'
import { PADDED_PAGE_CLASS } from './components/PaddedPage'
import { useDisplaySettings, type DisplaySettings } from './app/use-display-settings'

// Home is the default/first tab, so it's the one view kept eager — every other tab is
// lazy so its JS (and, for Track/Logbook, the maplibre-gl and recharts they pull in —
// together the two heaviest dependencies in the app) doesn't get parsed and evaluated
// until the user actually visits it. docs/decisions.md, memory-usage entry.
const loadScheduleView = () => import('./ScheduleView').then((m) => ({ default: m.ScheduleView }))
const scheduleView = lazyView(loadScheduleView)
const ScheduleView = scheduleView.View
const loadFleetView = () => import('./FleetView').then((m) => ({ default: m.FleetView }))
const loadDispatchView = () => import('./DispatchView').then((m) => ({ default: m.DispatchView }))
const loadTrackView = () => import('./TrackView').then((m) => ({ default: m.TrackView }))
const loadGsxRemoteView = () => import('./GsxRemoteView').then((m) => ({ default: m.GsxRemoteView }))
const loadBeyondAtcView = () => import('./BeyondAtcView').then((m) => ({ default: m.BeyondAtcView }))
const loadLogbookView = () => import('./LogbookView').then((m) => ({ default: m.LogbookView }))
const loadSettingsView = () => import('./SettingsView').then((m) => ({ default: m.SettingsView }))
const fleetView = lazyView(loadFleetView)
const dispatchView = lazyView(loadDispatchView)
const trackView = lazyView(loadTrackView)
const gsxRemoteView = lazyView(loadGsxRemoteView)
const beyondAtcView = lazyView(loadBeyondAtcView)
const logbookView = lazyView(loadLogbookView)
const settingsView = lazyView(loadSettingsView)
const FleetView = fleetView.View
const DispatchView = dispatchView.View
const TrackView = trackView.View
const GsxRemoteView = gsxRemoteView.View
const BeyondAtcView = beyondAtcView.View
const LogbookView = logbookView.View
const SettingsView = settingsView.View

/** Pages that provide their own framing or scroll area. */
const SELF_FRAMED_PAGES: ReadonlySet<AppPageId> = new Set<AppPageId>([
  'home',
  'fleet',
  'schedule',
  'track',
  'logbook',
  'settings'
])

/**
 * Suspense's fallback for a lazy view's first render (docs/plans/navigation-tab-
 * behaviour.md) — belt-and-braces alongside the idle prefetch below, not the primary fix:
 * prefetching makes the cold-click delay go away, this just means a slow one (prefetch
 * hadn't finished yet) shows the page frame rather than nothing at all.
 *
 * @param props Whether it pads itself (on a globe page).
 * @param props.padded True on a globe page.
 * @returns The element.
 */
function PageSkeleton(props: { padded: boolean }): React.JSX.Element {
  return (
    // A globe page's frame is full-bleed, so the skeleton brings the padding the other pages' frame gives it.
    <div className={cn('flex flex-col gap-4', props.padded && PADDED_PAGE_CLASS)}>
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  )
}

/**
 * Prefetches every lazy view's chunk once the app is idle after first paint, so by the
 * time a tab is actually clicked its module is already in memory and `lazy` resolves
 * synchronously — this is what actually removes the first-visit delay (docs/plans/
 * navigation-tab-behaviour.md), the Suspense fallback is just the safety net for
 * whatever's still mid-fetch on a very cold click. requestIdleCallback isn't in every
 * browser but always is in Electron/Chromium; the setTimeout fallback costs nothing.
 */
function usePrefetchViews(): void {
  useEffect(() => {
    const idle: (cb: () => void) => number =
      typeof window.requestIdleCallback === 'function'
        ? window.requestIdleCallback
        : (cb) => window.setTimeout(cb, 1)
    const cancelIdle: (handle: number) => void =
      typeof window.cancelIdleCallback === 'function' ? window.cancelIdleCallback : window.clearTimeout
    const handle = idle(() => {
      runAsync('preload Schedule view', scheduleView.preload())
      runAsync('preload Fleet view', fleetView.preload())
      runAsync('preload Dispatch view', dispatchView.preload())
      runAsync('preload Track view', trackView.preload())
      runAsync('preload GsxRemote view', gsxRemoteView.preload())
      runAsync('preload BeyondAtc view', beyondAtcView.preload())
      runAsync('preload Logbook view', logbookView.preload())
      runAsync('preload Settings view', settingsView.preload())
    })
    return () => cancelIdle(handle)
  }, [])
}

/**
 * The display settings' values and change handlers in the shape both SettingsView and
 * SetupDialog take, each handler reporting its own failure.
 *
 * @param settings The display settings.
 * @returns The props.
 */
function displaySettingsProps(
  settings: DisplaySettings
): Omit<React.ComponentProps<typeof SetupDialog>, 'open' | 'onClose' | 'onConnect'> {
  return {
    weightUnit: settings.weightUnit,
    onWeightUnitChange: asyncHandler('App handleWeightUnitChange', settings.onWeightUnitChange),
    altitudeUnit: settings.altitudeUnit,
    onAltitudeUnitChange: asyncHandler('App handleAltitudeUnitChange', settings.onAltitudeUnitChange),
    windSpeedUnit: settings.windSpeedUnit,
    onWindSpeedUnitChange: asyncHandler('App handleWindSpeedUnitChange', settings.onWindSpeedUnitChange),
    landingDistanceUnit: settings.landingDistanceUnit,
    onLandingDistanceUnitChange: asyncHandler(
      'App handleLandingDistanceUnitChange',
      settings.onLandingDistanceUnitChange
    ),
    flightTimes: settings.flightTimes,
    onFlightTimesChange: asyncHandler('App handleFlightTimesChange', settings.onFlightTimesChange),
    mapLanguage: settings.mapLanguage,
    onMapLanguageChange: asyncHandler('App handleMapLanguageChange', settings.onMapLanguageChange),
    appLanguage: settings.appLanguage,
    onAppLanguageChange: asyncHandler('App handleAppLanguageChange', settings.onAppLanguageChange),
    onGsxRemoteEnabledChange: settings.setGsxRemoteEnabled,
    onBeyondAtcEnabledChange: settings.setBeyondAtcEnabled
  }
}

/**
 * The page for the current tab. Home renders straight away; the lazy views wait in Suspense.
 *
 * @param props The navigation state, display settings, flight plan, live telemetry, and the
 *   handler that reopens first-launch setup.
 * @returns The element.
 */
function CurrentPage(props: {
  nav: Navigation
  settings: DisplaySettings
  plan: FlightPlan
  telemetry: TelemetryStore
  onRunSetup: () => void
}): React.JSX.Element {
  const { nav, settings, plan } = props
  const page = nav.effectivePage
  return (
    <>
      {page === 'home' && (
        <HomeView
          onOpenSchedule={() => nav.setPage('schedule')}
          onOpenTrack={() => nav.setPage('track')}
          onOpenDispatch={() => nav.setPage('dispatch')}
          hasDraft={plan.hasDraft}
          onPlanRoute={(route) => {
            plan.startDraft({ route })
            nav.setPage('dispatch')
          }}
          onOpenFlight={(flightId) => nav.openFlightInLogbook(flightId, null)}
          onOpenStats={nav.openLogbookStats}
          onConnect={nav.openConnect}
        />
      )}
      <Suspense fallback={<PageSkeleton padded={SELF_FRAMED_PAGES.has(page)} />}>
        {page === 'fleet' && (
          <FleetView
            onOpenFlightInLogbook={nav.openFlightInLogbook}
            initialAircraftId={nav.pendingFleetAircraftId}
            onInitialAircraftConsumed={nav.clearPendingFleetAircraftId}
            resetSignal={nav.fleetResetSignal}
            onConnect={nav.openConnect}
          />
        )}
        {page === 'schedule' && (
          <ScheduleView
            hasPlan={plan.hasDraft}
            dispatchPlan={plan.unflownOfp}
            onDispatch={() => nav.setPage('dispatch')}
            onTrack={() => nav.setPage('track')}
            onFly={(scheduled) => {
              plan.startDraft({ scheduled })
              nav.setPage('dispatch')
            }}
          />
        )}
        {page === 'dispatch' && (
          <DispatchView
            scheduled={plan.scheduled}
            clearScheduled={() => plan.setScheduled(null)}
            draftRoute={plan.draftRoute}
            onDraftRouteTaken={plan.clearDraftRoute}
            weightUnit={settings.weightUnit}
            altitudeUnit={settings.altitudeUnit}
            windSpeedUnit={settings.windSpeedUnit}
            onPlanned={() => nav.setPage('track')}
            ofp={plan.dispatchOfp}
            onOfpChange={plan.onDispatchOfpChange}
            onDiscardPlan={plan.onDiscardPlan}
            dispatchedOfpId={plan.dispatchedOfpId}
            onDispatchedOfpIdChange={plan.setDispatchedOfpId}
            selection={plan.procedureSelection}
            onSelectionChange={plan.setProcedureSelection}
          />
        )}
        {page === 'track' && (
          <LiveTrackView
            altitudeUnit={settings.altitudeUnit}
            windSpeedUnit={settings.windSpeedUnit}
            previewOfp={plan.dispatchOfp}
            telemetry={props.telemetry}
            mapLanguage={settings.mapLanguage}
            selection={plan.flightSelection}
            onSelectionChange={plan.setFlightSelection}
            draft={
              plan.unflownOfp
                ? { selection: plan.procedureSelection, onSelectionChange: plan.setProcedureSelection }
                : undefined
            }
            onFlightEnded={plan.onFlightEnded}
            onOpenDispatch={() => nav.setPage('dispatch')}
          />
        )}
        {page === 'gsx' && <GsxRemoteView />}
        {page === 'beyondatc' && <BeyondAtcView />}
        {page === 'logbook' && (
          <LogbookView
            weightUnit={settings.weightUnit}
            landingDistanceUnit={settings.landingDistanceUnit}
            mapLanguage={settings.mapLanguage}
            initialFlightId={nav.pendingLogbookFlight?.flightId ?? null}
            initialFlightOriginAircraftId={nav.pendingLogbookFlight?.fromAircraftId ?? null}
            onInitialFlightConsumed={nav.clearPendingLogbookFlight}
            initialTab={nav.pendingLogbookTab}
            onInitialTabConsumed={nav.clearPendingLogbookTab}
            onBackToAircraft={nav.openFleetAircraft}
            resetSignal={nav.logbookResetSignal}
            onConnect={nav.openConnect}
          />
        )}
        {page === 'settings' && (
          <SettingsView
            {...displaySettingsProps(settings)}
            theme={settings.theme}
            onThemeChange={asyncHandler('App handleThemeChange', settings.onThemeChange)}
            background={settings.background}
            onBackgroundChange={asyncHandler('App handleBackgroundChange', settings.onBackgroundChange)}
            onRunSetup={props.onRunSetup}
            resetSignal={nav.settingsResetSignal}
            openConnect={nav.openConnectOnStart}
            onOpenConnectConsumed={nav.clearOpenConnectOnStart}
          />
        )}
      </Suspense>
    </>
  )
}

/**
 * Track, the one page that shows telemetry: it alone is drawn again with each sample.
 *
 * @param props TrackView's props, with the store in place of the sample.
 * @returns The element.
 */
function LiveTrackView({
  telemetry,
  ...props
}: Omit<React.ComponentProps<typeof TrackView>, 'telemetry'> & {
  telemetry: TelemetryStore
}): React.JSX.Element {
  return <TrackView {...props} telemetry={useTelemetry(telemetry)} />
}

/**
 * The app.
 *
 * @returns The element.
 */
export default function App(): React.JSX.Element {
  const settings = useDisplaySettings()
  const plan = useFlightPlan()
  const nav = useNavigation(settings.gsxRemoteEnabled, settings.beyondAtcEnabled)
  const orphaned = useOrphanedFlight(
    plan,
    () => nav.setPage('track'),
    () => nav.leaveStartTrack()
  )
  // Accepting a clearance changes the choice like any other change: sent to the main process, which tells every screen.
  const atcClearance = useAtcClearancePrompt(
    plan.liveSelection,
    plan.setLiveSelection,
    ATC_CLEARANCE_POPUP_MS,
    plan.selectionRead
  )
  const clearanceBackup =
    atcClearance.pending && !atcClearance.popupOpen
      ? {
          clearance: atcClearance.pending,
          selection: plan.liveSelection,
          onAccept: atcClearance.onAccept,
          onDismiss: atcClearance.onDismiss
        }
      : null
  usePrefetchViews()
  const { setupOpen, setSetupOpen } = useFirstLaunchSetup()
  const gsxMenu = useImportantGsxMenu(nav.effectivePage === 'gsx')
  const { simStatus, telemetry } = useSimConnection()
  const airborne = useAirborne(telemetry)

  return (
    <FlightTimesContext.Provider value={settings.flightTimes}>
      <SkyGround background={settings.background} dark={settings.dark}>
        {/* Closing during a flight waits for this one's answer. */}
        <ErrorBoundary name="close-question" quiet>
          <CloseConfirm />
        </ErrorBoundary>
        <Tabs
          value={nav.effectivePage}
          onValueChange={(value) => nav.setPage(value as AppPageId)}
          className="min-h-0 flex-1 gap-0"
        >
          <AppHeader
            gsxRemoteEnabled={settings.gsxRemoteEnabled}
            beyondAtcEnabled={settings.beyondAtcEnabled}
            onTabClick={nav.goToTab}
            current={nav.effectivePage}
            simStatus={simStatus}
          />
          {/* Under the header, which is the window's title bar: above it they would sit under the window's buttons. */}
          <ErrorBoundary name="banners" quiet>
            <StorageBanner />
            <UpdateBanner airborne={airborne} />
          </ErrorBoundary>

          {/* min-h-0 overrides the flex-item default of min-height:auto — without it, a
              tall page (e.g. Logbook's full flight list) forces this div past its 100vh
              budget instead of clipping to it, and the whole document scrolls (dragging
              the header above away with it) instead of just this div
              (flight-test-findings-2026-09-06.md #7 — confirmed live: the outer <main> was
              measurably taller than the viewport, not this div). */}
          {/* Map views can fill this frame. Settings provides its own padded scroll area so it can reset it on category changes. */}
          <div
            className={
              SELF_FRAMED_PAGES.has(nav.effectivePage)
                ? 'relative min-h-0 flex-1 overflow-hidden'
                : `flex-1 ${PADDED_PAGE_CLASS}`
            }
          >
            <ErrorBoundary name={nav.effectivePage} resetKey={nav.effectivePage}>
              <AtcClearanceBackupContext.Provider value={clearanceBackup}>
                <CurrentPage
                  nav={nav}
                  settings={settings}
                  plan={plan}
                  telemetry={telemetry}
                  onRunSetup={() => setSetupOpen(true)}
                />
              </AtcClearanceBackupContext.Provider>
            </ErrorBoundary>
          </div>
        </Tabs>
        <Toaster />
        {/* An error in a dialog must not take the pages with it. */}
        <ErrorBoundary name="dialogs" quiet>
          <SetupDialog
            open={setupOpen}
            onClose={() => setSetupOpen(false)}
            onConnect={nav.openConnect}
            {...displaySettingsProps(settings)}
          />

          <OrphanedFlightDialog
            flight={orphaned.orphanedFlight}
            onClose={orphaned.onClose}
            onResume={orphaned.onResume}
            onDiscard={orphaned.onDiscard}
          />
          <ImportantGsxMenuDialog menu={gsxMenu.menu} open={gsxMenu.open} onDismiss={gsxMenu.onDismiss} />
          <AtcClearanceDialog
            clearance={atcClearance.popupOpen ? atcClearance.pending : null}
            selection={plan.liveSelection}
            onAccept={atcClearance.onAccept}
            onDismiss={atcClearance.onDismiss}
          />
        </ErrorBoundary>
      </SkyGround>
    </FlightTimesContext.Provider>
  )
}
