/**
 * One writer of `procedureSelection` in each state (winglog-backend's docs/plans/flight-test-findings-2026-11-13.md, step 9, option 1, decided
 * 2026-12-01), with a real hub, the real procedure store on a database, the real link to a fake sim PC and the real mapper.
 *
 * - While the sim PC flies a flight it owns the choice: the twin's store holds nothing (start-procedure-selection.ts) and the box shows the sim
 *   PC's value.
 * - Otherwise the twin's own store owns the choice for the flight it shows, and the sim PC's value for the same topic is not shown.
 *
 * Before, the link republished the sim PC's value in both states, so in the second the sim PC's older value replaced the twin's newer pick.
 * The taxi line has one writer only: a twin starts no taxi service (flight-services.test.ts).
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
import { followHostFlight } from './client-follow'
import { FlightMirror, mapFlightTopic } from './flight-mirror'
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

const FLYING = { flight: { flightId: 7, uuid: 'host-flight', tracking: true }, trackPoints: [] }
const HOST_VALUE = { sidIdent: 'OLD1A' }

/** A twin with a planned flight whose row holds the pick made on it, linked to a sim PC. */
function setup() {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
  createFlight(db, { aircraftId, depIcao: 'VHHH', arrIcao: 'ZJSY', selectedSidIdent: 'NEW1A' })
  const hub = new LiveHub()
  const mirror = new FlightMirror(() => 3)
  const tracking = Object.assign(new EventEmitter(), { getActive: () => undefined })
  const store = startProcedureSelection(fakeIpc().ipcMain, {
    db,
    onWrite: () => undefined,
    hostFlying: () => mirror.hostTracking(),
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
    store: { load: () => Promise.resolve(null), save: () => Promise.resolve(), clear: () => undefined },
    createSocket: () => socket,
    deviceName: 'WingLog on MAC',
    onStatus: () => undefined,
    mapTopic: (topic, payload) => mapFlightTopic(mirror, topic, payload),
    onFlight: followHostFlight(mirror, store, hub)
  })
  link.pair('192.168.1.20:5051', '123456')
  socket.open()
  socket.hear({ t: 'paired', token: 't' })
  socket.hear({ t: 'snapshot', topics: {}, flight: null })
  return { hub, store, socket }
}

describe('one writer of procedureSelection on a twin, in each state', () => {
  it('the sim PC flies nothing: the twin’s own store writes it, and the sim PC’s value, from a topic or a link snapshot, is not shown', () => {
    const { hub, store, socket } = setup()
    expect(store.current()?.sidIdent).toBe('NEW1A')
    expect(hub.snapshot().procedureSelection?.sidIdent).toBe('NEW1A')
    socket.hear({ t: 'topic', name: 'procedureSelection', payload: HOST_VALUE })
    expect(hub.snapshot().procedureSelection?.sidIdent).toBe('NEW1A')
    socket.hear({ t: 'snapshot', topics: { procedureSelection: HOST_VALUE }, flight: null })
    expect(hub.snapshot().procedureSelection?.sidIdent).toBe('NEW1A')
  })

  it('the sim PC flies a flight: the sim PC’s value is shown, even when its flight message comes after it, and the twin’s store holds nothing', () => {
    const { hub, store, socket } = setup()
    socket.hear({ t: 'topic', name: 'procedureSelection', payload: HOST_VALUE })
    expect(hub.snapshot().procedureSelection?.sidIdent).toBe('NEW1A')
    socket.hear({ t: 'flight', flight: FLYING })
    expect(hub.snapshot().procedureSelection).toEqual(HOST_VALUE)
    expect(store.current()).toBeUndefined()
    socket.hear({ t: 'topic', name: 'procedureSelection', payload: { sidIdent: 'NEW2B' } })
    expect(hub.snapshot().procedureSelection).toEqual({ sidIdent: 'NEW2B' })
  })

  it('the sim PC stops flying: the twin’s own choice is shown again, in place of the sim PC’s last one', () => {
    const { hub, store, socket } = setup()
    socket.hear({ t: 'flight', flight: FLYING })
    socket.hear({ t: 'topic', name: 'procedureSelection', payload: HOST_VALUE })
    expect(hub.snapshot().procedureSelection).toEqual(HOST_VALUE)
    socket.hear({ t: 'flight', flight: null })
    expect(store.current()?.sidIdent).toBe('NEW1A')
    expect(hub.snapshot().procedureSelection?.sidIdent).toBe('NEW1A')
  })
})
