import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { IpcChannels, type LanFlightSnapshot } from '@shared/ipc'
import { startClientServices } from './client-services'
import { createDb } from './db/client'
import { flightMirrorFor } from './host-link/flight-mirror'

/** What startClientServices hands the link: the test calls it as the link does when a flight message comes. */
const link = vi.hoisted(() => ({
  onFlight: undefined as ((flight: LanFlightSnapshot | null, track: () => []) => void) | undefined
}))

vi.mock('electron', () => ({
  app: { getPath: () => '.' },
  ipcMain: {},
  powerMonitor: { on: vi.fn() },
  shell: {}
}))
vi.mock('./logging/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }))
vi.mock('./logging/on-quit', () => ({ onQuit: vi.fn() }))
vi.mock('./host-link/client-ipc', () => ({ registerHostLinkHandlers: vi.fn() }))
vi.mock('./host-link/client-local-handlers', () => ({ registerClientLocalHandlers: vi.fn() }))
vi.mock('./host-link/host-link-store', () => ({ fileHostLinkStore: vi.fn() }))
vi.mock('./host-link/HostLink', () => ({
  HostLink: class {
    constructor(deps: { onFlight: NonNullable<typeof link.onFlight> }) {
      link.onFlight = deps.onFlight
    }
    start = async (): Promise<void> => undefined
    getStatus = (): { state: string } => ({ state: 'connected' })
    stop = (): void => undefined
  }
}))

describe('a second computer: the sim PC’s flight changes', () => {
  const send = vi.fn()
  let mirror: ReturnType<typeof flightMirrorFor>

  beforeEach(() => {
    vi.useFakeTimers()
    send.mockClear()
    const { db } = createDb(':memory:')
    migrate(db, { migrationsFolder: 'drizzle' })
    mirror = flightMirrorFor(db)
    startClientServices({
      liveHub: { publish: vi.fn(), snapshot: () => ({}) } as never,
      window: { isDestroyed: () => false, webContents: { send } } as never,
      handled: { claimed: new Set<string>(), has: () => false } as never,
      db,
      dbPath: ':memory:',
      mirror,
      relay: { bind: vi.fn() } as never,
      selection: { refresh: vi.fn(), current: () => undefined } as never
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // Flight 458: the flight message saying the flight had ended came after the last sync, and Track kept the finished flight
  // until the page was left. The window reads the tracked flight again only when it is told its data changed.
  it('takes the message up and tells the window, so Track reads the tracked flight again', () => {
    link.onFlight!(
      { flight: { flightId: 7, uuid: 'u', tracking: true } } as unknown as LanFlightSnapshot,
      () => []
    )
    vi.advanceTimersByTime(1000)

    expect(mirror.hostTracking()).toBe(true)
    expect(send).toHaveBeenCalledWith(IpcChannels.dataChanged)
  })
})
