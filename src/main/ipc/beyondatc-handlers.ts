/**
 * BeyondATC integration (winglog-backend's docs/plans/beyondatc-integration.md; live protocol
 * confirmed docs/beyondatc-notes.md): the BeyondAtcService's lifecycle and settings,
 * the arrival clearance shown on the BeyondATC tab, WingLog's own auto step climb, and their IPC.
 * Off by default, opt-in per user-entered host. Unlike GSX Remote, the port is fixed
 * (BeyondAtcService's own BEYONDATC_PORT), so there's no port to validate here.
 *
 * Channel kinds (coding-standards.md §9): the service's state, transcript, arrival clearance and
 * step-climb status are **live** (published to LiveHub, with a getter here for the first render),
 * the action, frequency, auto-tune, auto-respond and step-climb setters are **commands**, and the
 * settings are **queries**.
 */
import type { IpcMain } from 'electron'
import { EMPTY_BEYONDATC_STATE } from '@shared/beyondatc-state'
import {
  IpcChannels,
  type BeyondAtcAtisList,
  type BeyondAtcSettings,
  type NavdataProcedureOption
} from '@shared/ipc'
import { ArrivalClearanceTracker } from '../beyondatc/arrival-clearance'
import { ClearedApproachEpisodes } from '../beyondatc/cleared-approach-episode'
import { readBeyondAtcAtis } from '../beyondatc/read-beyondatc-atis'
import { BeyondAtcService } from '../beyondatc/BeyondAtcService'
import { StepClimbController } from '../beyondatc/step-climb'
import type { WingLogDb } from '../db/client'
import { getFlight } from '../db/flight-repo'
import { getBeyondAtcSettings, setBeyondAtcSettings } from '../db/settings-repo'
import type { DevDiagnostics } from '../diagnostics/dev-diagnostics'
import { atcCommands, dispatchCommand, type AtcCommand, type CommandTable } from '../live/commands'
import type { LiveHub } from '../live/LiveHub'
import type { ServiceSocketCtor } from '../net/service-socket'
import type { SimConnectSource } from '../sim/SimConnectSource'
import type { TrackingController } from '../tracking/TrackingController'

/** What BeyondATC needs. */
export interface BeyondAtcHandlerDeps {
  db: WingLogDb
  liveHub: Pick<LiveHub, 'publish' | 'snapshot'>
  /** The active flight (its arrival airport and OFP), and each point's phase. */
  trackingController: Pick<TrackingController, 'on' | 'getActive' | 'setClearedApproachEpisode'>
  /** Telemetry, for step climb. */
  sim: Pick<SimConnectSource, 'on'>
  /** The arrival airport's approaches, from navdata. */
  listApproaches: (icao: string) => NavdataProcedureOption[]
  /** Dev build only: records the connection in diag.log and the flight capture. */
  devDiagnostics?: Pick<DevDiagnostics, 'attachBeyondAtc'>
  /** A replayed capture's socket in e2e; the live WebSocket otherwise. */
  socketCtor?: ServiceSocketCtor
  /** The e2e fake server's port; BeyondATC's own otherwise. */
  port?: number
}

/**
 * Starts BeyondATC if it's configured, wires the arrival clearance and step climb, and registers
 * their channels. Saving the settings restarts the connection.
 *
 * @param ipcMain Electron's IPC.
 * @param deps The database, LiveHub, tracking, telemetry, navdata, diagnostics and the socket.
 * @returns `stop`, to close the connection on quit, and the BeyondATC commands (the same table the window's channels use), for a second screen.
 */
export function registerBeyondAtcHandlers(
  ipcMain: IpcMain,
  deps: BeyondAtcHandlerDeps
): {
  stop: () => void
  commands: CommandTable<AtcCommand>
  /** BeyondATC's ATIS read fresh, for the weather panel: 'off' while BeyondATC is not connected, or hidden because the pilot is online. */
  readAtis: () => Promise<BeyondAtcAtisList>
  /** BeyondATC's ATIS read fresh for the BeyondATC page's own button, which is not held back by the pilot being online. */
  readAtisNow: () => Promise<BeyondAtcAtisList>
} {
  const { db, liveHub, trackingController, devDiagnostics, socketCtor, port } = deps
  let beyondAtcService: BeyondAtcService | undefined
  // ATC's arrival clearance for the BeyondATC tab's info card, until touchdown.
  const arrivalClearance = new ArrivalClearanceTracker({
    getArrivalIcao: () => {
      const active = trackingController.getActive()
      return (
        (active && getFlight(db, active.flightId)?.arrIcao) ||
        beyondAtcService?.getState().progress?.to ||
        null
      )
    },
    listApproaches: (icao) => deps.listApproaches(icao)
  })
  arrivalClearance.on('clearance', (clearance) => liveHub.publish('beyondAtcArrival', clearance))
  trackingController.on('point', (point) => arrivalClearance.onPhase(point.phase))
  // The "Cleared Approach" box, as episodes: one of the approach phase's signals, heard by the flight being tracked.
  const clearedEpisodes = new ClearedApproachEpisodes()
  ipcMain.handle(IpcChannels.beyondAtcGetArrival, () => arrivalClearance.getClearance())

  const startBeyondAtcIfConfigured = (): void => {
    beyondAtcService?.stop()
    beyondAtcService = undefined
    const settings = getBeyondAtcSettings(db)
    if (!settings.enabled) return
    beyondAtcService = new BeyondAtcService(settings.host, port, socketCtor)
    devDiagnostics?.attachBeyondAtc(beyondAtcService)
    beyondAtcService.on('status', (status) => liveHub.publish('beyondAtcStatus', status))
    beyondAtcService.on('state', (state) => {
      liveHub.publish('beyondAtcState', state)
      arrivalClearance.onInfoBoxes(state.infoBoxes)
      const episodeAtMs = clearedEpisodes.onInfoBoxes(state.infoBoxes, Date.now())
      if (episodeAtMs !== null) trackingController.setClearedApproachEpisode(episodeAtMs)
    })
    beyondAtcService.on('transcript', (transcript) => liveHub.publish('beyondAtcTranscript', transcript))
    beyondAtcService.start()
  }
  startBeyondAtcIfConfigured()

  ipcMain.handle(IpcChannels.settingsGetBeyondAtc, () => getBeyondAtcSettings(db))
  ipcMain.handle(IpcChannels.settingsSetBeyondAtc, (_event, settings: BeyondAtcSettings) => {
    setBeyondAtcSettings(db, settings)
    startBeyondAtcIfConfigured()
  })
  registerSessionHandlers(ipcMain, () => beyondAtcService)
  const commands = registerStepClimb(ipcMain, deps, () => beyondAtcService)
  // The BeyondATC page's own ATIS button is the pilot asking for it, so it is not held back by being online.
  ipcMain.handle(IpcChannels.beyondAtcGetAtis, () => readBeyondAtcAtis(beyondAtcService, false))

  return {
    stop: () => beyondAtcService?.stop(),
    commands,
    readAtisNow: () => readBeyondAtcAtis(beyondAtcService, false),
    readAtis: () =>
      readBeyondAtcAtis(beyondAtcService, liveHub.snapshot().onlineStatus?.hidesBeyondAtc === true)
  }
}

/**
 * Registers the channels that read or drive the current BeyondATC session, if there is one.
 *
 * @param ipcMain Electron's IPC.
 * @param session The current session; undefined while BeyondATC is off.
 */
function registerSessionHandlers(ipcMain: IpcMain, session: () => BeyondAtcService | undefined): void {
  ipcMain.handle(
    IpcChannels.beyondAtcGetStatus,
    () => session()?.getStatus() ?? { state: 'disconnected', lastError: null }
  )
  ipcMain.handle(IpcChannels.beyondAtcGetState, () => session()?.getState() ?? EMPTY_BEYONDATC_STATE)
  ipcMain.handle(IpcChannels.beyondAtcGetTranscript, () => session()?.getTranscript() ?? [])
}

/**
 * WingLog's own auto step climb (winglog-backend's docs/plans/beyondatc-auto-step-climb.md): asks
 * BeyondATC for each new cruise level. Reads the current session lazily, since saving the
 * settings replaces it. Off every launch.
 *
 * @param ipcMain Electron's IPC.
 * @param deps The database, LiveHub, tracking and telemetry.
 * @param session The current BeyondATC session; undefined while BeyondATC is off.
 * @returns The BeyondATC command table.
 */
function registerStepClimb(
  ipcMain: IpcMain,
  deps: BeyondAtcHandlerDeps,
  session: () => BeyondAtcService | undefined
): CommandTable<AtcCommand> {
  const { db, liveHub, trackingController, sim } = deps
  const stepClimb = new StepClimbController({
    getSession: session,
    getActive: () => trackingController.getActive(),
    getOfpJson: (flightId) => getFlight(db, flightId)?.ofpJson ?? null,
    // Online, the network's controllers decide the levels: no request is made while main says BeyondATC is to stay silent.
    isSuppressed: () => liveHub.snapshot().onlineStatus?.hidesBeyondAtc === true
  })
  stepClimb.on('status', (status) => liveHub.publish('beyondAtcStepClimb', status))
  sim.on('telemetry', (telemetry) => stepClimb.onTelemetry(telemetry))
  ipcMain.handle(IpcChannels.beyondAtcGetStepClimb, () => stepClimb.getStatus())

  const commands = atcCommands(session, stepClimb)
  const command =
    (name: AtcCommand) =>
    (_event: unknown, ...args: unknown[]) =>
      dispatchCommand(commands, name, args)
  ipcMain.handle(IpcChannels.beyondAtcSetAction, command('atc.setAction'))
  ipcMain.handle(IpcChannels.beyondAtcSetFrequency, command('atc.setFrequency'))
  ipcMain.handle(IpcChannels.beyondAtcSetFrequencyCom2, command('atc.setFrequencyCom2'))
  ipcMain.handle(IpcChannels.beyondAtcSetAutoTune, command('atc.setAutoTune'))
  ipcMain.handle(IpcChannels.beyondAtcSetAutoRespond, command('atc.setAutoRespond'))
  ipcMain.handle(IpcChannels.beyondAtcSetStepClimb, command('atc.setStepClimb'))
  ipcMain.handle(IpcChannels.beyondAtcAnswerClearance, command('atc.answerClearance'))
  return commands
}
