import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { IpcChannels } from '@shared/ipc'
import { createAircraft } from './db/aircraft-repo'
import { createDb, type WingLogDb } from './db/client'
import { createFlight } from './db/flight-repo'
import { createLanding } from './db/landing-repo'
import { landing } from './db/schema'
import { fakeIpc } from './ipc/fake-ipc'
import { startLogbookServices } from './logbook-services'
import { DATA_CHANGED_DELAY_MS } from './window/data-changed'

vi.mock('./logging/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('electron', () => ({ app: {}, dialog: {}, BrowserWindow: {} }))

describe('startLogbookServices', () => {
  let db: WingLogDb
  const send = vi.fn()
  const scheduleBackgroundSync = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    db = createDb(':memory:').db
    migrate(db, { migrationsFolder: 'drizzle' })
    const aircraftId = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' }).id
    const flightId = createFlight(db, { aircraftId, depIcao: 'EGCC', arrIcao: 'EGLL' }).id
    createLanding(db, {
      flightId,
      seq: 1,
      icao: 'EGLL',
      touchdownTsUtc: '2026-09-12T12:00:00.000Z',
      verticalSpeedMs: -1.8,
      gForce: 1.3,
      pitchDeg: -4,
      bankDeg: 0,
      headingTrueDeg: 270,
      indicatedAirspeedMs: 70,
      groundSpeedMs: 68,
      windSpeedMs: 5,
      windDirectionDeg: 260,
      headwindMs: 4,
      crosswindMs: 1,
      crabDeg: 1,
      runwayIdent: '27L',
      distanceFromThresholdM: 420,
      centrelineOffsetM: 3,
      flapSetting: 3,
      touchdownSource: 'derived',
      runwaySource: 'database'
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  function start(isSimPc: boolean): ReturnType<typeof startLogbookServices> {
    return startLogbookServices(fakeIpc().ipcMain, {
      db,
      window: { isDestroyed: () => false, webContents: { send } } as never,
      isSimPc,
      scheduleBackgroundSync,
      liveTrack: () => []
    })
  }
  const score = (): string | null => db.select().from(landing).get()!.scoreJson

  it('scores what has no score at once on the sim PC, and tells the cloud copy and the window', () => {
    start(true)

    expect(score()).not.toBeNull()
    expect(scheduleBackgroundSync).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(DATA_CHANGED_DELAY_MS)
    expect(send).toHaveBeenCalledWith(IpcChannels.dataChanged)
  })

  it('works nothing out on a client', () => {
    start(false).rescoreLandings()

    expect(score()).toBeNull()
    expect(scheduleBackgroundSync).not.toHaveBeenCalled()
  })

  it('scores again and tells the window when a twin’s push has landed', () => {
    const services = start(true)
    vi.advanceTimersByTime(DATA_CHANGED_DELAY_MS)
    send.mockClear()
    db.update(landing).set({ scoreJson: null }).run()

    services.onTwinChange()
    vi.advanceTimersByTime(DATA_CHANGED_DELAY_MS)

    expect(score()).not.toBeNull()
    expect(send).toHaveBeenCalledWith(IpcChannels.dataChanged)
  })
})
