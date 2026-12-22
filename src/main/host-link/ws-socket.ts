/**
 * Opens the `ws` client as the `LinkSocket` the shared connection logic expects (the browser's WebSocket has the same shape), over TLS
 * with the sim PC's certificate checked by its pin (winglog-backend's docs/plans/security-audit-v2.md, step 22). This file is the only place
 * the certificate is checked.
 */

import { connect, type ConnectionOptions, type TLSSocket } from 'node:tls'
import WebSocket from 'ws'
import { isHomeNetworkAddress } from '@shared/host-address'
import type { LinkSocket } from '@shared/lan-connection'
import { certificatePin } from '../lan/host-certificate'
import { logger } from '../logging/logger'

/** Why a connection was refused before anything was sent over it. */
export type SocketRefusal = 'certificate-changed'

/** What the twin knows of the sim PC's certificate, and how it is told what the connection found. */
export interface SocketPin {
  /** The pin the certificate must have, or null on a pairing connection from typed text, which accepts the one shown and reports it. */
  expected: string | null
  /** Called with the pin of the certificate shown, when `expected` is null and the connection goes on. */
  onCertificate(pin: string): void
  /** Called when the connection was refused: the certificate is not the expected one. */
  onRefused(reason: SocketRefusal): void
}

/** How long to wait for the host to accept the connection before giving up on this attempt, in milliseconds. */
const HANDSHAKE_TIMEOUT_MS = 10_000

/** A WebSocket's `readyState` once it is closed. */
const CLOSED = 3

/**
 * @param address The address that was refused.
 * @returns A socket that never opened: it is closed, and says so once its handlers are set.
 */
function refusedSocket(address: string): LinkSocket {
  logger.warn(`[host-link] not connecting to ${address}: it is not an address on the home network`)
  const link: LinkSocket = {
    readyState: CLOSED,
    send: () => undefined,
    close: () => undefined,
    onopen: null,
    onmessage: null,
    onclose: null
  }
  setImmediate(() => link.onclose?.(undefined as never))
  return link
}

/**
 * @param pin What to check the certificate against, and who to tell.
 * @param onPassed Called when the certificate passed the check, so the upgrade request may be sent.
 * @returns A `createConnection` for `ws`: a TLS 1.3 connection whose certificate is checked by its pin when the handshake ends.
 */
function pinnedConnection(pin: SocketPin, onPassed: () => void): (options: ConnectionOptions) => TLSSocket {
  return (options) => {
    // The certificate is self-signed, so there is no chain to check and Node's own check is switched off. This is safe because the leaf
    // certificate is pinned by its SHA-256 just below, before anything is sent over the connection. `checkServerIdentity` is not an option:
    // Node never calls it for a self-signed certificate once this is off.
    const socket = connect({
      ...options,
      path: undefined,
      rejectUnauthorized: false,
      minVersion: 'TLSv1.3',
      // No server name: the host is always a numbered address (`openHostSocket`), and TLS names none for those.
      servername: ''
    })
    socket.once('secureConnect', () => {
      const raw = socket.getPeerCertificate().raw as Buffer | undefined
      const seen = raw ? certificatePin(raw) : null
      if (seen === null || (pin.expected !== null && seen !== pin.expected)) {
        socket.destroy()
        pin.onRefused('certificate-changed')
        return
      }
      if (pin.expected === null) pin.onCertificate(seen)
      onPassed()
    })
    return socket
  }
}

/**
 * @param url The host's WebSocket address (`wss://host:port/live`).
 * @param pin What the certificate is checked against, and who is told what the connection found.
 * @param token This computer's device token, sent as `Authorization: Bearer` in the upgrade request (inside TLS), or null on a pairing connection.
 *   The upgrade request is not ended (handed to the TLS socket to send) until the pinned certificate has passed its check (`finishRequest`), and a
 *   connection that fails the pin is destroyed on `secureConnect`, so the token never reaches a server with another certificate (security audit of
 *   the pre-release clean-up, S1; a test holds this to such a server).
 * @returns The socket, opening now. Its handlers are set by the caller before the connection completes. Anything but a home-network IPv4
 *   address, a name included, is never connected to or looked up: the socket comes back closed (audit L8).
 */
export function openHostSocket(url: string, pin: SocketPin, token: string | null = null): LinkSocket {
  // The URL parser writes every way of typing an IPv4 address (0x7f.1, 2130706433) in its usual form, so the check sees what is connected to.
  const host = new URL(url).hostname
  if (!isHomeNetworkAddress(host)) return refusedSocket(host)
  // The request is held until the pin has passed: ended then, never if it fails (the socket is destroyed and the request with it).
  let passed = false
  let endRequest: (() => void) | null = null
  const pinPassed = (): void => {
    passed = true
    endRequest?.()
  }
  // No Origin header is sent, which the host's upgrade check allows (it only refuses an Origin that names another server).
  const socket = new WebSocket(url, {
    handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
    // The flight's track now comes thinned (a few hundred KB), but an older sim PC sends it whole: about 8 MB after a 14-hour flight.
    maxPayload: 32 * 1024 * 1024,
    ...(token === null ? {} : { headers: { Authorization: `Bearer ${token}` } }),
    createConnection: pinnedConnection(pin, pinPassed) as never,
    finishRequest: (request) => {
      if (passed) request.end()
      else endRequest = () => request.end()
    }
  })
  const link: LinkSocket = {
    get readyState() {
      return socket.readyState
    },
    send: (text) => socket.send(text),
    close: () => socket.close(),
    onopen: null,
    onmessage: null,
    onclose: null
  }
  socket.on('open', () => link.onopen?.(undefined as never))
  socket.on('message', (data, isBinary) => {
    if (!isBinary) link.onmessage?.({ data: data.toString() } as never)
  })
  // The close code and reason go on to the link, which writes them in the log: they say who ended the connection, and why. When this side
  // ends it (a message over `maxPayload`, a refused connection) the code is only 1006, and the error is what says why.
  let failure = ''
  socket.on('close', (code, reason) =>
    link.onclose?.({ code, reason: reason.toString() || failure } as never)
  )
  // A 401 at the upgrade means the sim PC does not know this computer's token (it was revoked): to the link that is `denied`, as a revoked twin
  // was told over the open socket before. Any other answer to the upgrade is just a failed connection.
  socket.on('unexpected-response', (_request, response) => {
    if (response.statusCode === 401) link.onmessage?.({ data: JSON.stringify({ t: 'denied' }) } as never)
    response.resume()
    socket.terminate()
  })
  // A failed connection is followed by `close`, which is what the link reacts to.
  socket.on('error', (error) => {
    failure = error.message
  })
  return link
}
