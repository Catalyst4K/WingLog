/**
 * WingLog's main process: the composition root (coding-standards.md §5). It opens the database,
 * creates the window, LiveHub, the sim connection and the long-lived services, and hands each
 * area's IPC to its `register<Area>Handlers` module in src/main/ipc/. Behaviour lives in those
 * modules and the services, not here.
 */
import { runLogged } from './logging/run-logged'
import { onQuit, onQuitRequested } from './logging/on-quit'
import { backfillAircraftPhotos } from './aircraft-lookup/photo-backfill'
import { planespottersUserAgent } from './aircraft-lookup/planespotters-client'
import { join } from 'node:path'
import { canHostApp } from './e2e-sim-pc'
import { canShowTray, currentPlatform, quitsWhenAllWindowsClose } from './platform/platform'
import { appCapabilities, type AppCapabilities } from '@shared/run-mode'
import { registerInertHandlers, trackHandledChannels } from './client-mode'
import { registerRunModeHandlers } from './ipc/run-mode-handlers'
import { E2E_NO_RELAUNCH_ENV, shouldRelaunch } from './e2e-relaunch'
import { startHostServices } from './host-services'
import { startClientServices } from './client-services'
import { flightMirrorFor } from './host-link/flight-mirror'
import { FlightRelay } from './host-link/flight-relay'
import { flightControl as makeFlightControl, type FlightControl } from './lan/twin-flight'
import { CloseGuard, flightHoldsClose } from './window/CloseGuard'
import { tellWindowOfFlights } from './window/data-changed'
import { keepWindowWhenClosed } from './window/WindowKeeper'
import { CloseQuestion } from './window/CloseQuestion'
import { registerWindowHandlers } from './ipc/window-handlers'
import { TrayController } from './window/TrayController'
import { createElectronTray } from './window/electron-tray'
import { appIconPath } from './window/app-icon-path'
import { setApplicationMenu } from './window/electron-app-menu'
import { keepWindowLocal, loadOwnFilesOnly } from './window/external-links'
import { upgradeFailure } from './upgrade-failure'
import { backUpAtLaunch, UpdateDeclinedError } from './launch-backup'
import { isSystemDark, keepAppIconsInStep } from './window/electron-app-icons'
import { E2E_DISPLAY_ENV, E2E_WINDOW_ENV, chooseDisplay, windowShow } from './e2e-window'
import { app, autoUpdater, BrowserWindow, dialog, ipcMain, nativeTheme, screen, shell } from 'electron'
import { IpcChannels, type Theme } from '@shared/ipc'
import { initLogger, logger } from './logging/logger'
import { installProcessGuards } from './logging/process-guards'
import { DiskSpaceMonitor } from './storage/disk-space'
import { registerStorageHandlers } from './ipc/storage-handlers'
import { setMainLanguage, t } from './i18n'
import { createDb, type WingLogDb } from './db/client'
import { startStorageMaintenance } from './db/storage-maintenance'
import type { Database as SqliteDatabase } from 'better-sqlite3'
import { migrateDb } from './db/migrate'
import { describeWithCauses, UpgradeFailedError } from './startup-error'
import { reconcileCounterMark } from './sync/counter-mark'
import { backfillOperatorIcao } from './db/operator-icao-backfill'
import { findAirlineForOperator } from './airlines/airline-search'
import { isFlightInProgress } from './db/flight-repo'
import {
  getAppLanguage,
  getTheme,
  getRunMode,
  getMinimizeToTray,
  getHostOnly,
  getSkippedUpdateVersion,
  getTrackingSettings,
  getUpdateSettings,
  setSkippedUpdateVersion
} from './db/settings-repo'
import { SimConnectService } from './sim/SimConnectService'
import { ReplaySimConnectService } from './sim/ReplaySimConnectService'
import { registerFleetHandlers } from './ipc/fleet-handlers'
import { startLogbookServices } from './logbook-services'
import { registerLookupHandlers } from './ipc/lookup-handlers'
import { registerAppHandlers } from './ipc/app-handlers'
import { registerSettingsHandlers } from './ipc/settings-handlers'
import { isPageDark, keepWindowEdgesInStep } from './window-edge'
import { titleBarOptions } from './window/title-bar'
import { backgroundOffer, startsHidden, type BackgroundOffer } from './window/background'
import { registerDispatchHandlers } from './ipc/dispatch-handlers'
import { registerNavdataHandlers } from './ipc/navdata-handlers'
import { createNavdataSignatureReader, signatureFilesFor } from './navdata/sim-navdata-signature'
import { registerFlightHandlers, registerTrackingHandlers } from './ipc/tracking-handlers'
import { registerGsxHandlers } from './ipc/gsx-handlers'
import { registerSimHandlers } from './ipc/sim-handlers'
import { createBackgroundSync, registerSyncHandlers, startPeriodicSync } from './ipc/sync-handlers'
import { UpdateService } from './updates/update-check'
import { canInstallInApp, UpdateInstaller } from './updates/update-install'
import { createUpdaterEngine } from './updates/updater-engine'
import { LiveHub } from './live/LiveHub'
import { connectSim, recordParkedStandOnCompletion, startTracking } from './sim-and-tracking'
import { SimFacilitiesProvider } from './navdata/sim-facilities-provider'
import { seedE2eTaxiNetwork } from './e2e-taxi-network'
import { startFlightServices } from './flight-services'
import { createTraceWorkerRunner } from './taxi/create-trace-worker'
import { TrackingController } from './tracking/TrackingController'
import { loadSession, type StoredSession } from './backend/session-store'
import { CloudSyncController } from './sync/cloud-sync-controller'

/**
 * Opens the database, first backing up what's there, then migrating it to this version's
 * schema.
 *
 * @param userDataPath Electron's userData directory.
 * @returns The database, and its file's path.
 */
function openDatabase(userDataPath: string): {
  db: WingLogDb
  sqlite: SqliteDatabase
  dbPath: string
  backedUp: boolean
} {
  const dbPath = join(userDataPath, 'winglog.db')
  // app.getAppPath() is the project root in dev and the asar root when packaged — both
  // have drizzle/ as a direct sibling of package.json, unlike a cwd-relative path, which
  // isn't reliable once the app is launched from a shortcut rather than a terminal.
  const migrationsFolder = join(app.getAppPath(), 'drizzle')

  // Safety net against a bad migration or a corrupted database (PLAN.md §M7) — snapshot
  // whatever's there now, before migrateDb below applies this version's migrations to it.
  // A no-op on a fresh install.
  const backedUp = backUpAtLaunch({
    dbPath,
    backupsDir: join(userDataPath, 'backups'),
    migrationsFolder,
    systemLocale: app.getLocale()
  })

  try {
    migrateDb(dbPath, migrationsFolder)
  } catch (error) {
    throw upgradeFailure(
      { dbPath, backupsDir: join(userDataPath, 'backups'), systemLocale: app.getLocale(), backedUp },
      error
    )
  }
  const handle = createDb(dbPath)
  // A database put back from a backup has a counter below the mark kept beside it: it gets a new epoch, so the devices it syncs with start again.
  reconcileCounterMark(handle.db, dbPath)
  seedE2eTaxiNetwork(handle.db, app.isPackaged)
  // Aircraft saved before the operator ICAO column existed have a name and an IATA code but no ICAO, which leaves Dispatch's Airline ICAO empty.
  try {
    const filled = backfillOperatorIcao(handle.db, findAirlineForOperator)
    if (filled.length > 0) logger.log(`Filled the airline ICAO of ${filled.length} fleet aircraft`)
  } catch (error) {
    logger.error('Airline ICAO backfill failed:', error)
  }
  return { db: handle.db, sqlite: handle.sqlite, dbPath, backedUp }
}

/**
 * The room left on the drive holding the database: a warning on every screen (a live topic), and tracking's word when saving fails
 * (the overnight flight that lost seven hours to a full disk, 2026-10-16).
 *
 * @param liveHub Where the status is published.
 * @param trackingController Says when saving the track starts or stops failing.
 */
function startDiskSpaceWarning(liveHub: LiveHub, trackingController: TrackingController): void {
  const diskSpace = new DiskSpaceMonitor({ folder: app.getPath('userData') })
  registerStorageHandlers(ipcMain, { monitor: diskSpace, liveHub })
  trackingController.on('storageProblem', (failing) => diskSpace.setSaveFailing(failing))
  diskSpace.start()
  onQuit(app, 'disk space stop', () => diskSpace.stop())
}

/**
 * The update check (winglog-backend's docs/plans/update-check.md, Part A; agreed):
 * asks GitHub for the latest published release, on by default, switchable off in Settings →
 * About. The endpoint can only be overridden in an unpackaged build, for the Playwright
 * acceptance test's fake release server.
 *
 * @param db The database, for the settings and the skipped version.
 * @param window The window its status goes to.
 * @param isFlightActive Whether a flight is in progress (loaded with Fly or tracked: the CloseGuard test): an update never installs then.
 *   The installer starts before the quit, so a cancelled close question could not undo it.
 * @returns The started service.
 */
function startUpdates(db: WingLogDb, window: BrowserWindow, isFlightActive: () => boolean): UpdateService {
  const canInstall = canInstallInApp({
    isPackaged: app.isPackaged,
    isDevBuild: __WINGLOG_DEV_BUILD__,
    platform: currentPlatform()
  })
  const updateService = new UpdateService({
    installer: new UpdateInstaller({
      engine: canInstall ? createUpdaterEngine() : null,
      isFlightActive,
      log: (message) => logger.warn(`[updates] ${message}`)
    }),
    currentVersion: app.getVersion(),
    isEnabled: () => getUpdateSettings(db).checkEnabled,
    getSkippedVersion: () => getSkippedUpdateVersion(db),
    setSkippedVersion: (version) => setSkippedUpdateVersion(db, version),
    url: !app.isPackaged && process.env.WINGLOG_UPDATE_URL ? process.env.WINGLOG_UPDATE_URL : undefined
  })
  updateService.on('status', (status) => {
    if (!window.isDestroyed()) window.webContents.send(IpcChannels.updatesStatus, status)
  })
  updateService.start()
  return updateService
}

/**
 * Registers the fleet and lookup channels, and starts the one-time pass that gives the aircraft already in the fleet their newer photos
 * (docs/plans/aircraft-photos.md), in the background.
 *
 * @param db The database.
 * @param window The window file dialogs open over.
 * @param scheduleBackgroundSync Pushes a change to the cloud copy, when signed in.
 * @param rescoreLandings Works landing scores out again after a change to the fleet.
 * @param secondComputer True on a client.
 */
function startFleetAndLookups(
  db: WingLogDb,
  window: BrowserWindow,
  scheduleBackgroundSync: () => void,
  rescoreLandings: () => void,
  secondComputer: boolean
): void {
  registerFleetHandlers(ipcMain, {
    secondComputer,
    db,
    window,
    scheduleBackgroundSync,
    rescoreLandings,
    openExternal: (url) => shell.openExternal(url)
  })
  registerLookupHandlers(ipcMain)
  runLogged(
    'aircraft photo backfill',
    backfillAircraftPhotos(db, {
      onChanged: scheduleBackgroundSync,
      userAgent: planespottersUserAgent(app.getVersion())
    })
  )
}

/**
 * The updates, the window's behaviour, and the settings, app and run mode IPC.
 *
 * @param deps The database, the window, tracking, and what this run is.
 */
function registerAppAreas(deps: {
  db: WingLogDb
  window: BrowserWindow
  trackingController: TrackingController
  capabilities: AppCapabilities
}): void {
  const { db, window, trackingController, capabilities } = deps
  // The window's edge takes the page's ground colour instead of the system accent, and its buttons the page's ink (window-edge.ts).
  const refreshWindowEdges = keepWindowEdgesInStep(() => getTheme(db), window)
  refreshWindowEdges()
  const updateService = startUpdates(db, window, () => isFlightInProgress(db))
  onQuit(app, 'update service stop', () => updateService.stop())
  const offer = backgroundOfferFor(capabilities)
  const trayController = startWindowBehaviour(db, window, trackingController, { offer, capabilities })
  registerSettingsHandlers(ipcMain, {
    db,
    trackingController,
    trayController,
    onThemeChanged: refreshWindowEdges,
    background: {
      available: offer.available,
      loginItemAvailable: offer.loginItemAvailable,
      setLoginItem: (openAtLogin) => app.setLoginItemSettings({ openAtLogin })
    }
  })
  registerAppHandlers(ipcMain, { updateService })
  registerRunModeHandlers(ipcMain, {
    db,
    capabilities,
    flightActive: () => trackingController.getActive() !== undefined,
    setLoginItem: (openAtLogin) => app.setLoginItemSettings({ openAtLogin }),
    // A normal quit, so every quit step runs, then the new run starts.
    relaunch: () => {
      if (shouldRelaunch(app.isPackaged, process.env[E2E_NO_RELAUNCH_ENV])) app.relaunch()
      app.quit()
    }
  })
}

/**
 * Cloud sync (winglog-backend/docs/plans/cloud-sync.md) — off by default, and the only feature that talks to winglog-backend for anything
 * beyond the stateless SimBrief signing route. Constructed before any mutating handler, so each can trigger a background sync after a
 * successful write. Pull-on-launch: one sync at startup when a session already exists, so this device picks up whatever changed elsewhere
 * since it last opened. Fire-and-forget: syncNow() catches its own errors into getStatus().lastError and never throws, and this must never
 * block the window opening (offline at launch is normal).
 *
 * @param db The database.
 * @param dbPath The database file's path.
 * @param cloudSession The saved cloud-sync session, or null when signed out.
 * @returns The controller, and the call every writer makes after a change.
 */
function startCloudSync(
  db: WingLogDb,
  dbPath: string,
  cloudSession: StoredSession | null
): { cloudSync: CloudSyncController; scheduleBackgroundSync: () => void } {
  const cloudSync = new CloudSyncController(db, dbPath, app.getPath('userData'), cloudSession)
  if (cloudSync.getStatus().loggedIn) runLogged('cloud sync at launch', cloudSync.syncNow())
  const scheduleBackgroundSync = createBackgroundSync(cloudSync)
  startPeriodicSync(cloudSync)
  return { cloudSync, scheduleBackgroundSync }
}

/**
 * Registers the tracking and flight IPC, and applies the auto-finish setting.
 *
 * @param deps The database, the sim, tracking and what they tell when flights change.
 * @returns What a twin may make this computer do with a flight.
 */
function registerTrackingAreas(
  deps: Omit<Parameters<typeof registerTrackingHandlers>[1], 'getLastTelemetry' | 'releaseReplay'> & {
    sim: SimConnectService | ReplaySimConnectService
  }
): FlightControl {
  const { sim, ...rest } = deps
  const trackingDeps = {
    ...rest,
    getLastTelemetry: () => sim.getLastTelemetry(),
    // An e2e replay held until tracking starts (WINGLOG_E2E_REPLAY_HOLD) plays from here.
    releaseReplay: () => {
      if (sim instanceof ReplaySimConnectService) sim.release()
    }
  }
  registerTrackingHandlers(ipcMain, trackingDeps)
  registerFlightHandlers(ipcMain, trackingDeps)
  rest.trackingController.setAutoFinish(getTrackingSettings(rest.db).autoFinish)
  // What a twin may make this computer do with a flight, built from the same pieces the window's buttons use.
  return makeFlightControl({
    ...trackingDeps,
    trackingController: rest.trackingController,
    isSimConnected: () => sim.getStatus().state === 'connected'
  })
}

/**
 * @param db The database.
 * @param scheduleBackgroundSync Tells a twin and the cloud that a row was written here (landings corrected for displaced thresholds).
 * @param isSimPc Whether this computer is the sim PC.
 * @returns The navdata cache that fetches from the sim, and the reader of what the sim's navigation data is.
 */
function createNavdata(
  db: WingLogDb,
  scheduleBackgroundSync: () => void,
  isSimPc: boolean
): {
  navdataProvider: SimFacilitiesProvider
  readNavdataSignature: ReturnType<typeof createNavdataSignatureReader>
} {
  const readNavdataSignature = createNavdataSignatureReader(signatureFilesFor(app.isPackaged, process.env))
  const navdataProvider = new SimFacilitiesProvider(
    db,
    undefined,
    undefined,
    readNavdataSignature,
    scheduleBackgroundSync,
    isSimPc
  )
  return { navdataProvider, readNavdataSignature }
}

/**
 * @param window The main window.
 * @param channel The channel to send on.
 * @param payload What to send.
 */
function sendToWindow(window: BrowserWindow, channel: string, payload: unknown): void {
  if (!window.isDestroyed()) window.webContents.send(channel, payload)
}

/**
 * Opens the database and the window, starts the services, and registers every IPC area.
 *
 * @param cloudSession The saved cloud-sync session, read before startup; null when signed out.
 */
function startApp(cloudSession: StoredSession | null): void {
  const { db, sqlite, dbPath, backedUp } = openDatabase(app.getPath('userData'))
  // A client is not the sim's host: it starts none of the host's services, and the channels they would have owned are answered with nothing
  // at the end of startup (client-mode.ts). A Windows PC is the host unless told otherwise; a Mac or Linux is always a client.
  const capabilities = appCapabilities(getRunMode(db), __WINGLOG_MULTI_DEVICE__, canHostApp())
  const [isClient, handledChannels] = [capabilities.runMode === 'client', trackHandledChannels(ipcMain)]

  // Main-process strings (native dialog titles, thrown validation messages that reach
  // the renderer verbatim as a toast) follow the same persisted setting the renderer
  // does — no IPC round-trip needed, since main already owns this DB row directly
  // (settings-repo.ts's getAppLanguage) and app.getLocale() is a synchronous Electron
  // API. Re-called from the settingsSetAppLanguage handler on every change, so a
  // freshly thrown error picks up a new language with no restart needed.
  setMainLanguage(getAppLanguage(db), app.getLocale())

  setApplicationMenu()
  const window = createWindow(startHiddenAtLaunch(db, capabilities), getTheme(db))
  startStorageMaintenance(sqlite, backedUp)
  // Live state (sim, tracking, GSX Remote, BeyondATC) goes through one hub, and the window
  // is its first subscriber (winglog-backend's docs/plans/live-data-seam.md, part A).
  const liveHub = new LiveHub()
  liveHub.subscribe((topic, payload) => sendToWindow(window, IpcChannels[topic], payload))

  const { cloudSync, scheduleBackgroundSync } = startCloudSync(db, dbPath, cloudSession)
  // The flight the sim PC is tracking, as a client sees it (idle on a host).
  const flightMirror = flightMirrorFor(db)
  const flightRelay = new FlightRelay(db)

  const { rescoreLandings, onTwinChange } = startLogbookServices(ipcMain, {
    db,
    window,
    isSimPc: !isClient,
    scheduleBackgroundSync,
    liveTrack: (flightId) => flightMirror.livePoints(flightId)
  })
  startFleetAndLookups(db, window, scheduleBackgroundSync, rescoreLandings, isClient)
  registerDispatchHandlers(ipcMain, { db })

  const { sim, replayStreams } = connectSim()
  registerSimHandlers(ipcMain, {
    sim,
    liveHub,
    currentStatus: isClient
      ? () => liveHub.snapshot().simConnectionStatus ?? { state: 'disconnected' }
      : undefined
  })
  if (!isClient) sim.start()
  onQuit(app, 'sim stop', () => sim.stop())

  // Dev build only: diag.log and the full flight capture (src/main/diagnostics/).
  const { trackingController, devDiagnostics, autoStartDetector } = startTracking(
    db,
    sim,
    liveHub,
    scheduleBackgroundSync
  )

  // Navdata (its own short-lived SimConnect connection per refresh) and the services that follow the flight shown, whichever screen is open.
  const { navdataProvider, readNavdataSignature } = createNavdata(db, scheduleBackgroundSync, !isClient)
  // A landing scored against the airport database while the sim's runway was not cached is scored again once it is.
  navdataProvider.onAirportRefreshed(rescoreLandings)
  const flightServices = startFlightServices(ipcMain, {
    db,
    sim,
    liveHub,
    trackingController,
    navdata: navdataProvider,
    onWrite: scheduleBackgroundSync,
    client: isClient ? { hostFlying: () => flightMirror.hostTracking() } : undefined,
    traceWorker: isClient ? undefined : createTraceWorkerRunner()
  })
  onQuit(app, 'flight services stop', flightServices.stop)
  // Rows the cloud brings in may carry landings to score, or another computer's procedure choice for the flight shown (the store looks at
  // its row again).
  cloudSync.onLanded(rescoreLandings)
  cloudSync.onLanded(() => flightServices.selection.refresh())

  const flightControl = registerTrackingAreas({
    db,
    mirroredActive: () => flightMirror.active(),
    relay: isClient ? flightRelay : undefined,
    sim,
    trackingController,
    autoStartDetector,
    scheduleBackgroundSync,
    rescoreLandings,
    onFlightsChanged: flightServices.onFlightsChanged
  })

  // Before a client takes the airport-data channels over (client-ipc.ts): a second handler for a channel throws.
  registerNavdataHandlers(ipcMain, { navdataProvider, readSignature: readNavdataSignature })
  registerGsxHandlers(ipcMain, { db, window, scheduleBackgroundSync })
  if (isClient)
    startClientServices({
      liveHub,
      window,
      handled: handledChannels,
      db,
      dbPath,
      mirror: flightMirror,
      relay: flightRelay,
      selection: flightServices.selection
    })
  else {
    startHostServices({
      db,
      dbPath,
      flightControl,
      onTwinChange,
      liveHub,
      devDiagnostics,
      sim,
      replayStreams,
      trackingController,
      navdataProvider,
      scheduleBackgroundSync,
      selection: flightServices.selection
    })
  }

  registerSyncHandlers(ipcMain, { cloudSync, enabled: __WINGLOG_CLOUD_SYNC_ENABLED__ })

  startDiskSpaceWarning(liveHub, trackingController)
  registerAppAreas({ db, window, trackingController, capabilities })

  recordParkedStandOnCompletion(db, sim, trackingController, navdataProvider, scheduleBackgroundSync)

  // CI packaging check (see .github/workflows/package.yml): proves the built
  // binary launches, migrates the DB and renders a first frame, then exits
  // clean — without needing a person at the keyboard on every platform.
  if (process.env['WINGLOG_SMOKE_TEST']) window.on('ready-to-show', () => setTimeout(() => app.exit(0), 1000))

  // Last, so every channel a started service registered is left alone.
  if (isClient) registerInertHandlers(ipcMain, handledChannels)
}

/**
 * How the main window minimises and closes (winglog-backend's docs/plans/tray.md): minimising hides it to a tray
 * icon, not the taskbar, while that setting is on; and closing asks first while a flight is being tracked.
 *
 * @param db The database, which holds the setting.
 * @param window The main window.
 * @param trackingController Says whether a flight is being tracked, for the tray's tooltip.
 * @param run What this run is and offers.
 * @param run.offer Whether running in the background is offered, which keeps the tray icon up.
 * @param run.capabilities Whether this is a client, which never asks before closing: its flight is the sim PC's, and goes on without it.
 * @returns The controller, so Settings can apply a change at once.
 */
function startWindowBehaviour(
  db: WingLogDb,
  window: BrowserWindow,
  trackingController: TrackingController,
  { offer, capabilities }: { offer: BackgroundOffer; capabilities: AppCapabilities }
): TrayController {
  const currentIconPath = (): string =>
    appIconPath(app.isPackaged, process.resourcesPath, app.getAppPath(), isSystemDark(), currentPlatform())
  const controller = new TrayController({
    window,
    isTrayAvailable: canShowTray(),
    // Running in the background keeps the tray icon up, so the window can always be got back.
    isMinimizeToTray: () => getMinimizeToTray(db) || startsHidden(offer, getHostOnly(db)),
    isFlightActive: () => trackingController.getActive() !== undefined,
    createTray: (actions) => createElectronTray(currentIconPath(), actions),
    quit: () => app.quit(),
    translate: t
  })
  controller.start()
  keepAppIconsInStep(window, controller, currentIconPath)
  for (const event of ['started', 'stopped', 'completed'] as const) {
    trackingController.on(event, () => controller.updateToolTip())
  }
  tellWindowOfFlights(trackingController, window)
  onQuit(app, 'window keeper dispose', () => controller.dispose())
  const closeQuestion = new CloseQuestion({
    send: () => window.webContents.send(IpcChannels.closeConfirmRequested),
    isRendererReady: () => !window.isDestroyed() && !window.webContents.isLoading(),
    showWindow: () => controller.showWindow()
  })
  registerWindowHandlers(ipcMain, { closeQuestion })
  const closeGuard = new CloseGuard({
    window,
    // A flight loaded with Fly counts before the sim connects and tracking starts. An e2e run closes the app mid-flight, with no one to answer.
    isFlightInProgress: () =>
      !process.env['WINGLOG_E2E_NO_CLOSE_PROMPT'] &&
      flightHoldsClose(capabilities.runMode, () => isFlightInProgress(db)),
    confirmClose: () => closeQuestion.ask(),
    onError: (error) => logger.warn('close confirmation failed:', error),
    quit: () => app.quit(),
    closeOnlyHides: () => keeper?.hidesOnClose() ?? false,
    onQuitCancelled: () => keeper?.cancelQuitting()
  }).start()
  onQuitRequested(app, autoUpdater, 'close guard notes the quit', () => closeGuard.noteQuitRequested())
  // macOS: closing hides the window and the Dock shows it again. After the guard, so a close the guard holds is not hidden first.
  const keeper = keepWindowWhenClosed(app, window, autoUpdater)
  return controller
}

/**
 * @param capabilities What this run is.
 * @returns What running in the background and starting with Windows are offered here.
 */
function backgroundOfferFor(capabilities: AppCapabilities): BackgroundOffer {
  return backgroundOffer({
    capabilities,
    trayAvailable: canShowTray(),
    isPackaged: app.isPackaged,
    platform: currentPlatform()
  })
}

/**
 * @param db The database.
 * @param capabilities What this run is.
 * @returns Whether the window is left hidden at start, the app running from the tray alone.
 */
function startHiddenAtLaunch(db: WingLogDb, capabilities: AppCapabilities): boolean {
  return startsHidden(backgroundOfferFor(capabilities), getHostOnly(db))
}

/**
 * Shows the window once it is ready. An e2e run can ask (e2e/launch-app.ts) for it to be shown without taking the keyboard focus, on a
 * second display if there is one, or not shown at all; a normal run always shows it normally.
 *
 * @param window The main window.
 */
function showWindow(window: BrowserWindow): void {
  const how = windowShow(process.env[E2E_WINDOW_ENV])
  if (how === 'normal') {
    window.show()
    return
  }
  if (how === 'hidden') return
  const display = chooseDisplay(
    screen
      .getAllDisplays()
      .map((d) => ({ bounds: d.bounds, primary: d.id === screen.getPrimaryDisplay().id })),
    process.env[E2E_DISPLAY_ENV]
  )
  if (display) {
    const { x, y, width, height } = display.bounds
    window.setPosition(
      x + Math.max(0, Math.round((width - window.getSize()[0]) / 2)),
      y + Math.max(0, Math.round((height - window.getSize()[1]) / 2))
    )
  }
  window.showInactive()
}

/**
 * Creates the main window, hidden until it is ready to show, with the preload script, and loads
 * the renderer: the dev server while developing, the built page otherwise. Its buttons sit in the page's header (window/title-bar.ts).
 *
 * @param startHidden True when running in the background: the window stays hidden until the tray icon opens it.
 * @param theme The theme setting, for the colour of its buttons.
 * @returns The window.
 */
function createWindow(startHidden: boolean, theme: Theme): BrowserWindow {
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    show: false,
    ...titleBarOptions(currentPlatform(), isPageDark(theme, nativeTheme.shouldUseDarkColors)),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  keepWindowLocal(window.webContents, (url) => shell.openExternal(url))
  // From `__dirname`, as the page itself is: `getAppPath()` can spell an install behind a junction differently.
  loadOwnFilesOnly(window.webContents.session.webRequest, join(__dirname, '../..'))

  // Running in the background: the window stays hidden until the tray icon opens it.
  window.on('ready-to-show', () => {
    if (!startHidden) showWindow(window)
  })

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    runLogged('load renderer', window.loadURL(process.env['ELECTRON_RENDERER_URL']))
  } else {
    runLogged('load renderer', window.loadFile(join(__dirname, '../renderer/index.html')))
  }

  return window
}

// Before anything else can throw — a crash logged nowhere is a crash nobody can debug.
initLogger()
// Uncaught errors go to main.log, never to Electron's blocking error dialog (process-guards.ts).
installProcessGuards()

// e2e-only (e2e/launch-app.ts always sets this): headless Linux CI's xvfb display has no
// real GPU, and Electron's bundled Chromium doesn't reliably fall back to a working
// software WebGL2 context on its own there — confirmed live via winglog-backend's
// docs/plans/test-coverage.md Phase 4 (Logbook's e2e test), where FlightMap's maplibre-gl
// map failed GPUInitializationError and then crashed the renderer on unmount
// (`Cannot read properties of undefined (reading 'destroy')`) with no switch set. Real
// users never hit this: WingLog only ships for Windows, always with a real GPU, and this
// only takes effect at all when the env var is present, which nothing but the e2e harness
// ever sets.
if (process.env['WINGLOG_E2E_SOFTWARE_GL']) {
  app.commandLine.appendSwitch('use-gl', 'angle')
  app.commandLine.appendSwitch('use-angle', 'swiftshader')
  app.commandLine.appendSwitch('ignore-gpu-blocklist')
}

// Without this, launching the exe again while a previous instance is still alive (a real
// crash can leave the process hung rather than fully exiting, especially with native
// modules like better-sqlite3/SimConnect in play — the exact scenario the resume/discard
// prompt above exists for) spawns a second, fully independent process sharing the same
// SQLite file: two SimConnect connections, two TrackingControllers with unrelated
// in-memory state, and one process's writes (e.g. discarding an orphaned flight) invisible
// to the other, which just carries on tracking it regardless. `requestSingleInstanceLock`
// makes a second launch attempt hand off to the first instance and quit instead.
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows()
    if (!window) return
    if (window.isMinimized()) window.restore()
    // It may be hidden in the tray.
    window.show()
    window.focus()
  })

  app
    .whenReady()
    // The saved cloud-sync session is read first, since safeStorage's methods are async (about a millisecond).
    .then(() => loadSession(app.getPath('userData'), __WINGLOG_CLOUD_SYNC_ENABLED__))
    .then((cloudSession) => startApp(cloudSession))
    .catch((error: unknown) => {
      // Chosen, not a failure: quit with nothing changed and nothing more to say.
      if (error instanceof UpdateDeclinedError) return app.exit(0)
      // Without this, a startup failure (e.g. a missing/broken migration) leaves the process
      // running with no window and no visible error — indistinguishable from "still loading"
      // until someone goes looking for it. A native dialog is the one thing guaranteed to work
      // even if nothing else in the app initialized. console.error is routed to the log file by
      // initLogger() above, so this failure is captured for a bug report too, not just shown once.
      logger.error('WingLog failed to start:', describeWithCauses(error))
      const message = error instanceof UpgradeFailedError ? error.message : describeWithCauses(error)
      dialog.showErrorBox(t('startupFailed'), message)
      app.exit(1)
    })

  app.on('window-all-closed', () => {
    if (quitsWhenAllWindowsClose()) app.quit()
  })
}
