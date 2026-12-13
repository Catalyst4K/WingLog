import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { EMPTY_BEYONDATC_STATE } from '@shared/beyondatc-state'
import { IpcChannels } from '@shared/ipc'
import { createDb, type WingLogDb } from '../db/client'
import { setBeyondAtcSettings } from '../db/settings-repo'
import { FakeServiceSocket } from '../net/fake-service-socket'
import type { LiveHub } from '../live/LiveHub'
import type { TrackingController } from '../tracking/TrackingController'
import { registerBeyondAtcHandlers, type BeyondAtcHandlerDeps } from './beyondatc-handlers'
import { fakeIpc } from './fake-ipc'

const sockets = FakeServiceSocket.opened

describe('BeyondATC IPC handlers', () => {
  let db: WingLogDb
  let deps: BeyondAtcHandlerDeps
  let tracking: EventEmitter & {
    getActive: () => undefined
    setClearedApproachEpisode: ReturnType<typeof vi.fn>
  }
  let sim: EventEmitter
  const publish = vi.fn()
  const hubSnapshot: ReturnType<LiveHub['snapshot']> = {}

  beforeEach(() => {
    db = createDb(':memory:').db
    migrate(db, { migrationsFolder: 'drizzle' })
    sockets.length = 0
    publish.mockClear()
    tracking = Object.assign(new EventEmitter(), {
      getActive: () => undefined,
      setClearedApproachEpisode: vi.fn()
    })
    sim = new EventEmitter()
    deps = {
      db,
      liveHub: { publish, snapshot: () => hubSnapshot },
      trackingController: tracking as unknown as TrackingController,
      sim: sim as unknown as BeyondAtcHandlerDeps['sim'],
      listApproaches: () => [],
      socketCtor: FakeServiceSocket
    }
  })

  it('stays off by default, answering with empty state and ignoring commands', () => {
    const { ipcMain, invoke } = fakeIpc()
    registerBeyondAtcHandlers(ipcMain, deps)
    expect(sockets).toHaveLength(0)
    expect(invoke(IpcChannels.settingsGetBeyondAtc)).toMatchObject({ enabled: false })
    expect(invoke(IpcChannels.beyondAtcGetStatus)).toEqual({ state: 'disconnected', lastError: null })
    expect(invoke(IpcChannels.beyondAtcGetState)).toEqual(EMPTY_BEYONDATC_STATE)
    expect(invoke(IpcChannels.beyondAtcGetTranscript)).toEqual([])
    expect(invoke(IpcChannels.beyondAtcGetArrival)).toBeNull()
    for (const [channel, value] of [
      [IpcChannels.beyondAtcSetAction, 'Request taxi'],
      [IpcChannels.beyondAtcSetFrequency, 121.9],
      [IpcChannels.beyondAtcSetFrequencyCom2, 118.7],
      [IpcChannels.beyondAtcSetAutoTune, true],
      [IpcChannels.beyondAtcSetAutoRespond, false],
      [IpcChannels.beyondAtcAnswerClearance, 1000]
    ] as [string, unknown][]) {
      expect(invoke(channel, value), channel).toBeUndefined()
    }
  })

  it('hands back the BeyondATC command table, for a second screen', () => {
    const { commands } = registerBeyondAtcHandlers(fakeIpc().ipcMain, deps)
    expect(Object.keys(commands).sort()).toEqual([
      'atc.answerClearance',
      'atc.setAction',
      'atc.setAutoRespond',
      'atc.setAutoTune',
      'atc.setFrequency',
      'atc.setFrequencyCom2',
      'atc.setStepClimb'
    ])
  })

  it("connects at startup when it's on, to BeyondATC's port unless e2e gives another", () => {
    setBeyondAtcSettings(db, { enabled: true, host: 'localhost' })
    registerBeyondAtcHandlers(fakeIpc().ipcMain, deps)
    registerBeyondAtcHandlers(fakeIpc().ipcMain, { ...deps, port: 50123 })
    expect(sockets.map((s) => s.url)).toEqual(['ws://localhost:41716/', 'ws://localhost:50123/'])
  })

  it('reconnects when its settings are saved, publishes its status live, and closes on quit', () => {
    const { ipcMain, invoke } = fakeIpc()
    const devDiagnostics = { attachBeyondAtc: vi.fn() }
    const beyondAtc = registerBeyondAtcHandlers(ipcMain, { ...deps, devDiagnostics })
    invoke(IpcChannels.settingsSetBeyondAtc, { enabled: true, host: '192.168.1.20' })
    expect(sockets.map((s) => s.url)).toEqual(['ws://192.168.1.20:41716/'])
    expect(devDiagnostics.attachBeyondAtc).toHaveBeenCalledTimes(1)
    sockets[0].open()
    expect(publish).toHaveBeenCalledWith('beyondAtcStatus', expect.objectContaining({ state: 'connected' }))
    expect(invoke(IpcChannels.beyondAtcGetStatus)).toMatchObject({ state: 'connected' })

    invoke(IpcChannels.settingsSetBeyondAtc, { enabled: false, host: '192.168.1.20' })
    expect(sockets[0].closed).toBe(true)
    expect(invoke(IpcChannels.beyondAtcGetStatus)).toEqual({ state: 'disconnected', lastError: null })
    // Switched off, the screens are told too, not left showing it connected.
    expect(publish).toHaveBeenLastCalledWith('beyondAtcStatus', { state: 'disconnected', lastError: null })

    invoke(IpcChannels.settingsSetBeyondAtc, { enabled: true, host: 'localhost' })
    beyondAtc.stop()
    expect(sockets[1].closed).toBe(true)
  })

  it("tells the tracked flight each new episode of BeyondATC's Cleared Approach box once, and not the box staying up", () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(Date.UTC(2026, 10, 21, 12, 50, 0))
      setBeyondAtcSettings(db, { enabled: true, host: 'localhost' })
      registerBeyondAtcHandlers(fakeIpc().ipcMain, deps)
      sockets[0].open()
      const cleared =
        'InfoBoxes: [{"title":"Descend To Altitude","info":"900m"},{"title":"Cleared Approach","info":"ILS-Z approach runway 08"}]'
      sockets[0].receiveText('InfoBoxes: [{"title":"Tower Frequency","info":"118.150"}]')
      expect(tracking.setClearedApproachEpisode).not.toHaveBeenCalled()
      sockets[0].receiveText(cleared)
      expect(tracking.setClearedApproachEpisode).toHaveBeenCalledWith(Date.UTC(2026, 10, 21, 12, 50, 0))
      // The box staying up while the state changes again: the same episode.
      vi.setSystemTime(Date.UTC(2026, 10, 21, 12, 51, 0))
      sockets[0].receiveText(cleared)
      sockets[0].receiveText('Progress: {"from":"VHHH","to":"ZJSY","pct":96}')
      expect(tracking.setClearedApproachEpisode).toHaveBeenCalledTimes(1)
      // Gone, and back 14 minutes later (after a go-around): a new episode.
      vi.setSystemTime(Date.UTC(2026, 10, 21, 12, 56, 0))
      sockets[0].receiveText(
        'InfoBoxes: [{"title":"Go Around Instruction","info":"Fly Published Missed Approach"}]'
      )
      vi.setSystemTime(Date.UTC(2026, 10, 21, 13, 4, 57))
      sockets[0].receiveText(cleared)
      expect(tracking.setClearedApproachEpisode).toHaveBeenCalledTimes(2)
      expect(tracking.setClearedApproachEpisode).toHaveBeenLastCalledWith(Date.UTC(2026, 10, 21, 13, 4, 57))
    } finally {
      vi.useRealTimers()
    }
  })

  it('switches step climb on and off only for a real boolean, and feeds it telemetry', () => {
    const { ipcMain, invoke } = fakeIpc()
    registerBeyondAtcHandlers(ipcMain, deps)
    expect(invoke(IpcChannels.beyondAtcGetStepClimb)).toMatchObject({ enabled: false })
    invoke(IpcChannels.beyondAtcSetStepClimb, 'yes')
    expect(invoke(IpcChannels.beyondAtcGetStepClimb)).toMatchObject({ enabled: false })
    invoke(IpcChannels.beyondAtcSetStepClimb, true)
    expect(invoke(IpcChannels.beyondAtcGetStepClimb)).toMatchObject({ enabled: true })
    expect(() => sim.emit('telemetry', { altitudeM: 10000 })).not.toThrow()
    expect(() => tracking.emit('point', { phase: 'landing' })).not.toThrow()
  })

  it("keeps step climb silent while main's online status says BeyondATC is hidden, and wakes it when that ends", () => {
    // While silent the step climb does not even look at the flight, so whether it asked for the flight shows whether it was silent.
    const getActive = vi.fn(() => undefined)
    tracking.getActive = getActive
    const { ipcMain, invoke } = fakeIpc()
    registerBeyondAtcHandlers(ipcMain, deps)
    invoke(IpcChannels.beyondAtcSetStepClimb, true)
    const online = {
      network: 'vatsim' as const,
      state: 'online' as const,
      callsign: 'TSTPIL1',
      filedPlan: null,
      hidesBeyondAtc: true
    }
    hubSnapshot.onlineStatus = online
    sim.emit('telemetry', { altitudeM: 10000 })
    expect(getActive).not.toHaveBeenCalled()
    hubSnapshot.onlineStatus = { ...online, hidesBeyondAtc: false }
    sim.emit('telemetry', { altitudeM: 10000 })
    expect(getActive).toHaveBeenCalled()
    delete hubSnapshot.onlineStatus
  })
})
