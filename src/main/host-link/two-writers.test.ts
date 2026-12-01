/**
 * Two writers for one topic (winglog-backend's docs/plans/flight-test-findings-2026-11-13.md, step 9), proven with a real hub, the real procedure
 * store on a database, and the real link to a fake sim PC.
 *
 * A twin's own procedure store publishes `procedureSelection` into the twin's hub, and the link republishes the sim PC's value of the same topic
 * into the same hub. While the sim PC is flying a flight the twin's store holds nothing (start-procedure-selection.ts), so there is one writer. While
 * the sim PC is NOT flying, the twin's store owns the choice for the flight it shows (a planned one), and so does the sim PC's store for the same
 * flight, so there are two. The taxi line has one writer only: a twin starts no taxi service (flight-services.test.ts).
 */
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { LinkSocket } from '@shared/lan-connection'
import { createAircraft } from '../db/aircraft-repo'
import { createDb } from '../db/client'
import { createFlight } from '../db/flight-repo'
import { fakeIpc } from '../ipc/fake-ipc'
import { LiveHub } from '../live/LiveHub'
import { startProcedureSelection } from '../procedures/start-procedure-selection'
import { HostLink } from './HostLink'

vi.mock('../logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

/** A socket the test drives: what the sim PC "says". */
class FakeSocket implements LinkSocket {
  readyState = 1
  onopen: ((event: never) => void) | null = null
  onmessage: ((event: never) => void) | null = null
  onclose: ((event: never) => void) | null = null
  send(): void {}
  close(): void {}
  open(): void {
    this.onopen?.(undefined as never)
  }
  hear(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) } as never)
  }
}

/** A twin with a planned flight whose row holds the pick made on it, linked to a sim PC that is not flying. */
function setup() {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
  createFlight(db, { aircraftId, depIcao: 'VHHH', arrIcao: 'ZJSY', selectedSidIdent: 'NEW1A' })
  const hub = new LiveHub()
  const tracking = Object.assign(new EventEmitter(), { getActive: () => undefined })
  const store = startProcedureSelection(fakeIpc().ipcMain, {
    db,
    onWrite: () => undefined,
    // The sim PC is not flying: this computer's store owns the choice for the flight it shows.
    hostFlying: () => false,
    liveHub: hub,
    trackingController: tracking as never,
    navdata: {
      listApproaches: () => [],
      getProcedureWaypoints: () => [],
      onAirportRefreshed: () => () => undefined
    }
  })
  const socket = new FakeSocket()
  const link = new HostLink({
    hub,
    store: {
      load: () => Promise.resolve(null),
      save: () => Promise.resolve(),
      clear: () => undefined
    },
    createSocket: () => socket,
    deviceName: 'WingLog on MAC',
    onStatus: () => undefined
  })
  link.pair('192.168.1.20:5051', '123456')
  socket.open()
  socket.hear({ t: 'paired', token: 't' })
  socket.hear({ t: 'snapshot', topics: {}, flight: null })
  return { hub, store, socket }
}

describe('a twin and the sim PC both write procedureSelection while the sim PC is not flying', () => {
  it('the twin’s store holds the pick made on its row, and publishes it into its hub', () => {
    const { hub, store } = setup()
    expect(store.current()?.sidIdent).toBe('NEW1A')
    expect(hub.snapshot().procedureSelection?.sidIdent).toBe('NEW1A')
  })

  it('the sim PC’s older value for the same topic replaces the twin’s newer pick in the twin’s hub, and so in the box its window shows', () => {
    const { hub, store, socket } = setup()
    // The sim PC's store still holds the choice from before the sync reached it, and publishes it (a reconnect snapshot, or its next change).
    socket.hear({ t: 'topic', name: 'procedureSelection', payload: { sidIdent: 'OLD1A' } })
    // The store still has the new pick; the hub, which the window reads, has the old one.
    expect(store.current()?.sidIdent).toBe('NEW1A')
    expect(hub.snapshot().procedureSelection?.sidIdent).toBe('OLD1A')
  })

  // The wanted behaviour, written as a test that fails today: the twin's box does not go back to a value its own store has moved on from. It
  // passes once one of the two writers goes (see the plan's step 9: the options). Vitest then reports it as unexpectedly passing, to be changed to `it`.
  it.fails('the twin’s box keeps the pick of its own store when the sim PC’s older value arrives', () => {
    const { hub, socket } = setup()
    socket.hear({ t: 'topic', name: 'procedureSelection', payload: { sidIdent: 'OLD1A' } })
    expect(hub.snapshot().procedureSelection?.sidIdent).toBe('NEW1A')
  })
})
