/**
 * The second-screen server (winglog-backend's docs/plans/lan-web-viewer.md, decisions.md 2026-10-02): one HTTP page and one WebSocket on a
 * single private-network address. A phone connects in the clear (a browser would warn on a self-signed certificate); a twin, another
 * WingLog, only over TLS with the sim PC's own certificate (winglog-backend's docs/plans/security-audit-v2.md, step 22). Both arrive on
 * the one port, and `lan-listener.ts` tells them apart. The page carries no data; the socket carries live state only to a device that has paired, and takes
 * commands only through the remote-safe command tables. Nothing here reads the database or the filesystem itself: the live hub, the
 * commands, the device store and the static files all arrive as dependencies.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { laneOf } from '@shared/lan-queries'
import { LookupRefusal } from '@shared/lan-refusal'
import type { LiveCommand, LiveTopic } from '@shared/live'
import type { LanDeviceKind } from '@shared/ipc'
import { describeError } from '../logging/describe-error'
import { findQuery } from './find-query'
import { logger } from '../logging/logger'
import type { LiveHub } from '../live/LiveHub'
import { commandsFor, dispatchCommand } from '../live/commands'
import type { HostIdentity } from './host-identity-store'
import { flightForDevice } from './lan-flight'
import { logName, parseIncoming, type Incoming } from './lan-incoming'
import { originMatches, pageSecurityPolicy } from './lan-http'
import { createTlsServer, LanListener, loadHostIdentity } from './lan-listener'
import {
  droppedForBacklog,
  dueForLog,
  logDeviceReport,
  logOncePerMinute,
  REPORT_LOG_INTERVAL_MS
} from './lan-log'
import { LAN_TOPICS, lanTopicsOf } from './lan-topics'
import { cleanDeviceName, hashToken, newDeviceToken, PAIRING_WINDOW_MS, PairingWindow } from './pairing'
import { PhaseWatch } from './phase-watch'
import { ABUSE_FACTOR, newClient, RATE_PER_SECOND, takeToken, type Client } from './lan-client'
import { routeUpgrade, slotsRefusal } from './lan-upgrade'
import { TwinUpdateNotes } from './twin-update-notes'

export { LAN_TOPICS } from './lan-topics'
export { MAX_SOCKETS, MAX_UNAUTHENTICATED_PER_ADDRESS, TWIN_RESERVE_SOCKETS } from './lan-upgrade'
export { ABUSE_FACTOR, RATE_BURST, RATE_PER_SECOND } from './lan-client'

/** How often a silent socket is pinged; one that has not answered by the next round is dropped. */
export const HEARTBEAT_MS = 10_000
/** Most arguments a lookup takes. */
const MAX_QUERY_ARGS = 6
/** Quick lookups (from the PC's own data) one device may have waiting at once. */
export const MAX_PENDING_FAST = 4
/** Slow lookups (that reach the sim or the internet) one device may have waiting at once, counted apart so they cannot hold up quick ones. */
export const MAX_PENDING_SLOW = 2
/** How long after a write a twin is told, so changes close together are one hint. */
const SYNC_HINT_DELAY_MS = 1000
/** Largest message a device may send, in bytes. */
export const MAX_MESSAGE_BYTES = 16 * 1024
/** Largest message a twin may send: it pushes rows of its logbook, which are larger than a phone's commands. A phone, or a socket not yet let in, keeps the small limit. */
export const TWIN_MAX_MESSAGE_BYTES = 4 * 1024 * 1024
/** How long a socket may stay unauthenticated, in milliseconds. */
export const AUTH_TIMEOUT_MS = 10_000
/** What a device is told to wait before asking again when it has too many lookups waiting, in milliseconds. */
const BUSY_RETRY_MS = 250
/** A lookup that takes longer than this is written to the log, in milliseconds. */
export const SLOW_QUERY_LOG_MS = 2000
/**
 * A socket with more than this already waiting to be sent is closed, to bound the memory a device that takes nothing can hold. It is well
 * above any single message: a long flight's track alone is several MB, and the next message is often sent in the same pass, before any of
 * it has gone. A device that has vanished is found by the ping, not by this.
 */
export const MAX_BUFFERED_BYTES = 32 * 1024 * 1024
/**
 * With more than this waiting to be sent, a device's lookup is answered busy, so asking again and again cannot fill the backlog up to
 * the limit above. It is over a sync page (3 MB), so a twin pulling one still has its other lookups answered.
 */
export const QUERY_BACKLOG_BYTES = 4 * 1024 * 1024
/** How long a device that is behind is told to wait before asking again, in milliseconds. */
const BACKLOG_RETRY_MS = 1000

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

export { pageSecurityPolicy }

/** The second-screen HTTP and WebSocket server. */
export class LanServer {
  private listener: LanListener | null = null
  /** One WebSocket server per side: the plain side carries phones only, so its frames are capped small; twins use the TLS side. */
  private wss: { plain: WebSocketServer; secure: WebSocketServer; pairing: WebSocketServer } | null = null
  /** The pin of the certificate twins are shown, while running with an identity. */
  private pin: string | null = null
  /** When each kind of line was last written for the log, so a device or a scan cannot fill it. */
  private readonly loggedAt = new Map<string, number>()
  private unsubscribe: (() => void) | null = null
  private heartbeat: NodeJS.Timeout | null = null
  private hostHeader = ''
  /** The open pairing window of each kind: a second screen and a twin pair with their own codes. */
  private readonly pairings = new Map<LanDeviceKind, PairingWindow>()
  /** Which computer needs updating, by twin id, from the twin's version (or from its older build's hello): shown on its row of the device list. */
  private readonly updateNotes = new TwinUpdateNotes()
  /** The pending hint to twins, so a burst of writes sends one. */
  private syncHint: NodeJS.Timeout | null = null
  private readonly clients = new Set<Client>()
  /** The flight the connected devices were last told about. */
  private sentFlightId: number | null = null
  private lastFlightKey: string | null = null
  private readonly phases = new PhaseWatch()

  constructor(private readonly deps: LanServerDeps) {}

  /** @returns True while the server is listening. */
  get listening(): boolean {
    return this.listener !== null
  }

  /** @returns The pin of the sim PC's certificate while the server runs with one, otherwise null (twins cannot connect). */
  get certificatePin(): string | null {
    return this.pin
  }

  /** @returns How many sockets are open. */
  get connectionCount(): number {
    return this.clients.size
  }

  /** @returns The twins whose WingLog needs updating ('device') or whose sim PC side does ('sim-pc'), by device id; cleared when the twin next connects at the same version. */
  get updateNeeded(): ReadonlyMap<number, 'device' | 'sim-pc'> {
    return this.updateNotes.all
  }

  /** @returns The ids of the paired devices with an open, authenticated connection right now. */
  get connectedDeviceIds(): Set<number> {
    return new Set([...this.clients].flatMap((client) => (client.deviceId === null ? [] : [client.deviceId])))
  }

  /**
   * Starts listening on one address. Never `0.0.0.0`: the caller passes an address from `adapters.ts`.
   *
   * @param address The private-network address to bind.
   * @param port The port.
   * @returns Resolves once listening; rejects with the listen error (such as the port being in use).
   */
  async start(address: string, port: number): Promise<void> {
    if (this.listener) throw new Error('Already listening')
    const identity = await loadHostIdentity(this.deps.identity)
    const wss = {
      plain: new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES }),
      secure: new WebSocketServer({ noServer: true, maxPayload: TWIN_MAX_MESSAGE_BYTES }),
      // A stranger on the TLS side, with no token in its upgrade request, gets the small limit like a phone: it can only pair.
      pairing: new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES })
    }
    const plain = createServer((req, res) => this.handleHttp(req, res))
    plain.on('upgrade', (req, socket, head) => this.handleUpgrade(wss, req, socket, head, false))
    const secure = createTlsServer(
      identity,
      this.deps.authTimeoutMs ?? AUTH_TIMEOUT_MS,
      (req, socket, head) => this.handleUpgrade(wss, req, socket, head, true),
      (error) =>
        this.logAtMostOncePerMinute(
          'tls-client-error',
          `[lan] a connection failed its TLS handshake (${(error as NodeJS.ErrnoException).code ?? 'no code'})`
        )
    )
    const listener = new LanListener({ plain, secure }, this.deps.authTimeoutMs ?? AUTH_TIMEOUT_MS)
    this.hostHeader = `${address}:${port}`
    await listener.listen(address, port)
    this.listener = listener
    this.wss = wss
    this.pin = secure ? (identity?.pin ?? null) : null
    this.unsubscribe = this.deps.hub.subscribe((topic, payload) => this.broadcast(topic, payload))
    this.heartbeat = setInterval(() => this.pingClients(), this.deps.heartbeatMs ?? HEARTBEAT_MS)
    this.heartbeat.unref()
  }

  /**
   * Writes a line to the log unless that kind of line was written in the last minute, for things any device on the network can cause.
   *
   * @param key What the line is about.
   * @param line The line.
   */
  private logAtMostOncePerMinute(key: string, line: string): void {
    if (dueForLog(this.loggedAt, key, this.deps.now(), REPORT_LOG_INTERVAL_MS)) logger.warn(line)
  }

  /**
   * Stops listening and closes every socket.
   *
   * @returns Resolves when nothing is open.
   */
  stop(): Promise<void> {
    this.unsubscribe?.()
    this.unsubscribe = null
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
    this.pairings.clear()
    for (const client of [...this.clients]) client.socket.terminate()
    const listener = this.listener
    this.listener = null
    this.pin = null
    this.wss?.plain.close()
    this.wss?.secure.close()
    this.wss?.pairing.close()
    this.wss = null
    return listener ? listener.close() : Promise.resolve()
  }

  /**
   * @param kind A second screen or a twin.
   * @returns True while that kind's pairing window is open: not yet used, expired or spent by wrong codes.
   */
  pairingOpen(kind: LanDeviceKind = 'screen'): boolean {
    return this.pairings.get(kind)?.isOpen(this.deps.now()) ?? false
  }

  /**
   * Opens a pairing window of one kind, replacing that kind's open one. The kinds have separate codes.
   *
   * @param kind A second screen (the default) or a twin.
   * @returns The code to show and when the window closes (milliseconds since the epoch).
   */
  openPairing(kind: LanDeviceKind = 'screen'): { code: string; expiresAt: number } {
    const now = this.deps.now()
    const window = new PairingWindow(now)
    this.pairings.set(kind, window)
    return { code: window.shownCode, expiresAt: now + PAIRING_WINDOW_MS }
  }

  /**
   * Closes a kind's pairing window.
   *
   * @param kind A second screen (the default) or a twin.
   */
  closePairing(kind: LanDeviceKind = 'screen'): void {
    this.pairings.delete(kind)
  }

  /**
   * @param kind A kind of device.
   * @returns Whether that kind may pair and connect now (its switch is on).
   */
  private kindEnabled(kind: LanDeviceKind): boolean {
    return this.deps.enabledKinds?.()[kind] ?? true
  }

  /** Tells every connected twin that this PC's database changed, so it syncs soon; several changes close together are one message. */
  notifyTwins(): void {
    if (this.syncHint) return
    this.syncHint = setTimeout(() => {
      this.syncHint = null
      for (const client of this.clients) if (client.kind === 'twin') this.send(client, { t: 'sync' })
    }, SYNC_HINT_DELAY_MS)
    this.syncHint.unref()
  }

  /**
   * Drops every open socket of a kind of device, after its switch is turned off. It closes without a message: to the device a
   * closed link is "can't reach the PC", so it keeps its token and tries again, while `denied` would tell it the token is revoked.
   *
   * @param kind The kind.
   */
  disconnectKind(kind: LanDeviceKind): void {
    for (const client of this.clients) if (client.kind === kind) client.socket.close()
  }

  /**
   * Drops every open socket belonging to a device, after it is revoked.
   *
   * @param deviceId The device.
   */
  disconnectDevice(deviceId: number): void {
    for (const client of [...this.clients].filter((open) => open.deviceId === deviceId)) {
      this.send(client, { t: 'denied' })
      client.socket.close()
    }
  }

  /** Pings every socket and drops the ones that never answered the last ping, so a device that went away does not hold a slot. */
  private pingClients(): void {
    this.syncFlight()
    for (const client of this.clients) {
      this.logBusyRefusals(client)
      if (!client.alive) {
        client.socket.terminate()
        continue
      }
      client.alive = false
      client.socket.ping()
      if (client.deviceId !== null) this.send(client, { t: 'hb' })
    }
  }

  /**
   * Writes how many of a device's messages were refused as busy since the last round, once a round, so a flood is one line.
   *
   * @param client The device.
   */
  private logBusyRefusals(client: Client): void {
    if (client.busyRefusals === 0) return
    logger.warn(
      `[lan] device ${client.deviceId ?? 'not paired'}: ${client.busyRefusals} messages refused as busy in the last ${(this.deps.heartbeatMs ?? HEARTBEAT_MS) / 1000} s`
    )
    client.busyRefusals = 0
  }

  private handleHttp(req: IncomingMessage, res: ServerResponse): void {
    if (req.headers.host !== this.hostHeader || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404).end()
      return
    }
    const path = (req.url ?? '/').split('?')[0]
    const file = this.deps.staticFile(path === '' ? '/' : path)
    if (!file) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'content-type': file.type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      // The tile requests must not tell OpenFreeMap which address on the home network this page came from.
      'referrer-policy': 'no-referrer',
      'content-security-policy': pageSecurityPolicy(this.hostHeader)
    })
    res.end(req.method === 'HEAD' ? undefined : file.body)
  }

  /**
   * Answers a WebSocket upgrade. On the TLS side the twin's token travels in the request (`Authorization: Bearer`, inside TLS): a token that
   * belongs to a paired twin gets the twin's large frame limit, none at all gets the pairing-only server's small one, and a token that matches
   * nothing is refused here with 401, before any frame (a revoked twin, or a stranger's guess).
   *
   * @param wss The WebSocket servers: the phone's, the twin's and the one that only pairs.
   * @param req The upgrade request.
   * @param socket The connection.
   * @param head Bytes read past the request.
   * @param secure Whether it came over TLS.
   * @returns Nothing: the upgrade is accepted or answered with an error status on the socket.
   */
  private handleUpgrade(
    wss: { plain: WebSocketServer; secure: WebSocketServer; pairing: WebSocketServer },
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    secure: boolean
  ): void {
    const refuse = (status: string): void => {
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`)
      socket.destroy()
    }
    if (req.url?.split('?')[0] !== '/live') return refuse('404 Not Found')
    // Host and Origin must name this server: a web page in another tab, or a rebound DNS name, can't open a socket to it.
    if (req.headers.host !== this.hostHeader) return refuse('403 Forbidden')
    const origin = req.headers.origin
    if (origin !== undefined && !originMatches(origin, this.hostHeader)) return refuse('403 Forbidden')
    // Routed first, so a twin that proves itself with its token is let through even when strangers hold every slot (security audit S2).
    const route = routeUpgrade(secure, req.headers.authorization, (hash) => this.deps.devices.find(hash))
    if (route.side === 'refused') {
      // Anything on the network can cause this, so one line a minute, with no token in it.
      this.logAtMostOncePerMinute(
        'twin-token-refused',
        '[lan] a connection with a token no twin has was refused'
      )
      return refuse('401 Unauthorized')
    }
    const address = req.socket.remoteAddress
    const full = slotsRefusal(this.clients, route.side === 'twin', address)
    if (full) return refuse(full)
    wss[route.side === 'twin' ? 'secure' : route.side].handleUpgrade(req, socket, head, (ws) =>
      this.accept(
        ws,
        address,
        secure,
        route.side === 'pairing',
        route.side === 'twin' ? route.tokenHash : null
      )
    )
  }

  private accept(
    socket: WebSocket,
    address: string | undefined,
    secure: boolean,
    pairingOnly: boolean,
    headerTokenHash: string | null
  ): void {
    const client = newClient(
      { socket, address, secure, pairingOnly, headerTokenHash },
      this.deps.now(),
      this.deps.authTimeoutMs ?? AUTH_TIMEOUT_MS
    )
    this.clients.add(client)
    socket.on('message', (data, isBinary) => {
      if (isBinary) return
      // Only a paired twin may send more than a phone does. The plain side's own socket limit already stops a frame over the small limit
      // before it is buffered; this check is for the TLS side, whose limit is the twin's, and a phone or an unpaired socket over it.
      if (client.kind !== 'twin' && (data as Buffer).length > MAX_MESSAGE_BYTES) {
        socket.close()
        return
      }
      this.handleMessage(client, data.toString())
    })
    socket.on('pong', () => (client.alive = true))
    socket.on('error', () => undefined)
    socket.on('close', () => {
      clearTimeout(client.authTimer)
      this.clients.delete(client)
    })
  }

  private handleMessage(client: Client, text: string): void {
    const now = this.deps.now()
    // Spent before the text is read, so a frame that is not JSON costs the same as any other (security audit S3).
    if (!takeToken(client, now)) return this.refuse(client, parseIncoming(text), now)
    const message = parseIncoming(text)
    if (!message) return
    // A socket that came with no token may pair, or (a twin on an older WingLog) say hello, and nothing else.
    if (client.pairingOnly && message.t !== 'pair' && message.t !== 'hello') return
    if (message.t === 'pair') return this.handlePair(client, message, now)
    if (message.t === 'hello') return this.handleHello(client, message.token, message.syncVersion)
    if (client.deviceId === null) return
    if (message.t === 'query') return this.handleQuery(client, message)
    if (message.t === 'report') return logDeviceReport(client, message.code, message.detail, now)
    try {
      dispatchCommand(commandsFor(this.deps, client.kind), message.name, message.args)
    } catch (error) {
      // Answered the same whatever went wrong, so a device learns nothing from it; but the PC's log says which command failed and why, or a
      // real bug in a command would leave no trace at all.
      logOncePerMinute(
        client,
        `command-failed:${logName(message.name)}`,
        now,
        `[lan] device ${client.deviceId} command ${logName(message.name)} failed: ${describeError(error)}`
      )
      this.send(client, { t: 'error', message: 'Not allowed' })
    }
  }

  /**
   * Answers a message that is over the limit, so its sender is told to wait and ask again rather than left to time out. A socket that
   * keeps sending long after it is told is closed.
   *
   * @param client The socket.
   * @param message The message that was refused, or null when it was not one a device may send.
   * @param now The time, in milliseconds.
   */
  private refuse(client: Client, message: Incoming | null, now: number): void {
    if (now - client.refusedSince >= 1000) {
      client.refusedSince = now
      client.refused = 0
    }
    client.refused += 1
    client.busyRefusals += 1
    if (client.refused > ABUSE_FACTOR * RATE_PER_SECOND) {
      // Once a minute across all sockets (audit S4): a stranger reconnecting in a loop could otherwise fill the log.
      this.logAtMostOncePerMinute(
        'closed-for-flooding',
        '[lan] a socket was closed for sending far more than it was told to wait for'
      )
      client.socket.close()
      return
    }
    const retryAfterMs = Math.max(50, Math.ceil(((1 - client.tokens) * 1000) / RATE_PER_SECOND))
    if (message?.t === 'query' && typeof message.id === 'number' && Number.isSafeInteger(message.id)) {
      this.send(client, { t: 'result', id: message.id, error: true, busy: true, retryAfterMs })
    } else if (message?.t === 'cmd') {
      this.send(client, { t: 'error', message: 'busy', retryAfterMs })
    }
    // Pairing and hello from a socket not yet let in are dropped: there is nobody to tell.
  }

  /**
   * Answers a device's lookup. Only names in the queries table run, each checks its own argument, and a device may have a few in flight at once.
   *
   * @param client The device.
   * @param message Its query: a number to match the answer to, the lookup's name and its argument list.
   */
  private handleQuery(client: Client, message: { id: unknown; name: unknown; args: unknown }): void {
    const { id, name } = message
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) return
    // The twin-only lookups do not exist for anything else.
    const query = findQuery(this.deps, client.kind, client.deviceId, name)
    const args = message.args === undefined ? [] : message.args
    if (!query || !Array.isArray(args) || args.length > MAX_QUERY_ARGS) {
      logger.warn(
        `[lan] device ${client.deviceId}: lookup refused (${query ? 'bad arguments' : 'unknown lookup'} ${logName(name)})`
      )
      // A lookup with arguments that cannot be right is refused, so the twin does not ask again; one with no such name is a failure.
      this.send(
        client,
        query
          ? { t: 'result', id, error: true, refused: true, reason: 'invalid' }
          : { t: 'result', id, error: true }
      )
      return
    }
    const lane = laneOf(name as string)
    const behind = client.socket.bufferedAmount > QUERY_BACKLOG_BYTES
    if (behind || client.pending[lane] >= (lane === 'slow' ? MAX_PENDING_SLOW : MAX_PENDING_FAST)) {
      client.busyRefusals += 1
      const retryAfterMs = behind ? BACKLOG_RETRY_MS : BUSY_RETRY_MS
      this.send(client, { t: 'result', id, error: true, busy: true, retryAfterMs })
      return
    }
    client.pending[lane] += 1
    const startedAt = this.deps.now()
    new Promise((resolve) => resolve(query(...(args as unknown[]))))
      .then(
        (data) => {
          const tookMs = this.deps.now() - startedAt
          if (tookMs > SLOW_QUERY_LOG_MS) logger.info(`[lan] lookup ${logName(name)} took ${tookMs} ms`)
          this.send(client, { t: 'result', id, data })
        },
        (error: unknown) => {
          logger.warn(`[lan] lookup ${logName(name)} failed: ${describeError(error)}`)
          this.send(
            client,
            error instanceof LookupRefusal
              ? { t: 'result', id, error: true, refused: true, reason: error.reason }
              : { t: 'result', id, error: true }
          )
        }
      )
      .finally(() => (client.pending[lane] -= 1))
  }

  private handlePair(
    client: Client,
    message: { code: unknown; name?: unknown; kind?: unknown },
    now: number
  ): void {
    if (client.deviceId !== null) return
    // A device says which kind it is; only that kind's window can take its code, so a phone's guesses never spend a twin's.
    const kind: LanDeviceKind = message.kind === 'twin' ? 'twin' : 'screen'
    // Twins only over TLS and phones only in the clear: the code is not tried, so it is neither spent nor guessed at on the wrong side.
    if (this.deniedOnWrongSide(client, kind)) return
    const result = this.kindEnabled(kind)
      ? (this.pairings.get(kind)?.attempt(message.code, now) ?? 'closed')
      : 'closed'
    if (result === 'paired') {
      const token = newDeviceToken()
      const deviceId = this.deps.devices.add(cleanDeviceName(message.name), hashToken(token), kind)
      this.pairings.delete(kind)
      this.send(client, { t: 'paired', token })
      if (client.pairingOnly) {
        // The twin reconnects at once with its token in the upgrade request; this socket has done its one job.
        client.socket.close(1000)
        return
      }
      this.authenticate(client, deviceId, kind)
    } else {
      if (result === 'wrong') logger.warn('[lan] wrong pairing code from a device')
      this.send(client, { t: 'denied' })
      client.socket.close()
    }
  }

  private handleHello(client: Client, token: unknown, syncVersion: unknown): void {
    if (client.pairingOnly) return this.handleOlderTwinHello(client, token)
    const device = typeof token === 'string' ? this.deps.devices.find(hashToken(token)) : null
    // A twin's hello must carry the token its upgrade request did.
    if (
      client.headerTokenHash !== null &&
      (typeof token !== 'string' || hashToken(token) !== client.headerTokenHash)
    ) {
      client.socket.close()
      return
    }
    if (device === null) {
      this.send(client, { t: 'denied' })
      client.socket.close()
      return
    }
    if (this.deniedOnWrongSide(client, device.kind)) return
    // A known token whose kind is switched off: close without `denied`, so the device keeps the token and tries again when the
    // switch is back on. Only a holder of a valid token sees this, and it already knows the token is valid.
    if (!this.kindEnabled(device.kind)) {
      client.socket.close()
      return
    }
    this.deps.devices.touch(device.id)
    if (device.kind === 'twin') this.updateNotes.noteVersion(device.id, syncVersion, this.deps.syncVersion)
    this.authenticate(client, device.id, device.kind)
  }

  /**
   * A hello on a socket that came with no token: a twin on a build from before the token travelled in the upgrade request. It cannot be let in
   * (it never proved it before sending), and it is not told its token is bad (`denied`), so it keeps the token through its update; the device
   * list shows the twin's row as needing an update. An unknown token is closed the same way, with no row.
   *
   * @param client The socket.
   * @param token What it said.
   */
  private handleOlderTwinHello(client: Client, token: unknown): void {
    const device = typeof token === 'string' ? this.deps.devices.find(hashToken(token)) : null
    this.logAtMostOncePerMinute('older-twin', '[lan] a twin on an older WingLog tried to connect: update it')
    if (device !== null && device.kind === 'twin') this.updateNotes.noteOlderBuild(device.id)
    client.socket.close()
  }

  /**
   * Answers a device that came by the wrong side with `denied`, and closes it: a twin is let in only over TLS and a phone only in the
   * clear. The log says when a twin came without TLS.
   *
   * @param client The socket.
   * @param kind The kind of device it says it is, or its token belongs to.
   * @returns True when it was sent away.
   */
  private deniedOnWrongSide(client: Client, kind: LanDeviceKind): boolean {
    if ((kind === 'twin') === client.secure) return false
    if (kind === 'twin') {
      this.logAtMostOncePerMinute(
        'twin-without-tls',
        '[lan] a WingLog tried to connect as a twin without encryption: update it'
      )
    }
    this.send(client, { t: 'denied' })
    client.socket.close()
    return true
  }

  private authenticate(client: Client, deviceId: number, kind: LanDeviceKind): void {
    clearTimeout(client.authTimer)
    client.deviceId = deviceId
    client.kind = kind
    const topics = lanTopicsOf(this.deps.hub.snapshot())
    const flight = this.deps.flight() as { flight?: { flightId?: number } } | null
    this.sentFlightId = flight?.flight?.flightId ?? null
    this.lastFlightKey = this.deps.flightKey?.() ?? null
    this.send(client, { t: 'snapshot', topics, flight: flightForDevice(flight, kind) })
  }

  private broadcast(topic: LiveTopic, payload: unknown): void {
    if (!LAN_TOPICS.includes(topic)) return
    this.announceFlightChange(topic, payload)
    for (const client of this.clients) {
      if (client.deviceId !== null) this.send(client, { t: 'topic', name: topic, payload })
    }
  }

  /** Sends every paired device the flight again when the one shown, or its details, changed since they were last told. */
  private syncFlight(): void {
    const key = this.deps.flightKey?.()
    if (key === undefined || key === this.lastFlightKey) return
    this.lastFlightKey = key
    this.deps.onFlightChanged?.()
    const flight = this.deps.flight() as { flight?: { flightId?: number } } | null
    this.sentFlightId = flight?.flight?.flightId ?? null
    this.sendFlight(flight)
  }

  private sendFlight(flight: unknown): void {
    for (const client of this.clients)
      if (client.deviceId !== null && client.kind !== null)
        this.send(client, { t: 'flight', flight: flightForDevice(flight, client.kind) })
  }

  /**
   * A tracked point from a flight the devices have not been told about means tracking started (or moved on): sends them the flight first.
   *
   * @param topic The topic being published.
   * @param payload Its value.
   */
  private announceFlightChange(topic: LiveTopic, payload: unknown): void {
    if (topic !== 'trackingPoint' || typeof payload !== 'object' || payload === null) return
    const { flightId, phase } = payload as { flightId?: unknown; phase?: unknown }
    // A touchdown's row is written before its 'landing' point, so a new phase is when the flight is checked: no waiting for the heartbeat.
    if (this.phases.changed(phase)) this.syncFlight()
    if (typeof flightId !== 'number' || flightId === this.sentFlightId) return
    this.sentFlightId = flightId
    this.sendFlight(this.deps.flight())
  }

  private send(client: Client, message: unknown): void {
    const { socket } = client
    if (socket.readyState !== socket.OPEN) return
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      // Dropped, and said in the log: the device reconnects, and the log would otherwise show only that.
      logger.warn(droppedForBacklog(client.deviceId, socket.bufferedAmount, MAX_BUFFERED_BYTES))
      return socket.terminate()
    }
    socket.send(JSON.stringify(message))
  }
}
