/**
 * A client's link to the sim PC's WingLog (winglog-backend's docs/plans/multi-device.md, Part 2). It pairs with the host's second-screen
 * server the way a phone does, but over TLS with the sim PC's own certificate pinned (docs/plans/security-audit-v2.md, step 22: a pairing
 * by address and code takes the certificate the sim PC shows and pins it, and a stored link checks the pin it keeps). It keeps the host's address, device token and pin, follows the host's live topics into this computer's own
 * `LiveHub` so the screens and `LiveClient` do not change, and sends the host the commands a phone may send. Reconnecting, lookups and
 * retries are the shared `LanConnection`'s, the same code the phone's page runs.
 */

import { CLEARABLE_TOPICS, type LiveTopic, type LiveTopics } from '@shared/live'
import { isRefusalReason, type RefusalReason } from '@shared/lan-refusal'
import {
  LanConnection,
  LINK_FAILURE,
  LookupRefused,
  type LanLinkState,
  type LinkSocket,
  type TokenStore
} from '@shared/lan-connection'
import { parseHostAddress } from '@shared/host-address'
import type { HostLinkState, HostLinkStatus, LanFlightSnapshot, TrackPoint } from '@shared/ipc'
import { t } from '../i18n'
import { EMPTY_MENU } from '../gsx-remote/GsxRemoteService'
import { logger } from '../logging/logger'
import { SYNC_PROTOCOL_VERSION } from '../sync/sync-version'
import { LAN_TOPICS } from '../lan/LanServer'
import type { LiveHub } from '../live/LiveHub'
import { HELD_BACK } from './flight-mirror'
import type { HostLinkStore, StoredHostLink } from './host-link-store'
import type { TwinSyncPort } from './TwinSync'
import type { SocketPin, SocketRefusal } from './ws-socket'

/**
 * The topics a client takes from the host. Not the host's disk space: a client warns about its own.
 */
export const HOST_LINK_TOPICS: readonly LiveTopic[] = LAN_TOPICS.filter((topic) => topic !== 'storageStatus')

/** What a connection state means to a person. */
const STATE_OF: Record<LanLinkState, HostLinkState> = {
  starting: 'connecting',
  'needs-pairing': 'unpaired',
  'wrong-code': 'wrong-code',
  connected: 'connected',
  offline: 'offline'
}

export interface HostLinkDeps {
  hub: LiveHub
  store: HostLinkStore
  /** Opens a socket to the host (the `ws` client; a test double in tests), checking its certificate against the pin given. */
  createSocket: (url: string, pin: SocketPin, token: string | null) => LinkSocket
  /** The name the host lists this computer by. */
  deviceName: string
  /** Called whenever the status changes. */
  onStatus: (status: HostLinkStatus) => void
  /**
   * Re-labels a topic's value on its way into this computer's hub: the sim PC's flight ids mean nothing here. Returns HELD_BACK to drop it; null is a real value and is passed on.
   * Left out, every topic is passed on as it came.
   */
  mapTopic?: (topic: LiveTopic, payload: unknown) => unknown
  /** The newest migration this computer's database has applied, said in the hello so the sim PC can name the computer to update. */
  syncSchema?: number
  /** Told the flight the sim PC shows (null when none or the link is gone), and a way to read the track it has recorded so far. */
  onFlight?: (flight: LanFlightSnapshot | null, track: () => TrackPoint[]) => void
  /** Keeps the two databases in step; asked to sync when the link comes up and when the sim PC says it changed. Left out in tests of the link alone. */
  sync?: TwinSyncPort
}

/** How soon after the sim PC says its data changed a client syncs, in milliseconds. */
const SYNC_AFTER_HINT_MS = 500

/** The link to the sim PC, kept for the life of the app. */
export class HostLink {
  private connection: LanConnection | null = null
  private address: string | null = null
  private token: string | null = null
  /** The pin of the sim PC's certificate: from the pairing, and kept with the token. Null until paired. */
  private pin: string | null = null
  /** Whether the connection being made is a pairing one, which is the only kind that may take a certificate it has not been told. */
  private pairing = false
  /** The pin of the certificate the sim PC showed on the pairing connection. */
  private seenPin: string | null = null
  /** Why the last connection was refused or a pairing got no answer, until a connection succeeds or the pilot pairs again or forgets the sim PC. */
  private refusal: SocketRefusal | 'unreachable' | null = null
  /** Whether the last pairing could not be written to disk. */
  private notSaved = false
  /** Whether the last change of address could not: the pairing on disk still holds, at the old address. */
  private addressNotSaved = false
  private hostSim: HostLinkStatus['hostSim'] = null
  /** The state last written to the log. */
  private loggedState: HostLinkState | null = null
  private unsubscribers: (() => void)[] = []
  /** The sim PC's last word on its procedure choice, shown or not: shown when a flight message says the sim PC is flying. */
  private heldSelection: { payload: unknown } | null = null

  /** @param deps The hub to follow into, where the link is kept, how to open a socket, and who to tell of changes. */
  constructor(private readonly deps: HostLinkDeps) {
    deps.sync?.onChange(() => this.emit())
  }

  /** @returns Where the link stands. */
  getStatus(): HostLinkStatus {
    const state: HostLinkState = this.refusal ?? this.baseState()
    return {
      state,
      address: this.address,
      paired: this.token !== null && this.pin !== null,
      ...(this.notSaved ? { notSaved: true } : {}),
      ...(this.addressNotSaved ? { addressNotSaved: true } : {}),
      hostSim: this.hostSim,
      sync: this.deps.sync?.status() ?? { state: 'idle', lastSyncedAt: null, problem: null }
    }
  }

  /** @returns The state of the connection, before a refusal is taken into account. */
  private baseState(): HostLinkState {
    return this.connection ? STATE_OF[this.connection.state] : 'unpaired'
  }

  /**
   * Connects to the sim PC this computer was paired with, if there was one, and if its stored address is still a home-network one. A link
   * stored without a pin (from a build before the encrypted link) is treated as not paired: nothing is opened and the pilot pairs.
   */
  async start(): Promise<void> {
    const stored = await this.deps.store.load()
    if (!stored || this.connection) return
    // The stored file is checked as pairing checked the typed address: one edited by hand must not point the link outside the home network (review of L8).
    const address = parseHostAddress(stored.address)
    if (!address) {
      logger.warn(
        '[host-link] the stored sim PC address is not a home-network host:port, so the link is not started'
      )
      return
    }
    if (stored.pin === null) {
      logger.warn(
        '[host-link] the stored link has no certificate pin, so this computer is treated as not paired'
      )
      return
    }
    this.address = address
    this.token = stored.token
    this.pin = stored.pin
    this.open()?.start()
  }

  /**
   * Pairs with a sim PC.
   *
   * @param rawAddress The host's address as typed.
   * @param code The 6-digit code the host's Add a device step shows. The certificate the sim PC shows on this one connection is pinned from
   *   then on.
   * @throws When the address is not a home-network `host:port`.
   */
  pair(rawAddress: string, code: string): void {
    const address = parseHostAddress(rawAddress)
    if (!address) throw new Error('Enter the sim PC’s address with its port, such as 192.168.1.20:5051')
    this.close()
    this.address = address
    this.token = null
    this.pin = null
    this.seenPin = null
    this.pairing = true
    this.refusal = null
    this.notSaved = false
    this.addressNotSaved = false
    this.clearHostScreens()
    this.hostSim = null
    // The sim PC may have a new or restored database whose counter starts low: what was sent to and taken from the one before means nothing now.
    this.deps.sync?.forgetCursors()
    // Another WingLog pairs as a twin, with the code of the host's Pair another WingLog, not the second screen's.
    this.open()?.pair(code, 'twin')
    this.emit()
  }

  /**
   * Looks for the sim PC at another address, keeping the pairing: the token and the pinned certificate. Only the computer with that
   * certificate is sent the token (ws-socket.ts), so a wrong address gets nothing.
   *
   * @param rawAddress The sim PC's address as typed.
   * @throws When the address is not a home-network `host:port`, or no sim PC is paired.
   */
  changeAddress(rawAddress: string): void {
    const address = parseHostAddress(rawAddress)
    if (!address) throw new Error('Enter the sim PC’s address with its port, such as 192.168.1.20:5051')
    const { token, pin } = this
    if (token === null || pin === null) throw new Error(t('errors.simPcNotPaired'))
    this.close()
    this.address = address
    this.refusal = null
    this.addressNotSaved = false
    this.clearHostScreens()
    this.hostSim = null
    this.keep({ address, token, pin }, () => (this.addressNotSaved = true))
    this.open()?.start()
    this.emit()
  }

  /** Forgets the sim PC: closes the link and deletes the stored token. */
  forget(): void {
    this.close()
    this.address = null
    this.token = null
    this.pin = null
    this.seenPin = null
    this.pairing = false
    this.refusal = null
    this.notSaved = false
    this.addressNotSaved = false
    this.clearHostScreens()
    this.hostSim = null
    this.deps.sync?.forgetCursors()
    this.deps.store.clear()
    this.emit()
  }

  /**
   * Sends the host a command (the same validated ones a phone may send).
   *
   * @param name The command's name.
   * @param args Its arguments.
   * @throws When the link is not up.
   */
  command(name: string, args: unknown[]): void {
    const connection = this.connection
    if (!connection) throw new Error(this.refusalText())
    try {
      connection.command(name, ...args)
    } catch (error) {
      throw this.translated(error)
    }
  }

  /**
   * Sends the host a command after bringing the two databases level, for a command that names something the pilot may have just made here.
   *
   * @param name The command's name.
   * @param args Its arguments.
   * @throws When the link is not up.
   */
  async commandAfterSync(name: string, args: unknown[]): Promise<void> {
    if (!this.connection) throw new Error(this.refusalText())
    await this.deps.sync?.run()
    this.command(name, args)
  }

  /**
   * Asks the host for read-only data (an airport's runways, a taxi chart).
   *
   * @param name The lookup's name.
   * @param args Its arguments.
   * @returns The host's answer.
   */
  query(name: string, ...args: unknown[]): Promise<unknown> {
    // Only a computer with no sim PC refuses up front: the connection itself answers from what it kept while the link is down, which the
    // procedure picker and the taxi chart rely on through a short drop.
    if (!this.connection) return Promise.reject(new Error(this.refusalText()))
    return this.connection.query(name, ...args).catch((error: unknown) => {
      throw this.translated(error)
    })
  }

  /**
   * @returns What to tell the pilot when the link cannot do what was asked, in their language, from where the link stands: connecting,
   *   offline (and connected, for a lookup that failed anyway) read "may be reconnecting, try again"; a refused certificate
   *   reads "the connection was refused, see Settings", since this computer is paired and pairing again does not help; no sim PC, a wrong code or a denied token read "pair this computer with the sim PC in Settings".
   */
  refusalText(): string {
    const state = this.getStatus().state
    if (state === 'certificate-changed') return t('errors.simPcRefused')
    const waiting = state === 'connecting' || state === 'offline' || state === 'connected'
    return t(waiting ? 'errors.simPcNotConnected' : 'errors.simPcNotPaired')
  }

  /**
   * @param error What a connection threw or rejected with.
   * @returns The connection's own English in the pilot's language: "Not connected" (a command sent while it is down, a lookup it gave up
   *   on after being down too long) as the refusal; a lookup the sim PC refused as the text for its reason when this build knows the reason,
   *   and otherwise as the generic refusal text (the reason came across the trust boundary and is not shown as it came); a lookup the sim PC
   *   failed on in every try, or did not answer in time, as its own text. Any other error as it came.
   */
  private translated(error: unknown): unknown {
    if (!(error instanceof Error)) return error
    if (error instanceof LookupRefused) return new Error(this.refusalReasonText(error.reason))
    if (error.message === LINK_FAILURE.notConnected) return new Error(this.refusalText())
    if (error.message === LINK_FAILURE.couldNotAnswer) return new Error(t('errors.simPcCouldNotAnswer'))
    if (error.message === LINK_FAILURE.didNotAnswer) return new Error(t('errors.simPcDidNotAnswer'))
    return error
  }

  /**
   * @param reason What the sim PC said when it refused a lookup, unchecked.
   * @returns The text for a reason this build knows, in the pilot's language; the generic refusal text for any other.
   */
  private refusalReasonText(reason: string): string {
    if (!isRefusalReason(reason)) return t('errors.simPcTurnedDown')
    return t(`errors.refusal.${reason satisfies RefusalReason}`)
  }

  /** This computer is going to sleep: the sim PC is told, and the link stays closed until `wake`. */
  sleep(): void {
    this.connection?.sleep()
  }

  /** This computer has woken or been unlocked: the link is opened again at once if it is not plainly up. */
  wake(): void {
    this.connection?.wake()
  }

  /** Closes the link for good (the app is quitting). */
  stop(): void {
    this.close()
  }

  private open(): LanConnection | null {
    const address = this.address
    if (!address) return null
    const tokens: TokenStore = {
      get: () => this.token,
      set: (token) => {
        this.token = token
        // A pairing takes the pin the sim PC showed. Any other `paired` is not a pairing and leaves the pin as it was.
        if (this.pairing) this.pin = this.seenPin
        this.pairing = false
        if (this.pin === null) {
          logger.warn('[host-link] paired without a certificate pin, so nothing was stored')
          return
        }
        this.keep({ address, token, pin: this.pin }, () => (this.notSaved = true))
      },
      clear: () => {
        this.token = null
        this.pin = null
        this.deps.store.clear()
      }
    }
    const connection = new LanConnection(
      `wss://${address}/live`,
      tokens,
      (url) => this.deps.createSocket(url, this.socketPin(), this.pairing ? null : this.token),
      this.deps.deviceName,
      (line) => logger.info(`[host-link] ${line}`),
      SYNC_PROTOCOL_VERSION,
      this.deps.syncSchema ?? null
    )
    this.connection = connection
    this.unsubscribers = [
      connection.onState((state) => {
        // A host that cannot be reached must not leave its last telemetry on screen as if it were live.
        if (state === 'offline') this.clearHostScreens()
        // Removed on the sim PC, or a pairing that got no answer: nothing on screen is the sim PC's any more.
        if (state === 'needs-pairing') {
          this.clearHostScreens()
          this.deps.onFlight?.(null, () => [])
          if (this.pairing) this.refusal ??= 'unreachable'
        }
        // Each time the link comes up, the two databases are brought level.
        if (state === 'connected') {
          this.refusal = null
          this.deps.sync?.syncSoon(0)
        }
        this.emit()
      }),
      connection.onSyncHint(() => this.deps.sync?.syncSoon(SYNC_AFTER_HINT_MS)),
      connection.onFlight((flight) => {
        this.deps.onFlight?.(flight, () => connection.track)
        this.releaseHeldSelection()
      }),
      ...HOST_LINK_TOPICS.map((topic) =>
        connection.subscribe(topic, (payload) => this.republish(topic, payload))
      )
    ]
    return connection
  }

  /**
   * Stores the pairing, and says so on screen when it could not be.
   *
   * @param link What to store.
   * @param failed Notes what was lost.
   */
  private keep(link: StoredHostLink, failed: () => void): void {
    this.deps.store.save(link).catch((error: unknown) => {
      logger.warn('[host-link] could not store the token:', error)
      failed()
      this.emit()
    })
  }

  /**
   * @returns What the next connection checks the certificate against. Only a pairing connection has no pin to check, and takes the one
   *   shown; any other connection with no pin to check against is given one nothing matches, so it never opens.
   */
  private socketPin(): SocketPin {
    return {
      expected: this.pairing ? null : (this.pin ?? ''),
      onCertificate: (seen) => {
        this.seenPin = seen
      },
      onRefused: (reason) => {
        this.refusal = reason
        this.emit()
      }
    }
  }

  private close(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe()
    this.unsubscribers = []
    this.heldSelection = null
    this.deps.onFlight?.(null, () => [])
    this.connection?.stop()
    this.connection = null
  }

  /**
   * @param topic A topic the host published.
   * @param payload Its new value.
   */
  private republish<T extends LiveTopic>(topic: T, payload: unknown): void {
    const mapped = this.deps.mapTopic ? this.deps.mapTopic(topic, payload) : payload
    // A value that cannot be re-labelled yet (its flight has not synced) is held back, not shown against the wrong flight.
    // A null is the host clearing the topic (a finished routine, a cleared route) and must reach the hub like any other value, but only for a topic
    // that can be cleared: a host on another version could send null for one a panel reads without checking (the live telemetry, a transcript).
    if (topic === 'procedureSelection') this.heldSelection = { payload }
    const publishable = mapped !== HELD_BACK && (mapped !== null || CLEARABLE_TOPICS.has(topic))
    if (publishable) this.deps.hub.publish(topic, mapped as LiveTopics[T])
    // The sim PC's own word, not parsed: a status that is not an object is ignored.
    if (topic === 'simConnectionStatus' && typeof payload === 'object' && payload !== null) {
      this.hostSimChanged((payload as LiveTopics['simConnectionStatus']).state)
    }
  }

  /** A flight message came: if the sim PC is flying, its last procedure choice is shown (it may have arrived before the flight message, or not since). */
  private releaseHeldSelection(): void {
    const held = this.heldSelection
    if (held) this.republish('procedureSelection', held.payload)
  }

  /** Takes GSX's open menu and text prompt off this computer's screens: no answer can reach it. The host sends them again if they are still open. */
  private forgetGsxQuestion(): void {
    const { gsxRemoteMenu, gsxRemotePrompt } = this.deps.hub.snapshot()
    if (gsxRemoteMenu?.menuShown) this.deps.hub.publish('gsxRemoteMenu', EMPTY_MENU)
    if (gsxRemotePrompt) this.deps.hub.publish('gsxRemotePrompt', null)
  }

  /** Takes what came live from the sim PC off this computer's screens: the sim's state and GSX's open question. */
  private clearHostScreens(): void {
    this.setHostSim('disconnected')
    this.forgetGsxQuestion()
  }

  private hostSimChanged(state: NonNullable<HostLinkStatus['hostSim']>): void {
    this.setHostSim(state)
    this.emit()
  }

  private setHostSim(state: NonNullable<HostLinkStatus['hostSim']>): void {
    if (state === 'disconnected' && this.hostSim !== 'disconnected') {
      this.deps.hub.publish('simConnectionStatus', { state: 'disconnected' })
    }
    this.hostSim = state
  }

  /** Says in main.log when the link's state changes (connected, offline, a refusal), once per change, so a quiet log can be told from a dropped link. */
  private logState(): void {
    const state = this.getStatus().state
    if (state === this.loggedState) return
    this.loggedState = state
    logger.info(`[host-link] link to the sim PC: ${state}`)
  }

  private emit(): void {
    this.logState()
    this.deps.onStatus(this.getStatus())
  }
}
