/** One connected socket and what is known of it, and the rate limit's bucket it spends from (split out of LanServer.ts). */

import type { WebSocket } from 'ws'
import type { LanQueryLane } from '@shared/lan-queries'
import type { LanDeviceKind } from '@shared/ipc'

/** How many messages one socket may send in a burst (a token bucket's size). */
export const RATE_BURST = 40

/** How many messages a second one socket may keep sending (the bucket's refill). */
export const RATE_PER_SECOND = 20

/** A socket that keeps sending this many times the rate after it is told to wait is closed as abusive. */
export const ABUSE_FACTOR = 5

/** A connected socket and what is known of it. */
export interface Client {
  socket: WebSocket
  /** The network address it connected from. */
  address: string | undefined
  /** Whether it connected over TLS: only a twin may, and a twin may only. */
  secure: boolean
  deviceId: number | null
  /** How much was still waiting to be sent to it just after the last ping, in bytes. */
  queuedAtPing?: number
  /** True once this end has closed the socket (the device was removed, or its kind switched off): anything it still sends is ignored. */
  closing?: boolean
  /**
   * True for a socket on the TLS side that came with no token in its upgrade request: it may only pair (or, from a twin on an older WingLog, say hello,
   * which is answered by closing it). Its frames are capped at the small limit.
   */
  pairingOnly: boolean
  /** The hash of the token a twin sent in its upgrade request: its hello must carry the same token. Null for a phone and for a pairing-only socket. */
  headerTokenHash: string | null
  /** What the device is, once it is let in. */
  kind: LanDeviceKind | null
  /** The rate limit's token bucket: messages the socket may still send now, and when it was last topped up. */
  tokens: number
  refilledAt: number
  /** Messages refused in the current second, to tell a burst from abuse. */
  refused: number
  refusedSince: number
  /** Queries asked and not yet answered, by lane. */
  pending: Record<LanQueryLane, number>
  /** Messages refused as busy since the last heartbeat, for the log. */
  busyRefusals: number
  /** When each report from the device was last written to the log. */
  reportedAt: Map<string, number>
  /** False from a ping until its pong: a socket still false at the next ping is dead (a locked phone, a dropped Wi-Fi). */
  alive: boolean
  authTimer: NodeJS.Timeout
}

/**
 * @param init What the upgrade settled: the socket, where it came from, whether it is on the TLS side, whether it may only pair, and the token hash it came with.
 * @param init.socket The socket.
 * @param init.address The network address it connected from.
 * @param init.secure Whether it connected over TLS.
 * @param init.pairingOnly Whether it came with no token and may only pair.
 * @param init.headerTokenHash The hash of the token in its upgrade request, or null.
 * @param now The time, in milliseconds.
 * @param authTimeoutMs How long it may stay unauthenticated; it is closed after that.
 * @returns A new, unauthenticated client with a full bucket.
 */
export function newClient(
  init: {
    socket: WebSocket
    address: string | undefined
    secure: boolean
    pairingOnly: boolean
    headerTokenHash: string | null
  },
  now: number,
  authTimeoutMs: number
): Client {
  return {
    ...init,
    deviceId: null,
    kind: null,
    tokens: RATE_BURST,
    refilledAt: now,
    refused: 0,
    refusedSince: now,
    pending: { fast: 0, slow: 0 },
    busyRefusals: 0,
    reportedAt: new Map(),
    alive: true,
    authTimer: setTimeout(() => init.socket.close(), authTimeoutMs)
  }
}

/**
 * Spends one message from the socket's bucket: it holds RATE_BURST and fills at RATE_PER_SECOND.
 *
 * @param client The socket.
 * @param now The time, in milliseconds.
 * @returns False when the bucket is empty and the message is over the limit.
 */
export function takeToken(client: Client, now: number): boolean {
  const elapsed = Math.max(0, now - client.refilledAt)
  client.tokens = Math.min(RATE_BURST, client.tokens + (elapsed * RATE_PER_SECOND) / 1000)
  client.refilledAt = now
  if (client.tokens < 1) return false
  client.tokens -= 1
  return true
}

/**
 * Whether a socket is to be dropped as gone: it answered nothing since the last ping and took nothing that was waiting for it. A pong
 * queues behind a long send, so on a slow link a device can be silent for longer than a ping round and still be receiving.
 *
 * @param client The socket, with what was waiting just after the last ping.
 * @returns True when it has gone quiet.
 */
export function hasGoneQuiet(client: {
  alive: boolean
  queuedAtPing?: number
  socket: { bufferedAmount: number }
}): boolean {
  return !client.alive && !(client.socket.bufferedAmount < (client.queuedAtPing ?? 0))
}

/**
 * Closes a socket this end wants nothing more from: its device was removed or its kind switched off. The socket stays open for up to half
 * a minute if the device ignores the close, so it is marked and listened to no more.
 *
 * @param client The socket.
 * @param code The close code, when the usual one is not wanted.
 */
export function closeForGood(client: Client, code?: number): void {
  client.closing = true
  client.socket.close(code)
}

/**
 * The answers for lists that never change while the app runs, each turned into text once: the airfields are megabytes, and a device may
 * ask for them again and again.
 *
 * @returns Makes the result message for one query's id and list.
 */
export function keptAnswers(): (id: number, data: object) => string {
  const texts = new WeakMap<object, string>()
  return (id, data) => {
    let text = texts.get(data)
    if (text === undefined) texts.set(data, (text = JSON.stringify(data)))
    return `{"t":"result","id":${id},"data":${text}}`
  }
}
