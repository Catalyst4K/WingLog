/**
 * Where a WebSocket upgrade goes (winglog-backend's docs/plans/pre-release-cleanup.md, step 4, audit L12). On the plain side that is the phone's
 * server. On the TLS side the twin's token travels in the upgrade request, inside TLS (`Authorization: Bearer <token>`): a token that belongs to a
 * paired twin goes to the twin's server (large frames), none goes to the server that only pairs (small frames), and a token that belongs to no
 * twin is refused before any frame.
 */

import { WebSocketServer } from 'ws'
import type { LanDeviceKind } from '@shared/ipc'
import { isDeviceToken } from '@shared/device-token'
import { hashToken } from './pairing'

/** Where an upgrade goes. */
export type UpgradeRoute =
  | { side: 'plain' }
  | { side: 'pairing' }
  /** `tokenHash` is the hash of the token it came with: its hello must carry the same token. */
  | { side: 'twin'; tokenHash: string }
  | { side: 'refused' }

/**
 * @param header An `Authorization` header.
 * @returns The device token in `Bearer <token>`, or null when it is anything else (a token is URL-safe base64, at most 64 characters).
 */
export function bearerToken(header: string): string | null {
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : null
  return isDeviceToken(token) ? token : null
}

/**
 * @param secure Whether the upgrade came over TLS.
 * @param header The request's `Authorization` header, if it had one.
 * @param find Looks a device up by the hash of its token.
 * @returns Where it goes.
 */
export function routeUpgrade(
  secure: boolean,
  header: string | undefined,
  find: (tokenHash: string) => { kind: LanDeviceKind } | null
): UpgradeRoute {
  if (!secure) return { side: 'plain' }
  if (header === undefined) return { side: 'pairing' }
  const token = bearerToken(header)
  const tokenHash = token === null ? null : hashToken(token)
  const device = tokenHash === null ? null : find(tokenHash)
  return tokenHash !== null && device?.kind === 'twin' ? { side: 'twin', tokenHash } : { side: 'refused' }
}

/** Most open sockets at once. */
export const MAX_SOCKETS = 8
/** Sockets beyond MAX_SOCKETS kept for twins that prove themselves with their token, so strangers filling every other slot cannot lock a twin out (audit S2). */
export const TWIN_RESERVE_SOCKETS = 4
/** Most sockets one address may have open without having paired or said hello, so one device on the network can't fill every slot. */
export const MAX_UNAUTHENTICATED_PER_ADDRESS = 4

/**
 * @param clients The open sockets.
 * @param twin Whether the upgrade came with a paired twin's token.
 * @param address The address it came from.
 * @returns The status to refuse it with when there is no room, or null. A twin may use the reserve past the cap strangers fill; anyone else
 *   is held to the cap on all sockets and to the cap on sockets from one address that have not said who they are.
 */
export function slotsRefusal(
  clients: Iterable<{ deviceId: number | null; address: string | undefined; headerTokenHash: string | null }>,
  twin: boolean,
  address: string | undefined
): string | null {
  const all = [...clients]
  if (twin) return all.length >= MAX_SOCKETS + TWIN_RESERVE_SOCKETS ? '503 Service Unavailable' : null
  if (all.length >= MAX_SOCKETS) return '503 Service Unavailable'
  const waiting = all.filter(
    (c) => c.deviceId === null && c.address === address && c.headerTokenHash === null
  ).length
  return waiting >= MAX_UNAUTHENTICATED_PER_ADDRESS ? '429 Too Many Requests' : null
}

/** How long a socket that ignores a close is kept: `ws` waits half a minute unless told. */
const CLOSE_TIMEOUT_MS = 2000

/**
 * The WebSocket servers an upgrade is handed to.
 *
 * @param maxBytes The largest message a phone or an unpaired socket may send.
 * @param twinMaxBytes The largest a paired twin may.
 * @returns One server per side.
 */
export function createSocketServers(
  maxBytes: number,
  twinMaxBytes: number
): { plain: WebSocketServer; secure: WebSocketServer; pairing: WebSocketServer } {
  const server = (maxPayload: number): WebSocketServer =>
    new WebSocketServer({ noServer: true, maxPayload, ...{ closeTimeout: CLOSE_TIMEOUT_MS } })
  return {
    plain: server(maxBytes),
    secure: server(twinMaxBytes),
    // A stranger on the TLS side, with no token in its upgrade request, gets the small limit like a phone: it can only pair.
    pairing: server(maxBytes)
  }
}
