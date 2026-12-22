import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { IpcChannels, type Flight, type SimTelemetry, type StartFreeFlightInput } from '@shared/ipc'
import { createAircraft, deleteAircraft, getAircraftById, retireAircraft } from '../db/aircraft-repo'
import { createDb, type WingLogDb } from '../db/client'
import { createScheduledFlight, getScheduledFlightByUuid } from '../db/scheduled-flight-repo'
import {
  completeFlight,
  createFlight,
  createFreeFlight,
  getFlight,
  getInProgressFlight,
  getLiveFlight,
  listFlightSummaries,
  startFlight
} from '../db/flight-repo'
import type { TrackingController } from '../tracking/TrackingController'
import { fakeIpc } from './fake-ipc'
import {
  registerFlightHandlers,
  registerTrackingHandlers,
  type TrackingHandlerDeps
} from './tracking-handlers'

const FREE_FLIGHT: StartFreeFlightInput = {
  aircraftId: null,
  simRegistration: ' g-eupt ',
  simIcaoType: ' a319 ',
  depIcao: ' egll',
  arrIcao: null,
  flightNumber: ' BA1 '
}

/** A TrackingController that records what it's asked to do. */
function fakeTracking(): Record<string, ReturnType<typeof vi.fn>> {
  return {
    start: vi.fn(),
    startFree: vi.fn(() => 42),
    stop: vi.fn(),
    finish: vi.fn(),
    getActive: vi.fn(() => undefined),
    setDestination: vi.fn(),
    setDeparture: vi.fn(),
    resume: vi.fn()
  }
}

describe('tracking and flight IPC handlers', () => {
  let db: WingLogDb
  let tracking: ReturnType<typeof fakeTracking>
  let deps: TrackingHandlerDeps
  const autoStartDetector = { arm: vi.fn(), disarm: vi.fn() }
  const releaseReplay = vi.fn()
  const sync = vi.fn()
  const flightsChanged = vi.fn()
  const rescore = vi.fn()
  const telemetry = { latitude: 51.47, longitude: -0.45 } as SimTelemetry

  /** Registers both areas against the current database, as at startup. */
  function register(): ReturnType<typeof fakeIpc>['invoke'] {
    const ipc = fakeIpc()
    registerTrackingHandlers(ipc.ipcMain, deps)
    registerFlightHandlers(ipc.ipcMain, deps)
    return ipc.invoke
  }

  beforeEach(() => {
    db = createDb(':memory:').db
    migrate(db, { migrationsFolder: 'drizzle' })
    vi.clearAllMocks()
    tracking = fakeTracking()
    deps = {
      db,
      trackingController: tracking as unknown as TrackingController,
      autoStartDetector,
      getLastTelemetry: () => telemetry,
      releaseReplay,
      scheduleBackgroundSync: sync,
      onFlightsChanged: flightsChanged,
      rescoreLandings: rescore
    }
  })

  it('starts tracking a planned flight: disarms auto-start and releases a held replay', () => {
    register()(IpcChannels.trackingStart, 7)
    expect(autoStartDetector.disarm).toHaveBeenCalled()
    expect(tracking.start).toHaveBeenCalledWith(7)
    expect(releaseReplay).toHaveBeenCalled()
  })

  it("starts a free flight in the sim's aircraft, tidying what the pilot typed", () => {
    expect(register()(IpcChannels.trackingStartFree, FREE_FLIGHT)).toBe(42)
    expect(tracking.startFree).toHaveBeenCalledWith({
      aircraftId: null,
      simRegistration: 'g-eupt',
      simIcaoType: 'A319',
      depIcao: 'EGLL',
      arrIcao: 'ZZZZ',
      flightNumber: 'BA1'
    })
    expect(releaseReplay).toHaveBeenCalled()
  })

  it('starts a free flight in a fleet aircraft, but not a retired or missing one', () => {
    const invoke = register()
    const aircraft = createAircraft(db, { registration: 'G-EUPT', icaoType: 'A319' })
    invoke(IpcChannels.trackingStartFree, { ...FREE_FLIGHT, aircraftId: aircraft.id })
    expect(tracking.startFree).toHaveBeenCalledWith(
      expect.objectContaining({ aircraftId: aircraft.id, simRegistration: null, simIcaoType: null })
    )
    retireAircraft(db, aircraft.id)
    expect(() => invoke(IpcChannels.trackingStartFree, { ...FREE_FLIGHT, aircraftId: aircraft.id })).toThrow()
    expect(() => invoke(IpcChannels.trackingStartFree, { ...FREE_FLIGHT, aircraftId: 999 })).toThrow()
    expect(() => invoke(IpcChannels.trackingStartFree, { ...FREE_FLIGHT, simRegistration: ' ' })).toThrow()
    expect(() => invoke(IpcChannels.trackingStartFree, { ...FREE_FLIGHT, simIcaoType: null })).toThrow()
    expect(tracking.startFree).toHaveBeenCalledTimes(1)
  })

  it('suggests a free flight from the sim aircraft and where it is', () => {
    const prefill = register()(IpcChannels.trackingGetFreeFlightPrefill, {
      atcId: 'G-EUPT',
      atcModel: 'A319',
      title: 'Airbus A319 British Airways',
      latitude: 51.4706,
      longitude: -0.4619
    })
    expect(prefill).toMatchObject({ suggestedDepIcao: 'EGLL', rememberedAircraftId: null })
  })

  it('answers with the flight mirrored from the sim PC on a client, which tracks nothing itself, and with its own otherwise', () => {
    const mirrored: { flightId: number; phase: 'cruise' }[] = [{ flightId: 3, phase: 'cruise' }]
    deps = { ...deps, mirroredActive: () => mirrored[0] ?? null }
    expect(register()(IpcChannels.trackingGetActive)).toEqual({ flightId: 3, phase: 'cruise' })
    mirrored.length = 0
    // Nothing mirrored: the controller's own answer, as on a host.
    tracking.getActive.mockReturnValue({ flightId: 9, phase: 'taxi' })
    expect(register()(IpcChannels.trackingGetActive)).toEqual({ flightId: 9, phase: 'taxi' })
  })

  it('tells the procedure store the flight changed after the sim PC’s own window sets an airport, so it suggests for the new one', () => {
    deps = { ...deps, onFlightsChanged: flightsChanged }
    const invoke = register()
    flightsChanged.mockClear()
    invoke(IpcChannels.trackingSetDestination, 'EGCC')
    expect(tracking.setDestination).toHaveBeenCalledWith('EGCC')
    expect(flightsChanged).toHaveBeenCalledTimes(1)
    invoke(IpcChannels.trackingSetDeparture, 'EGLL')
    expect(tracking.setDeparture).toHaveBeenCalledWith('EGLL')
    expect(flightsChanged).toHaveBeenCalledTimes(2)
  })

  it('does not tell it when the controller refuses the airport', () => {
    deps = { ...deps, onFlightsChanged: flightsChanged }
    tracking.setDestination.mockImplementationOnce(() => {
      throw new Error('Not a valid airport code')
    })
    const invoke = register()
    flightsChanged.mockClear()
    expect(() => invoke(IpcChannels.trackingSetDestination, 'x!')).toThrow('Not a valid airport code')
    expect(flightsChanged).not.toHaveBeenCalled()
  })

  describe('on a client, which sends flight commands to the sim PC', () => {
    const relay = {
      fly: vi.fn(() => Promise.resolve()),
      start: vi.fn(() => Promise.resolve()),
      finish: vi.fn(() => Promise.resolve()),
      stop: vi.fn(() => Promise.resolve()),
      cancel: vi.fn(() => Promise.resolve()),
      setDestination: vi.fn(() => Promise.resolve()),
      setDeparture: vi.fn(() => Promise.resolve()),
      startFree: vi.fn(() => Promise.resolve(7 as number | null))
    }

    function registerWithRelay(): ReturnType<typeof fakeIpc>['invoke'] {
      deps = { ...deps, relay }
      return register()
    }

    it('sends start, finish and stop to the sim PC and does nothing here', async () => {
      const invoke = registerWithRelay()
      await invoke(IpcChannels.trackingStart, 4)
      await invoke(IpcChannels.trackingFinish)
      await invoke(IpcChannels.trackingStop)
      expect(relay.start).toHaveBeenCalledWith(4)
      expect(relay.finish).toHaveBeenCalled()
      expect(relay.stop).toHaveBeenCalled()
      expect(tracking.start).not.toHaveBeenCalled()
      expect(tracking.finish).not.toHaveBeenCalled()
      expect(autoStartDetector.disarm).not.toHaveBeenCalled()
    })

    it('sends the airports of a free flight to the sim PC, for the flight it mirrors, and sets nothing here', async () => {
      deps = { ...deps, mirroredActive: () => ({ flightId: 3, phase: 'cruise' }) }
      const invoke = registerWithRelay()
      await invoke(IpcChannels.trackingSetDestination, 'EGCC')
      await invoke(IpcChannels.trackingSetDeparture, null)
      expect(relay.setDestination).toHaveBeenCalledWith(3, 'EGCC')
      expect(relay.setDeparture).toHaveBeenCalledWith(3, null)
      expect(tracking.setDestination).not.toHaveBeenCalled()
      expect(tracking.setDeparture).not.toHaveBeenCalled()
      expect(() => invoke(IpcChannels.trackingSetDestination, 5)).toThrow()
    })

    it('refuses to set an airport when the sim PC is tracking nothing this computer knows', () => {
      const invoke = registerWithRelay()
      expect(() => invoke(IpcChannels.trackingSetDestination, 'EGCC')).toThrow()
      expect(relay.setDestination).not.toHaveBeenCalled()
    })

    it('deletes only a finished or abandoned flight here: one still planned or being flown is the sim PC’s to end', () => {
      const invoke = registerWithRelay()
      const aircraftId = createAircraft(db, { registration: 'G-MACD', icaoType: 'A320' }).id
      for (const status of ['planned', 'active'] as const) {
        const flight = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC', status })
        expect(() => invoke(IpcChannels.flightDelete, flight.id)).toThrow('hasn’t finished')
        expect(getLiveFlight(db, flight.id)).toBeDefined()
      }
      const done = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC', status: 'completed' })
      invoke(IpcChannels.flightDelete, done.id)
      expect(getLiveFlight(db, done.id)).toBeUndefined()
    })

    it('plans a flight here and has the sim PC fly it, and cancels it there too', async () => {
      const invoke = registerWithRelay()
      const aircraftId = createAircraft(db, { registration: 'G-MACX', icaoType: 'A320' }).id
      const flight = (await invoke(IpcChannels.flightCreate, {
        aircraftId,
        depIcao: 'EGLL',
        arrIcao: 'EGCC'
      })) as { id: number }
      expect(relay.fly).toHaveBeenCalledWith(flight.id)
      await invoke(IpcChannels.flightCancel, flight.id)
      expect(relay.cancel).toHaveBeenCalledWith(flight.id)
    })

    it('leaves this computer as it was when the sim PC refuses a Fly: the other planned flights stay planned, and the new row is deleted (pre-release clean-up, step 5)', async () => {
      const invoke = registerWithRelay()
      const aircraftId = createAircraft(db, { registration: 'G-MACF', icaoType: 'A320' }).id
      const earlier = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGPH', status: 'planned' })
      relay.fly.mockRejectedValueOnce(
        new Error('That flight has already started, or was cancelled, on the sim PC.')
      )
      await expect(
        invoke(IpcChannels.flightCreate, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC' })
      ).rejects.toThrow('already started')
      // The flight that was planned before is still planned, and is not abandoned by a Fly that never took effect.
      expect(getFlight(db, earlier.id)?.status).toBe('planned')
      expect(getLiveFlight(db, earlier.id)).toBeDefined()
      // The new row is gone (deleted, which syncs like any other change), and nothing is armed for it.
      const planned = listFlightSummaries(db).filter((f) => f.status === 'planned')
      expect(planned.map((f) => f.id)).toEqual([earlier.id])
      expect(autoStartDetector.arm).not.toHaveBeenCalled()
      expect(sync).toHaveBeenCalled()
    })

    it('does the same when the sim PC cannot be reached: nothing changes here but the new row, which is deleted', async () => {
      const invoke = registerWithRelay()
      const aircraftId = createAircraft(db, { registration: 'G-MACU', icaoType: 'A320' }).id
      const earlier = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGPH', status: 'planned' })
      relay.fly.mockRejectedValueOnce(new Error('Not connected to the sim PC'))
      await expect(
        invoke(IpcChannels.flightCreate, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC' })
      ).rejects.toThrow('Not connected')
      expect(getFlight(db, earlier.id)?.status).toBe('planned')
      expect(
        listFlightSummaries(db)
          .filter((f) => f.status === 'planned')
          .map((f) => f.id)
      ).toEqual([earlier.id])
      expect(autoStartDetector.arm).not.toHaveBeenCalled()
    })

    it('does not abandon the other planned flights itself when the sim PC takes the Fly: the sim PC does, and syncs it back', async () => {
      const invoke = registerWithRelay()
      const aircraftId = createAircraft(db, { registration: 'G-MACV', icaoType: 'A320' }).id
      const earlier = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGPH', status: 'planned' })
      const flight = (await invoke(IpcChannels.flightCreate, {
        aircraftId,
        depIcao: 'EGLL',
        arrIcao: 'EGCC'
      })) as { id: number }
      expect(getFlight(db, earlier.id)?.status).toBe('planned')
      expect(autoStartDetector.arm).toHaveBeenCalledWith(flight.id, expect.anything(), 'EGLL')
    })

    it('deletes its own copy of a cancelled flight only once the sim PC has accepted, and keeps it when the sim PC refuses (audit M9)', async () => {
      const invoke = registerWithRelay()
      const aircraftId = createAircraft(db, { registration: 'G-MACY', icaoType: 'A320' }).id
      const flight = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC', status: 'planned' })

      relay.cancel.mockRejectedValueOnce(new Error('The flight is not planned'))
      await expect(invoke(IpcChannels.flightCancel, flight.id)).rejects.toThrow('The flight is not planned')
      expect(getFlight(db, flight.id)?.status).toBe('planned')
      expect(getLiveFlight(db, flight.id)).toBeDefined()
      expect(autoStartDetector.disarm).not.toHaveBeenCalled()
      expect(sync).not.toHaveBeenCalled()

      await invoke(IpcChannels.flightCancel, flight.id)
      expect(getLiveFlight(db, flight.id)).toBeUndefined()
      expect(autoStartDetector.disarm).toHaveBeenCalled()
    })

    it('keeps the flight when the sim PC cannot be reached to ask', async () => {
      const invoke = registerWithRelay()
      const aircraftId = createAircraft(db, { registration: 'G-MACZ', icaoType: 'A320' }).id
      const flight = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC', status: 'planned' })
      relay.cancel.mockRejectedValueOnce(new Error('Not connected to the sim PC'))
      await expect(invoke(IpcChannels.flightCancel, flight.id)).rejects.toThrow('Not connected')
      expect(getLiveFlight(db, flight.id)).toBeDefined()
    })

    it('offers no orphaned-flight prompt for the flight the sim PC is flying, and resume and discard leave it alone', () => {
      const aircraft = createAircraft(db, { registration: 'G-FLWN', icaoType: 'A320' })
      // The sim PC's active flight, synced into this client's database before it launched.
      const flown = createFlight(db, {
        aircraftId: aircraft.id,
        depIcao: 'EGLL',
        arrIcao: 'EGCC',
        status: 'active'
      })
      expect(getInProgressFlight(db)?.id).toBe(flown.id)
      const invoke = registerWithRelay()

      expect(invoke(IpcChannels.trackingGetOrphanedFlight)).toBeNull()
      invoke(IpcChannels.trackingResumeOrphaned, flown.id)
      invoke(IpcChannels.trackingDiscardOrphaned, flown.id)
      expect(tracking.resume).not.toHaveBeenCalled()
      expect(getLiveFlight(db, flown.id)?.status).toBe('active')
      expect(sync).not.toHaveBeenCalled()
    })

    it('sends a free flight to the sim PC with the fields tidied, and answers with the flight id here (or null)', async () => {
      const invoke = registerWithRelay()
      expect(await invoke(IpcChannels.trackingStartFree, FREE_FLIGHT)).toBe(7)
      expect(relay.startFree).toHaveBeenCalledWith({
        aircraftId: null,
        fields: {
          simRegistration: 'g-eupt',
          simIcaoType: 'A319',
          depIcao: 'EGLL',
          arrIcao: 'ZZZZ',
          flightNumber: 'BA1'
        }
      })
      relay.startFree.mockResolvedValueOnce(null)
      expect(await invoke(IpcChannels.trackingStartFree, FREE_FLIGHT)).toBeNull()
      // The flight is started on the sim PC, never here.
      expect(tracking.startFree).not.toHaveBeenCalled()
    })

    it('refuses a free flight whose fields are not right before asking the sim PC', () => {
      const invoke = registerWithRelay()
      for (const bad of [
        null,
        'x',
        { ...FREE_FLIGHT, depIcao: 'not a code!' },
        { ...FREE_FLIGHT, flightNumber: 'x'.repeat(40) },
        { ...FREE_FLIGHT, aircraftId: 1.5 },
        { ...FREE_FLIGHT, aircraftId: '3' }
      ]) {
        expect(() => invoke(IpcChannels.trackingStartFree, bad), JSON.stringify(bad)).toThrow()
      }
      expect(relay.startFree).not.toHaveBeenCalled()
    })
  })

  it('passes stop, finish and the active flight to the controller', () => {
    const invoke = register()
    invoke(IpcChannels.trackingStop)
    invoke(IpcChannels.trackingFinish)
    expect(invoke(IpcChannels.trackingGetActive)).toBeNull()
    expect(tracking.stop).toHaveBeenCalled()
    expect(tracking.finish).toHaveBeenCalled()
  })

  it('takes a departure or destination ICAO, or null, and rejects anything else', () => {
    const invoke = register()
    invoke(IpcChannels.trackingSetDestination, 'ZJSY')
    invoke(IpcChannels.trackingSetDeparture, null)
    expect(tracking.setDestination).toHaveBeenCalledWith('ZJSY')
    expect(tracking.setDeparture).toHaveBeenCalledWith(null)
    expect(() => invoke(IpcChannels.trackingSetDestination, 42)).toThrow()
    expect(() => invoke(IpcChannels.trackingSetDeparture, { icao: 'EGLL' })).toThrow()
  })

  it('offers the flight the last session left in progress, once, to resume or discard', () => {
    const aircraft = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320' })
    const left = createFlight(db, { aircraftId: aircraft.id, depIcao: 'VHHH', arrIcao: 'ZJSY' })
    const invoke = register()
    expect((invoke(IpcChannels.trackingGetOrphanedFlight) as Flight).id).toBe(left.id)

    invoke(IpcChannels.trackingResumeOrphaned, left.id + 1)
    invoke(IpcChannels.trackingDiscardOrphaned, left.id + 1)
    expect(tracking.resume).not.toHaveBeenCalled()
    expect(getInProgressFlight(db)?.id).toBe(left.id)

    invoke(IpcChannels.trackingDiscardOrphaned, left.id)
    expect(getInProgressFlight(db)).toBeUndefined()
    expect(sync).toHaveBeenCalled()
    expect(invoke(IpcChannels.trackingGetOrphanedFlight)).toBeNull()
    invoke(IpcChannels.trackingResumeOrphaned, left.id)
    expect(tracking.resume).not.toHaveBeenCalled()
  })

  it('resumes the flight left in progress', () => {
    const aircraft = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320' })
    const left = createFlight(db, { aircraftId: aircraft.id, depIcao: 'VHHH', arrIcao: 'ZJSY' })
    const invoke = register()
    invoke(IpcChannels.trackingResumeOrphaned, left.id)
    expect(tracking.resume).toHaveBeenCalledWith(left.id)
    expect(invoke(IpcChannels.trackingGetOrphanedFlight)).toBeNull()
  })

  it('replaces whatever was planned with a new flight, and arms auto-start where the aircraft is', () => {
    const invoke = register()
    const aircraft = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320' })
    const first = invoke(IpcChannels.flightCreate, {
      aircraftId: aircraft.id,
      depIcao: 'VHHH',
      arrIcao: 'ZJSY'
    }) as Flight
    const second = invoke(IpcChannels.flightCreate, {
      aircraftId: aircraft.id,
      depIcao: 'VHHH',
      arrIcao: 'RCTP'
    }) as Flight
    expect(tracking.stop).toHaveBeenCalledTimes(2)
    expect(getFlight(db, first.id)?.status).toBe('abandoned')
    expect(getInProgressFlight(db)?.id).toBe(second.id)
    expect(autoStartDetector.arm).toHaveBeenLastCalledWith(second.id, telemetry, 'VHHH')
    expect(sync).toHaveBeenCalledTimes(2)
  })

  it('cancels a planned flight, and stops tracking before deleting the tracked one', () => {
    const invoke = register()
    const aircraft = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320' })
    const planned = createFlight(db, { aircraftId: aircraft.id, depIcao: 'VHHH', arrIcao: 'ZJSY' })
    invoke(IpcChannels.flightCancel, planned.id)
    expect(getInProgressFlight(db)).toBeUndefined()
    expect(autoStartDetector.disarm).toHaveBeenCalled()

    invoke(IpcChannels.flightDelete, planned.id)
    expect(tracking.stop).not.toHaveBeenCalled()
    const tracked = createFlight(db, { aircraftId: aircraft.id, depIcao: 'VHHH', arrIcao: 'ZJSY' })
    tracking.getActive.mockReturnValue({ flightId: tracked.id })
    invoke(IpcChannels.flightDelete, tracked.id)
    expect(tracking.stop).toHaveBeenCalledTimes(1)
    expect(getInProgressFlight(db)).toBeUndefined()
    expect(sync).toHaveBeenCalledTimes(3)
  })

  it('refuses to cancel a flight that is no longer planned (the dialog was open while auto-start made it active), and a bad id, and deletes nothing (audit M9)', () => {
    const invoke = register()
    const aircraft = createAircraft(db, { registration: 'B-HSN', icaoType: 'A320' })
    const flight = createFlight(db, {
      aircraftId: aircraft.id,
      depIcao: 'VHHH',
      arrIcao: 'ZJSY',
      status: 'active'
    })

    expect(() => invoke(IpcChannels.flightCancel, flight.id)).toThrow('no longer planned')
    expect(() => invoke(IpcChannels.flightCancel, 99999)).toThrow('no longer planned')
    for (const bad of [0, -1, 1.5, '1', null]) expect(() => invoke(IpcChannels.flightCancel, bad)).toThrow()
    expect(getLiveFlight(db, flight.id)?.status).toBe('active')
    expect(sync).not.toHaveBeenCalled()
  })

  it('says the flight shown may have changed when one is planned, cancelled or deleted, once the new flight exists', () => {
    const invoke = register()
    const aircraft = createAircraft(db, { registration: 'B-HSL', icaoType: 'A320' })
    // The new flight must be there by the time the listener looks for the flight shown.
    let shownWhenAsked: number | undefined
    flightsChanged.mockImplementation(() => (shownWhenAsked = getInProgressFlight(db)?.id))
    const created = invoke(IpcChannels.flightCreate, {
      aircraftId: aircraft.id,
      depIcao: 'VHHH',
      arrIcao: 'ZJSY'
    }) as Flight
    expect(flightsChanged).toHaveBeenCalledTimes(1)
    expect(shownWhenAsked).toBe(created.id)

    invoke(IpcChannels.flightCancel, created.id)
    expect(flightsChanged).toHaveBeenCalledTimes(2)
    expect(shownWhenAsked).toBeUndefined()

    invoke(IpcChannels.flightDelete, created.id)
    expect(flightsChanged).toHaveBeenCalledTimes(3)
  })

  it('reports and applies the aircraft location revert when its latest flight is deleted', () => {
    const invoke = register()
    const aircraft = createAircraft(db, { registration: 'B-HSM', icaoType: 'A320' })
    const flown = createFlight(db, { aircraftId: aircraft.id, depIcao: 'WSSS', arrIcao: 'EGLL' })
    startFlight(db, flown.id, 10000)
    completeFlight(db, flown.id, 9000)

    expect(invoke(IpcChannels.flightDeleteLocationImpact, flown.id)).toEqual({
      currentIcao: 'EGLL',
      revertIcao: 'WSSS'
    })
    invoke(IpcChannels.flightDelete, flown.id, true)
    expect(getAircraftById(db, aircraft.id)?.currentIcao).toBe('WSSS')
    expect(invoke(IpcChannels.flightDeleteLocationImpact, flown.id)).toBeNull()
  })

  it('links a fleet aircraft to a free flight flown without one, only once', () => {
    const invoke = register()
    const aircraft = createAircraft(db, { registration: 'G-EUPT', icaoType: 'A319' })
    const retired = createAircraft(db, { registration: 'G-EUPA', icaoType: 'A319' })
    retireAircraft(db, retired.id)
    const free = createFreeFlight(db, {
      aircraftId: null,
      simRegistration: 'g-eupt',
      simIcaoType: 'A319',
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      flightNumber: null,
      fuelOutKg: 5000
    })
    expect(() => invoke(IpcChannels.flightLinkAircraft, 999, aircraft.id)).toThrow('Flight 999 not found')
    expect(() => invoke(IpcChannels.flightLinkAircraft, free.id, retired.id)).toThrow()
    expect(() => invoke(IpcChannels.flightLinkAircraft, free.id, 999)).toThrow()
    expect((invoke(IpcChannels.flightLinkAircraft, free.id, aircraft.id) as Flight).aircraftId).toBe(
      aircraft.id
    )
    expect(() => invoke(IpcChannels.flightLinkAircraft, free.id, aircraft.id)).toThrow()
    expect(sync).toHaveBeenCalledTimes(1)
    expect(rescore).toHaveBeenCalledTimes(1)
  })

  it('links a new flight to its scheduled flight only when the aircraft and route match a row still waiting for Fly now', () => {
    const invoke = register()
    const plane = createAircraft(db, { registration: 'G-XWIN', icaoType: 'A320' })
    const other = createAircraft(db, { registration: 'G-OTHR', icaoType: 'A320' })
    const row = createScheduledFlight(db, {
      aircraftId: plane.id,
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      scheduledOutUtc: '2031-04-05T07:30:00.000Z'
    })
    const plan = { aircraftId: plane.id, depIcao: 'EGLL', arrIcao: 'EGCC', scheduledFlightUuid: row.uuid }
    const refused = 'no longer available for this plan'
    expect(() => invoke(IpcChannels.flightCreate, { ...plan, aircraftId: other.id })).toThrow(refused)
    expect(() => invoke(IpcChannels.flightCreate, { ...plan, depIcao: 'EGKK' })).toThrow(refused)
    expect(() => invoke(IpcChannels.flightCreate, { ...plan, arrIcao: 'EGPH' })).toThrow(refused)
    expect(() => invoke(IpcChannels.flightCreate, { ...plan, scheduledFlightUuid: 42 })).toThrow(refused)
    expect(() => invoke(IpcChannels.flightCreate, { ...plan, scheduledFlightUuid: 'missing' })).toThrow(
      refused
    )
    expect(getInProgressFlight(db)).toBeUndefined()

    invoke(IpcChannels.flightCreate, plan)
    expect(getScheduledFlightByUuid(db, row.uuid)?.state).toBe('in-dispatch')
    // Once linked, the row is in Dispatch and can't start a second flight.
    expect(() => invoke(IpcChannels.flightCreate, plan)).toThrow(refused)
  })

  it('refuses a retired aircraft for a new flight, the same as a deleted one', () => {
    const invoke = register()
    const retired = createAircraft(db, { registration: 'G-OLD', icaoType: 'A320' })
    retireAircraft(db, retired.id)
    expect(() =>
      invoke(IpcChannels.flightCreate, { aircraftId: retired.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
    ).toThrow('not found or retired')
    expect(tracking.stop).not.toHaveBeenCalled()
    expect(getInProgressFlight(db)).toBeUndefined()
    expect(sync).not.toHaveBeenCalled()
  })

  it('refuses a deleted fleet aircraft for a free flight, a new flight, or a link', () => {
    const invoke = register()
    const gone = createAircraft(db, { registration: 'G-GONE', icaoType: 'A320' })
    deleteAircraft(db, gone.id)
    const free = createFreeFlight(db, {
      aircraftId: null,
      simRegistration: 'g-eupt',
      simIcaoType: 'A319',
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      flightNumber: null,
      fuelOutKg: 5000
    })
    expect(() => invoke(IpcChannels.trackingStartFree, { ...FREE_FLIGHT, aircraftId: gone.id })).toThrow()
    expect(() =>
      invoke(IpcChannels.flightCreate, { aircraftId: gone.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
    ).toThrow()
    expect(() => invoke(IpcChannels.flightLinkAircraft, free.id, gone.id)).toThrow()
    expect(() =>
      invoke(IpcChannels.flightCreate, { aircraftId: 999, depIcao: 'EGLL', arrIcao: 'EGCC' })
    ).toThrow()
    expect(tracking.startFree).not.toHaveBeenCalled()
    expect(tracking.stop).not.toHaveBeenCalled()
    expect(getFlight(db, free.id)?.aircraftId).toBeNull()
    expect(sync).not.toHaveBeenCalled()
  })
})
