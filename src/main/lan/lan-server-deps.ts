/**
 * What the second-screen server (`LanServer.ts`) is given to work with: it reads no database or file itself.
 */

import type { LiveCommand } from '@shared/live'
import type { LanDeviceKind } from '@shared/ipc'
import type { LiveHub } from '../live/LiveHub'
import type { HostIdentity } from './host-identity-store'

/** One file the page needs. */
export interface StaticFile {
  type: string
  body: Buffer | string
}

/** What the server is given to work with. */
export interface LanServerDeps {
  hub: Pick<LiveHub, 'subscribe' | 'snapshot'>
  /** The commands a device may send (BeyondATC and GSX only). */
  commands: Partial<Record<LiveCommand, (...args: unknown[]) => void>>
  devices: {
    add(name: string, tokenHash: string, kind: LanDeviceKind): number
    find(tokenHash: string): { id: number; kind: LanDeviceKind } | null
    touch(id: number): void
    /** Revokes a device (the same as the Settings button does), so its token stops working. @returns True when it was revoked now. */
    revoke(id: number): boolean
    /** Forgets what was kept for a device that was revoked. Called after its sockets are dropped, so a failure here cannot leave one open. */
    forget(id: number): void
  }
  /** Which kinds of device may pair and connect now (each has its own switch); both when left out (tests). */
  enabledKinds?(): Record<LanDeviceKind, boolean>
  /** The active flight's route and waypoints, read-only, for a device that connects (null when there is none). */
  flight(): unknown
  /** Read-only lookups a device may ask for (airfields, taxi charts, stands), each checking its own argument. */
  queries: Record<string, (...args: unknown[]) => unknown>
  /**
   * Twin-only lookups that need to know which device is asking (sync, which leaves a twin's own pushes out of what it is given and marks where
   * a pushed row came from). The server passes the device's id first; no other lookup is given it. A name here is also in TWIN_ONLY_QUERIES.
   */
  deviceQueries?: Record<string, (deviceId: number, ...args: unknown[]) => unknown>
  /** A cheap text that changes when `flight()` would answer differently (the flight shown, or its saved details). */
  flightKey?(): string
  /** Called when the flight shown, or its saved details, changed (as `flightKey` told), so what is built from it can be built again. */
  onFlightChanged?(): void
  /** A page file for a path such as `/` or `/app.js`, or null. */
  staticFile(path: string): StaticFile | null
  now(): number
  /** The sync protocol version this computer speaks. A twin's hello says its own; when they differ the twin is let in all the same, and the device list says which computer to update. Left out in tests that do not compare. */
  syncVersion?: number
  /** The newest migration this computer's database has applied (`localSyncVersion`): a twin on another one cannot sync either. */
  syncSchema?: number
  /** How long a socket may stay unauthenticated; `AUTH_TIMEOUT_MS` when left out (tests shorten it). */
  authTimeoutMs?: number
  /** How often sockets are pinged; `HEARTBEAT_MS` when left out (tests shorten it). */
  heartbeatMs?: number
  /**
   * The sim PC's TLS identity, read (or made) each time the server starts. Twins connect only over TLS with it; with none (it is left out, or
   * returns null because this computer cannot keep a key safely) only phones can connect. A failure to load it counts as none.
   */
  identity?(): Promise<HostIdentity | null>
}
