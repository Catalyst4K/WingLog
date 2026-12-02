/**
 * Where a WebSocket upgrade goes (winglog-backend's docs/plans/pre-release-cleanup.md, step 4, audit L12). On the plain side that is the phone's
 * server. On the TLS side the twin's token travels in the upgrade request, inside TLS (`Authorization: Bearer <token>`): a token that belongs to a
 * paired twin goes to the twin's server (large frames), none goes to the server that only pairs (small frames), and a token that belongs to no
 * twin is refused before any frame.
 */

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
