/**
 * The second-screen page's link to the PC (winglog-backend's docs/plans/lan-web-viewer.md): pairs once with the code the PC shows, keeps
 * the token it hands back, and from then on says hello with it, receives the snapshot and each live topic, and reconnects when the link
 * drops. Holds no UI; the page reads `state`, `flight` and the topics from it.
 */

import type { LiveSnapshot, LiveTopic, LiveTopics } from '@shared/live'
import type { LanFlightSnapshot, TrackPoint } from '@shared/ipc'
import {
  AIRPORT_REFRESH_QUERIES,
  isKept,
  isWorthKeeping,
  laneOf,
  LAN_QUERY_KINDS,
  type LanQueryLane
} from '@shared/lan-queries'
import { queryFailedReport } from '@shared/lan-report'
import { parseServerMessage } from '@shared/lan-server-message'
import { SleepHold } from '@shared/sleep-hold'

/** Where the link stands. */
export type LanLinkState =
  | 'starting'
  /** No token yet, or the PC no longer knows it: the person types the code. */
  | 'needs-pairing'
  /** The code was wrong, or the pairing window had closed. */
  | 'wrong-code'
  | 'connected'
  /** The link dropped; trying again. */
  | 'offline'

/** The part of a browser WebSocket the link uses. */
export interface LinkSocket {
  readonly readyState: number
  send(text: string): void
  close(): void
  // Handlers are typed `never` so a browser WebSocket (whose handlers take an Event) fits as well as the test double.
  onopen: ((event: never) => void) | null
  onmessage: ((event: never) => void) | null
  onclose: ((event: never) => void) | null
}

/**
 * The English a command or lookup fails with. A twin's `HostLink` matches these to give the pilot the text in their language; the phone's
 * page never shows them (it catches a failed lookup and says what it could not load in its own words).
 */
export const LINK_FAILURE = {
  /** The link is down (or was down too long for a lookup that was waiting). */
  notConnected: 'Not connected',
  /** The last of the four tries was answered with an error (a refusal, a failure, or busy): the earlier ones may have timed out. */
  couldNotAnswer: 'The PC could not answer',
  /** The last of the four tries had no answer in time: the earlier ones may have been answered with an error. */
  didNotAnswer: 'The PC did not answer',
  /** The PC turned the lookup down (a refusal with a reason, see `LookupRefused`); not tried again. */
  refused: 'The PC refused'
} as const

/** What a lookup the PC refused is rejected with: its reason is whatever the PC said, not trusted, so a reader checks it against the ones it knows. */
export class LookupRefused extends Error {
  /** @param reason The PC's reason code, unchecked. */
  constructor(readonly reason: string) {
    super(LINK_FAILURE.refused)
    this.name = 'LookupRefused'
  }
}

/** Where the token is kept: the browser's local storage, or a stand-in in tests. */
export interface TokenStore {
  get(): string | null
  set(token: string): void
  clear(): void
}

/** Most lookups of each lane asked of the PC at once: it answers this many per device and says busy to the rest, so the rest wait their turn here. */
const MAX_IN_FLIGHT: Record<LanQueryLane, number> = { fast: 4, slow: 2 }

/** How long a lookup waits for its answer, in milliseconds: quick ones answer from the PC's own data, slow ones reach the sim or the internet. */
const QUERY_TIMEOUT_MS: Record<LanQueryLane, number> = { fast: 10_000, slow: 180_000 }

/** How many times a lookup is sent before it is given up on (the first, and three retries). */
const MAX_TRIES = 4

/** The wait before the first retry of a lookup that failed or timed out, in milliseconds. It doubles each time, with jitter. */
const RETRY_BASE_MS = 1000

/** A connected link that has heard nothing for this long is treated as dead: the PC sends a heartbeat every 10 s. */
const STALE_MS = 35_000
/** How often the link checks it has heard from the PC. */
const STALE_CHECK_MS = 5_000
/** A link heard from this recently is left alone on a wake, in milliseconds: the PC sends a heartbeat every 10 seconds. */
const HEARD_RECENTLY_MS = 15_000

/** Longest wait between reconnect attempts, in milliseconds. */
const MAX_BACKOFF_MS = 10_000
/** How long a scanned code is worth sending: the sim PC's pairing window closes after five minutes. */
const OFFERED_CODE_MS = 5 * 60 * 1000

type StateListener = (state: LanLinkState) => void

/** A lookup asked of the PC, with everything waiting on its answer. */
interface Lookup {
  name: string
  args: unknown[]
  lane: LanQueryLane
  /** What identifies the ask for sharing and keeping, when the answer may be kept. */
  key: string | null
  waiters: { resolve: (data: unknown) => void; reject: (error: Error) => void }[]
  /** How many times it has been sent. */
  tries: number
  /** The id of the send that is out, and its timeout. */
  id?: number
  timer?: ReturnType<typeof setTimeout>
  retry?: ReturnType<typeof setTimeout>
}

/** The most of a close's reason written to the log. */
const MAX_LOGGED_REASON_CHARS = 120

/** The link to the PC: pairing, the live topics and the active flight's track. */
export class LanConnection {
  private socket: LinkSocket | null = null
  private current: LanLinkState = 'starting'
  private backoff = 1000
  private retry: ReturnType<typeof setTimeout> | null = null
  private pairingCode: string | null = null
  /** A code scanned off the sim PC's screen while a token was held: used if the sim PC turns the token down while the code can still be good. */
  private offered: { code: string; until: number } | null = null
  /** What this device says it is when it pairs: a twin (another WingLog) says so; a second screen says nothing. */
  private pairingKind: 'twin' | null = null
  private stopped = false
  /**
   * The PC said `paired` and the snapshot has not come yet. A twin's pairing socket is closed by the PC as soon as it has paired (a socket with no
   * token may only pair), so its close is not the link dropping: the link opens again at once with the new token, with no wait and no "offline".
   */
  private pairedAwaitingSnapshot = false
  private flightSnapshot: LanFlightSnapshot | null = null
  private trackPoints: TrackPoint[] = []
  private readonly trackListeners = new Set<() => void>()
  private nextQueryId = 1
  private lastHeard = 0
  /** Set while the link is held closed for sleep. */
  private held: SleepHold | null = null
  private watchdog: ReturnType<typeof setInterval> | null = null
  /** Lookups out with the PC, by the id they were sent with. */
  private readonly inFlight = new Map<number, Lookup>()
  /** Lookups waiting for one of the PC's few lookup slots, by lane, oldest first. */
  private readonly waiting: Record<LanQueryLane, Lookup[]> = { fast: [], slow: [] }
  /** Lookups waiting out the pause before a retry. */
  private readonly retrying = new Set<Lookup>()
  /** Lookups of a kept kind that are out or waiting, so the same ask made twice shares one request. */
  private readonly sharing = new Map<string, Lookup>()
  /** Answers kept for the length of this connection (see `isKept`). */
  private readonly kept = new Map<string, { data: unknown; subject: unknown }>()
  /** When the link dropped with lookups waiting, so they can be given up on if it does not come back. */
  private downSince: number | null = null
  /** The failed attempt last written to the log, so that a reconnect loop writes it once; forgotten on connecting. */
  private loggedFailure: string | null = null
  /** Whether the link has been up before, so a later one is a reconnection. */
  private hasConnected = false
  private readonly topics: Partial<LiveTopics> = {}
  private readonly stateListeners = new Set<StateListener>()
  private readonly syncListeners = new Set<() => void>()
  private readonly topicListeners = new Map<LiveTopic, Set<(payload: never) => void>>()
  private readonly flightListeners = new Set<(flight: LanFlightSnapshot | null) => void>()

  /**
   * @param url The WebSocket address (`ws://host:port/live`).
   * @param store Where the device token is kept.
   * @param createSocket Opens a socket (the browser's WebSocket in the page).
   * @param deviceName The label the PC shows for this device when it pairs.
   * @param log Where the link says why it dropped (the sim PC's log on a twin); nothing on the second screen's page.
   * @param syncVersion The sync protocol version a twin speaks, said in its hello so the sim PC can show which computer needs updating; the phone says none.
   * @param syncSchema The newest migration a twin's database has applied, said beside the sync version; the phone says none.
   */
  constructor(
    private readonly url: string,
    private readonly store: TokenStore,
    private readonly createSocket: (url: string) => LinkSocket,
    private readonly deviceName: string,
    /** Where the link says why it dropped (the sim PC's log on a twin); nothing on the second screen's page. */
    private readonly log: (line: string) => void = () => undefined,
    /** The sync protocol version a twin speaks, said in its hello so the sim PC can show which computer needs updating; the phone says none. */
    private readonly syncVersion: number | null = null,
    /** The newest migration a twin's database has applied, said beside the sync version; the phone says none. */
    private readonly syncSchema: number | null = null
  ) {}

  /** @returns Where the link stands. */
  get state(): LanLinkState {
    return this.current
  }

  /** @returns The active flight and its track, or null when the PC isn't tracking one. */
  get flight(): LanFlightSnapshot | null {
    return this.flightSnapshot
  }

  /**
   * Sends the PC a command (the same validated ones the app's own window uses).
   *
   * @param name The command's name.
   * @param args Its arguments.
   * @throws When the link is not up.
   */
  command(name: string, ...args: unknown[]): void {
    if (!this.socket || this.current !== 'connected') throw new Error(LINK_FAILURE.notConnected)
    this.socket.send(JSON.stringify({ t: 'cmd', name, args }))
  }

  /**
   * Asks the PC for read-only data the page needs (the airfield list, a taxi chart, stands, procedures). Quick and slow lookups use
   * separate slots, a failed or unanswered one is asked again (waiting longer each time), the same lookup asked twice is one request,
   * and an answer about data that only changes when the PC refreshes it is kept for the length of the connection.
   *
   * @param name The lookup's name.
   * @param args Its arguments, such as an airport code.
   * @returns The answer; rejects when the link is down, or the PC could not answer after MAX_TRIES tries.
   */
  query(name: string, ...args: unknown[]): Promise<unknown> {
    const key = isKept(name) ? JSON.stringify([name, args]) : null
    const keptAnswer = key === null ? undefined : this.kept.get(key)
    if (keptAnswer) return Promise.resolve(keptAnswer.data)
    if (!this.socket || this.current !== 'connected')
      return Promise.reject(new Error(LINK_FAILURE.notConnected))
    return new Promise((resolve, reject) => {
      const shared = key === null ? undefined : this.sharing.get(key)
      if (shared) {
        shared.waiters.push({ resolve, reject })
        return
      }
      const lookup: Lookup = { name, args, lane: laneOf(name), key, waiters: [{ resolve, reject }], tries: 0 }
      if (key !== null) this.sharing.set(key, lookup)
      this.waiting[lookup.lane].push(lookup)
      this.sendWaiting()
    })
  }

  /**
   * Tells the PC about something that happened on the page, so its log shows both sides of a problem. A code from a fixed list
   * (shared/lan-report.ts), with a short detail for the few codes that take one; nothing is sent while the link is down.
   *
   * @param code What happened.
   * @param detail A revision ("r12") or an error's message, for the codes that carry one.
   */
  report(code: string, detail?: string): void {
    if (this.socket && this.current === 'connected')
      this.socket.send(
        JSON.stringify(detail === undefined ? { t: 'report', code } : { t: 'report', code, detail })
      )
  }

  /** Sends waiting lookups while the PC has a slot free for them in their lane. */
  private sendWaiting(): void {
    const socket = this.socket
    if (!socket || this.current !== 'connected') return
    for (const lane of ['fast', 'slow'] as const) {
      const sent = [...this.inFlight.values()].filter((l) => l.lane === lane).length
      let free = MAX_IN_FLIGHT[lane] - sent
      while (free > 0) {
        const next = this.waiting[lane].shift()
        if (!next) break
        free -= 1
        const id = this.nextQueryId++
        next.id = id
        next.tries += 1
        next.timer = setTimeout(() => this.failed(next, LINK_FAILURE.didNotAnswer), QUERY_TIMEOUT_MS[lane])
        this.inFlight.set(id, next)
        socket.send(JSON.stringify({ t: 'query', id, name: next.name, args: next.args }))
      }
    }
  }

  /**
   * A send came to nothing (the PC could not answer, said busy, or did not answer in time): try again after a pause, or give up.
   *
   * @param lookup The lookup.
   * @param reason What to tell the callers if it is given up on.
   * @param waitMs How long the PC asked to wait (busy), when it said.
   */
  private failed(lookup: Lookup, reason: string, waitMs?: number): void {
    this.letGo(lookup)
    if (lookup.tries >= MAX_TRIES) {
      this.settle(lookup, new Error(reason))
      if (Object.hasOwn(LAN_QUERY_KINDS, lookup.name)) this.report(queryFailedReport(lookup.name))
      this.sendWaiting()
      return
    }
    const wait = waitMs ?? RETRY_BASE_MS * 2 ** (lookup.tries - 1) * (0.5 + Math.random() / 2)
    this.retrying.add(lookup)
    lookup.retry = setTimeout(() => {
      this.retrying.delete(lookup)
      this.waiting[lookup.lane].push(lookup)
      this.sendWaiting()
    }, wait)
    this.sendWaiting()
  }

  /**
   * @param lookup A lookup that was out: stops its timeout and frees its slot.
   */
  private letGo(lookup: Lookup): void {
    clearTimeout(lookup.timer)
    if (lookup.id !== undefined) this.inFlight.delete(lookup.id)
    lookup.id = undefined
  }

  /**
   * Ends a lookup for good, telling everyone waiting on it.
   *
   * @param lookup The lookup.
   * @param outcome The answer, or the error to give.
   */
  private settle(lookup: Lookup, outcome: Error | { data: unknown }): void {
    if (lookup.key !== null) this.sharing.delete(lookup.key)
    for (const waiter of lookup.waiters) {
      if (outcome instanceof Error) waiter.reject(outcome)
      else waiter.resolve(outcome.data)
    }
  }

  /** @returns The active flight's recorded track so far: the snapshot's points, then each new one; a new array whenever it changes. */
  get track(): TrackPoint[] {
    return this.trackPoints
  }

  /**
   * @param listener Called whenever the track changes.
   * @returns A function that stops it.
   */
  onTrack(listener: () => void): () => void {
    this.trackListeners.add(listener)
    return () => this.trackListeners.delete(listener)
  }

  /**
   * @param topic A live topic.
   * @returns Its latest value, or undefined if the PC has not sent one.
   */
  latest<T extends LiveTopic>(topic: T): LiveTopics[T] | undefined {
    return this.topics[topic]
  }

  /** Connects with the stored token, or waits for a code when there is none. */
  start(): void {
    this.stopped = false
    this.held = null
    if (!this.watchdog) this.watchdog = setInterval(() => this.checkHeard(), STALE_CHECK_MS)
    if (this.store.get()) this.connect()
    else this.setState('needs-pairing')
  }

  /**
   * Reconnects now. A phone that was locked or switched to another app often comes back with a socket the OS killed without telling the
   * page, so it looks connected and is not: the page calls this when it becomes visible again, or the network returns.
   */
  resume(): void {
    if (this.stopped || this.pairingCode !== null || !this.store.get()) return
    if (this.current === 'needs-pairing' || this.current === 'wrong-code') return
    this.held = null
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.backoff = 1000
    this.connect()
  }

  /**
   * This computer is going to sleep: tells the PC, closes the link and opens no other until `wake`, so that a sleeping computer's brief
   * dark wakes do not each reconnect it.
   */
  sleep(): void {
    if (this.stopped || this.held || this.pairingCode !== null || !this.store.get()) return
    if (this.current === 'needs-pairing' || this.current === 'wrong-code') return
    this.held = new SleepHold(STALE_CHECK_MS)
    this.log('this computer is going to sleep: the link is closed until it wakes')
    if (this.socket && this.current === 'connected') this.socket.send(JSON.stringify({ t: 'asleep' }))
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    // Forgotten before it is closed, so its close is not taken for the link dropping and retried.
    const old = this.socket
    this.socket = null
    old?.close()
    this.holdLookups()
    this.setState('offline')
  }

  /** This computer has woken, or been unlocked: connects at once, unless the link is up and the PC has just been heard from. */
  wake(): void {
    if (!this.held && this.current === 'connected') {
      if (Date.now() - this.lastHeard < HEARD_RECENTLY_MS) return
      // As for a link that went silent: being offline is what makes the new link sync, and refuses commands meanwhile.
      this.setState('offline')
    }
    this.resume()
  }

  /** Closes the link and stops reconnecting. */
  stop(): void {
    this.stopped = true
    if (this.watchdog) clearInterval(this.watchdog)
    this.watchdog = null
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.socket?.close()
    this.socket = null
    this.failAllLookups(new Error(LINK_FAILURE.notConnected))
  }

  /**
   * Pairs with the code the PC shows.
   *
   * @param code What the person typed.
   * @param kind `twin` when this is another WingLog, which pairs with its own code; left out for a second screen.
   */
  pair(code: string, kind?: 'twin'): void {
    this.offered = null
    this.pairingCode = code.trim()
    this.pairingKind = kind ?? null
    this.setState('starting')
    this.connect()
  }

  /**
   * Takes a code scanned off the sim PC's screen. With no token held it pairs at once. With one, the token is tried first, so a scan by a
   * paired device does not pair it twice, and the code is used if the sim PC turns the token down: a device removed on the sim PC would
   * otherwise be asked to type the code it has just scanned.
   *
   * @param code The six digits from the page's address.
   */
  offerCode(code: string): void {
    if (!this.store.get()) {
      this.pair(code)
      return
    }
    this.offered = { code, until: Date.now() + OFFERED_CODE_MS }
    // A link that looks connected may be one the sim PC has removed since (a phone that was locked): connecting again finds out.
    if (this.current === 'connected') this.resume()
  }

  /**
   * @param listener Called when the PC says its database changed (a twin is told; a phone never is).
   * @returns A function that stops it.
   */
  onSyncHint(listener: () => void): () => void {
    this.syncListeners.add(listener)
    return () => this.syncListeners.delete(listener)
  }

  /**
   * @param listener Called whenever the state changes.
   * @returns A function that stops it.
   */
  onState(listener: StateListener): () => void {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }

  /**
   * @param listener Called when the snapshot replaces the flight.
   * @returns A function that stops it.
   */
  onFlight(listener: (flight: LanFlightSnapshot | null) => void): () => void {
    this.flightListeners.add(listener)
    return () => this.flightListeners.delete(listener)
  }

  /**
   * @param topic A live topic.
   * @param listener Called with each new value of it.
   * @returns A function that stops it.
   */
  subscribe<T extends LiveTopic>(topic: T, listener: (payload: LiveTopics[T]) => void): () => void {
    const set = this.topicListeners.get(topic) ?? new Set()
    set.add(listener as (payload: never) => void)
    this.topicListeners.set(topic, set)
    return () => set.delete(listener as (payload: never) => void)
  }

  private setState(state: LanLinkState): void {
    if (state === this.current) return
    this.current = state
    for (const listener of this.stateListeners) listener(state)
  }

  private connect(): void {
    // Forget the old socket before closing it, so its close is not mistaken for the link dropping.
    const old = this.socket
    this.socket = null
    old?.close()
    // Its close then does nothing (it is no longer this.socket), so what was out on it is taken in hand here, as a clean close does: the lookups go
    // back to waiting without using up a try, and are sent on the new link. Without this a lookup out at a silent drop (the link taken as dead after
    // 35 s, or a phone coming back) waited out its own limit, 3 minutes for a sync step, holding one of the two slow slots the whole time.
    if (old) this.holdLookups()
    const socket = this.createSocket(this.url)
    this.socket = socket
    socket.onopen = () => {
      if (this.pairingCode !== null) {
        socket.send(
          JSON.stringify({
            t: 'pair',
            code: this.pairingCode,
            name: this.deviceName,
            ...(this.pairingKind ? { kind: this.pairingKind } : {})
          })
        )
      } else {
        socket.send(
          JSON.stringify({
            t: 'hello',
            token: this.store.get(),
            ...(this.syncVersion === null ? {} : { syncVersion: this.syncVersion }),
            ...(this.syncSchema === null ? {} : { syncSchema: this.syncSchema })
          })
        )
      }
    }
    socket.onmessage = (event: { data: unknown }) => {
      // A closing socket still delivers what was on its way: a forgotten one must not say the link is up.
      if (this.socket === socket) this.handle(typeof event.data === 'string' ? event.data : '')
    }
    socket.onclose = (event: { code?: number; reason?: string }) => {
      if (this.socket !== socket) return
      this.logClose(event)
      this.socket = null
      this.holdLookups()
      if (this.stopped) return
      if (this.pairedAwaitingSnapshot) {
        this.pairedAwaitingSnapshot = false
        this.connect()
        return
      }
      if (this.pairingCode !== null) {
        // The PC never answered the code (it was unreachable): back to asking for it, as there is no token to retry with.
        this.pairingCode = null
        this.setState('needs-pairing')
        return
      }
      if (this.current === 'connected' || this.current === 'offline' || this.current === 'starting') {
        this.setState('offline')
        this.scheduleRetry()
      }
    }
  }

  /**
   * Writes why a socket closed. A link that was up is written each time; a failed attempt only when it failed differently from the last
   * one, since a sim PC that is off fails every retry for as long as it stays off.
   *
   * @param event The close: its code, and why when something is known. The reason is the other side's or the socket's text.
   */
  private logClose(event: { code?: number; reason?: string } | undefined): void {
    const reason = String(event?.reason ?? '')
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
      .slice(0, MAX_LOGGED_REASON_CHARS)
    const cause = `code ${event?.code ?? 'unknown'}${reason ? `, ${reason}` : ''}`
    if (this.current === 'connected') {
      this.log(`socket closed (${cause})`)
    } else if (cause !== this.loggedFailure) {
      this.loggedFailure = cause
      this.log(`attempt closed before connected (${cause})`)
    }
  }

  private scheduleRetry(): void {
    if (this.retry) clearTimeout(this.retry)
    this.retry = setTimeout(() => {
      this.retry = null
      if (!this.stopped && this.store.get()) this.connect()
    }, this.backoff)
    this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS)
  }

  /** A link that says it is connected but has heard nothing for a while is dead (the PC froze or went away): say so and reconnect. */
  private checkHeard(): void {
    if (this.held?.missedWake()) {
      this.log('awake for two minutes with no wake announced: the link is opened again')
      this.resume()
    }
    this.failStaleLookups()
    if (this.current !== 'connected' || Date.now() - this.lastHeard < STALE_MS) return
    this.log(
      `heard nothing from the sim PC for ${Math.round((Date.now() - this.lastHeard) / 1000)} s: the link is taken as dead, and opened again`
    )
    this.setState('offline')
    this.resume()
  }

  private handle(text: string): void {
    const message = parseServerMessage(text)
    if (!message) return
    this.lastHeard = Date.now()
    if (message.t === 'paired') {
      this.store.set(message.token)
      this.pairingCode = null
      this.pairedAwaitingSnapshot = true
    } else if (message.t === 'denied') {
      this.handleDenied()
    } else if (message.t === 'snapshot') {
      this.handleSnapshot(message.topics, message.flight)
    } else if (message.t === 'result') {
      this.answerQuery(message)
    } else if (message.t === 'sync') {
      for (const listener of this.syncListeners) listener()
    } else if (message.t === 'flight') {
      this.replaceFlight(message.flight)
    } else if (message.t === 'topic') {
      ;(this.topics as Record<string, unknown>)[message.name] = message.payload
      this.followTrack(message.name, message.payload)
      this.emit(message.name, message.payload)
    }
  }

  /**
   * @param message The PC's answer to a lookup.
   */
  private answerQuery(message: {
    id: number
    data?: unknown
    error?: true
    busy?: true
    retryAfterMs?: number
    refused?: true
    reason?: string
  }): void {
    const lookup = this.inFlight.get(message.id)
    if (!lookup) return
    if (message.error && message.refused) {
      // Turned down, not failed: no more tries, and no report of a failure.
      this.letGo(lookup)
      this.settle(lookup, new LookupRefused(message.reason ?? ''))
      this.sendWaiting()
      return
    }
    if (message.error) {
      this.failed(lookup, LINK_FAILURE.couldNotAnswer, message.busy ? message.retryAfterMs : undefined)
      return
    }
    this.letGo(lookup)
    if (lookup.key !== null && isWorthKeeping(message.data)) {
      this.kept.set(lookup.key, { data: message.data, subject: lookup.args[0] })
    }
    // A refresh from the sim makes what was kept about that airport out of date.
    if (AIRPORT_REFRESH_QUERIES.includes(lookup.name)) {
      for (const [key, entry] of this.kept) if (entry.subject === lookup.args[0]) this.kept.delete(key)
    }
    this.settle(lookup, { data: message.data })
    this.sendWaiting()
  }

  /**
   * The link dropped. Lookups that were out go back to waiting, without using up a try, and everything waits for the link to come
   * back; ones still waiting when it has been down for STALE_MS are failed (see `failStaleLookups`).
   */
  private holdLookups(): void {
    // Newest first, so the oldest ends up at the front again.
    for (const lookup of [...this.inFlight.values()].reverse()) {
      this.letGo(lookup)
      lookup.tries -= 1
      this.waiting[lookup.lane].unshift(lookup)
    }
    if (this.hasLookups()) this.downSince ??= Date.now()
  }

  private hasLookups(): boolean {
    return this.waiting.fast.length + this.waiting.slow.length + this.retrying.size > 0
  }

  /** Fails the lookups still waiting once the link has been down for STALE_MS: the page would rather say so than wait. */
  private failStaleLookups(): void {
    if (this.downSince === null || Date.now() - this.downSince < STALE_MS) return
    this.failAllLookups(new Error(LINK_FAILURE.notConnected))
  }

  /**
   * @param error What to tell everyone waiting.
   */
  private failAllLookups(error: Error): void {
    this.downSince = null
    for (const lookup of [...this.inFlight.values()]) this.letGo(lookup)
    for (const lookup of this.retrying) clearTimeout(lookup.retry)
    const all = [...this.waiting.fast, ...this.waiting.slow, ...this.retrying]
    this.waiting.fast.length = 0
    this.waiting.slow.length = 0
    this.retrying.clear()
    for (const lookup of all) this.settle(lookup, error)
  }

  /** The PC refused: a wrong code while pairing, otherwise a token it no longer knows (revoked). */
  private handleDenied(): void {
    if (this.pairingCode !== null) {
      this.pairingCode = null
      this.setState('wrong-code')
    } else {
      this.store.clear()
      // A token refused on the reconnect straight after pairing (revoked in that moment) is not followed by another reconnect with none.
      this.pairedAwaitingSnapshot = false
      if (this.offered && Date.now() < this.offered.until) this.pair(this.offered.code)
      else this.setState('needs-pairing')
    }
  }

  /**
   * The full picture sent after hello or pairing: replaces every topic and the flight, and the link is live.
   *
   * @param topics Every topic the PC has published.
   * @param flight The flight being tracked, if any.
   */
  private handleSnapshot(topics: LiveSnapshot, flight: LanFlightSnapshot | null): void {
    this.backoff = 1000
    this.loggedFailure = null
    this.pairedAwaitingSnapshot = false
    // The token was taken: the scanned code is not wanted.
    this.offered = null
    // The PC may have refreshed its data, or restarted, while the link was down.
    this.kept.clear()
    this.downSince = null
    for (const key of Object.keys(this.topics)) delete this.topics[key as LiveTopic]
    Object.assign(this.topics, topics)
    this.setState('connected')
    // The PC's log then shows when a locked or roaming phone rejoined, beside what it did while the PC could not hear it.
    if (this.hasConnected) this.report('reconnected')
    this.hasConnected = true
    this.sendWaiting()
    this.replaceFlight(flight)
    for (const [topic, value] of Object.entries(topics)) this.emit(topic as LiveTopic, value)
  }

  /**
   * @param flight The flight now being tracked, or null.
   */
  private replaceFlight(flight: LanFlightSnapshot | null): void {
    this.flightSnapshot = flight
    this.setTrack(flight?.trackPoints ?? [])
    for (const listener of this.flightListeners) listener(flight)
  }

  private setTrack(points: TrackPoint[]): void {
    this.trackPoints = points
    for (const listener of this.trackListeners) listener()
  }

  /**
   * Keeps the track current from the two topics that carry it: a new point is added, and a cleanup pass's changed points (it sends only those) are patched in by id.
   *
   * @param topic The topic that arrived.
   * @param payload Its value.
   */
  private followTrack(topic: LiveTopic, payload: unknown): void {
    if (topic === 'trackingPointsUpdated' && Array.isArray(payload)) {
      const byId = new Map((payload as TrackPoint[]).map((p) => [p.id, p]))
      if (byId.size > 0) this.setTrack(this.trackPoints.map((p) => byId.get(p.id) ?? p))
    } else if (topic === 'trackingPoint' && typeof payload === 'object' && payload !== null) {
      const point = payload as TrackPoint
      if (!this.trackPoints.some((p) => p.id === point.id)) this.setTrack([...this.trackPoints, point])
    }
  }

  private emit(topic: LiveTopic, payload: unknown): void {
    for (const listener of this.topicListeners.get(topic) ?? []) listener(payload as never)
  }
}
