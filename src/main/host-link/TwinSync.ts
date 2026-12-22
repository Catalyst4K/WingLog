/**
 * Keeps a client's database in step with the sim PC's (winglog-backend's docs/plans/multi-device.md, Part 4): one sync at a time (a hint
 * during one asks for another when it ends), a short wait after a write so a burst is one sync, and a status Settings can show. The work
 * is the cloud sync engine's, with cursors of its own so it never moves the cloud account's. The first sync after pairing also takes the sim
 * PC's SimBrief username and units (twin-settings.ts).
 */

import type { WingLogDb } from '../db/client'
import { logger } from '../logging/logger'
import { runLogged } from '../logging/run-logged'
import { raiseCounterMark } from '../sync/counter-mark'
import { resetPeer, runCursorSync, type PagedSyncClient } from '../sync/cursor-sync'
import { forgetPeerSnapshot, snapshotBeforeFirstPeerSync } from '../sync/first-sync-backup'
import { compareSyncVersions, localSyncVersion, type SyncVersion } from '../sync/sync-version'
import {
  simPcSettingsWanted,
  storeTwinSettings,
  wantSimPcSettings,
  type TwinSettings
} from '../sync/twin-settings'

/** The client the twin's sync needs: pages and pushes, the sim PC's version to check before either, and its settings for a new pairing. */
export type TwinSyncClient = PagedSyncClient & {
  version(): Promise<SyncVersion>
  settings(): Promise<TwinSettings>
}

/** Asks the sim PC a lookup (`HostLink.query`). */
export type SimPcAsk = (name: string, ...args: unknown[]) => Promise<unknown>

/** What Settings shows of the sync. */
export interface TwinSyncStatus {
  state: 'idle' | 'syncing' | 'error'
  /** When the last sync finished without a problem, ISO text. */
  lastSyncedAt: string | null
  /** Why no sync was tried: the two computers run different versions, and this says which one to update. Null otherwise. */
  problem: 'update-this-computer' | 'update-sim-pc' | null
}

/** The part of sync the link uses. */
export interface TwinSyncPort {
  /** Runs a sync now, or after the one under way; resolves when it has ended. */
  run(): Promise<boolean>
  /** Asks for a sync after a wait (a later ask moves it). */
  syncSoon(delayMs: number): void
  status(): TwinSyncStatus
  /**
   * Forgets what has been sent to and taken from the sim PC, so the next sync with it is a full one (a new sim PC database is sent everything)
   * and takes its SimBrief username and units where this computer has none.
   */
  forgetCursors(): void
  /** Called whenever the status changes. */
  onChange(listener: () => void): void
}

/** The name this computer keeps the sim PC's cursors and its rows' origin under. */
const HOST_PEER = 'host'

/** How long after a write a client syncs, in milliseconds. */
export const SYNC_AFTER_WRITE_MS = 2000

/** How long after a sync that failed it is tried again, in milliseconds: this the first time, twice as long after each further failure. */
export const RETRY_FIRST_MS = 5000

/** The longest wait between two tries. */
export const RETRY_MAX_MS = 5 * 60_000

/** The sync between this computer and the sim PC. */
export class TwinSync implements TwinSyncPort {
  private current: TwinSyncStatus = { state: 'idle', lastSyncedAt: null, problem: null }
  private running = false
  private forgetWhenDone = false
  /** Counts the times the sim PC was forgotten, so a sync can tell that the one it started with is gone. */
  private simPcGeneration = 0
  private again = false
  private tracksRunning = false
  private waiting: { promise: Promise<boolean> } | null = null
  private timer: NodeJS.Timeout | null = null
  /** Syncs that have failed one after another. */
  private failures = 0
  private readonly listeners: (() => void)[] = []

  /**
   * @param deps The database and its path (where conflicts are logged), and the client that reaches the sim PC.
   * @param deps.db The database.
   * @param deps.dbPath The database file's path.
   * @param deps.client The sync client over the link.
   * @param deps.canSync Whether the link is up: a sync asked for while it is not waits for the next time it comes up.
   * @param deps.afterSync Work to do once the tables are level, such as bringing the tracks of completed flights. It is given a function that
   *   makes its `ask` fail once the sim PC has been forgotten, so a pass begun with the old sim PC does not carry on with the new one.
   */
  constructor(
    private readonly deps: {
      db: WingLogDb
      dbPath: string
      client: TwinSyncClient
      canSync: () => boolean
      afterSync?: (guard: (ask: SimPcAsk) => SimPcAsk) => Promise<unknown>
    }
  ) {}

  status(): TwinSyncStatus {
    return this.current
  }

  forgetCursors(): void {
    this.simPcGeneration++
    this.failures = 0
    resetPeer(this.deps.db, HOST_PEER)
    forgetPeerSnapshot(this.deps.db, HOST_PEER)
    wantSimPcSettings(this.deps.db)
    // A sync under way with the sim PC before can still save its cursors and origin marks after this, so they are forgotten again when it
    // ends, before any sync with the new one (review of M8).
    if (this.running) this.forgetWhenDone = true
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener)
  }

  syncSoon(delayMs: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      runLogged('twin sync', this.run())
    }, delayMs)
    this.timer.unref()
  }

  /** Stops a sync that is waiting (the app is quitting). */
  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /**
   * Runs one sync now, or, when one is under way, again straight after it; resolves when the sync asked for has ended.
   * Never rejects: a failure is the status's error.
   *
   * @returns True when the sync ended well, false when the link is down or it failed.
   */
  async run(): Promise<boolean> {
    if (!this.deps.canSync()) return false
    if (this.running) {
      this.again = true
      return (await this.waiting?.promise) ?? false
    }
    this.running = true
    const waiting = this.startWaiting()
    const lastSyncedAt = this.current.lastSyncedAt
    this.set({ state: 'syncing', lastSyncedAt, problem: null })
    let failed = false
    try {
      // Two computers that speak different versions of the sync, or keep different databases, do not sync: the live view still works, and
      // Settings says which one to update.
      const client = this.clientForThisSync()
      const verdict = compareSyncVersions(localSyncVersion(this.deps.db), await client.version())
      if (verdict === 'same') {
        await this.takeSettingsOnce(client)
        snapshotBeforeFirstPeerSync(this.deps.db, this.deps.dbPath, HOST_PEER)
        const result = await runCursorSync(
          this.deps.db,
          client,
          { email: 'twin', token: '' },
          this.deps.dbPath,
          HOST_PEER
        )
        this.set({ state: 'idle', lastSyncedAt: result.syncedAt, problem: null })
        this.bringTracks()
      } else {
        logger.warn(
          `[twin-sync] not syncing: the sim PC and this computer run different versions (${verdict})`
        )
        this.set({ state: 'error', lastSyncedAt, problem: verdict })
      }
    } catch (error) {
      failed = true
      logger.warn('[twin-sync] sync with the sim PC failed:', error)
      this.set({ state: 'error', lastSyncedAt, problem: null })
    } finally {
      this.running = false
      // Whatever this sync sent the sim PC has numbers in this database's counter that a restore of it must not take back. A push raises the
      // mark before it sends; this one covers the rest of the sync.
      raiseCounterMark(this.deps.db, this.deps.dbPath)
      if (this.forgetWhenDone) {
        this.forgetWhenDone = false
        resetPeer(this.deps.db, HOST_PEER)
      }
    }
    const ok = this.current.state === 'idle'
    if (!failed) this.failures = 0
    // A change made during this sync gets one more, and whoever asked during it hears that one's result.
    let result = ok
    if (this.again) {
      this.again = false
      result = await this.run()
    } else if (failed) {
      this.retryLater()
    }
    waiting.settle(result)
    return result
  }

  /**
   * Tries a failed sync again after a wait: while the link stays up nothing else asks until the next write, so rows made on either computer
   * would sit unsent. A sync already waiting is left as it is.
   */
  private retryLater(): void {
    if (this.timer) return
    this.syncSoon(Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** this.failures))
    this.failures++
  }

  /**
   * Takes the sim PC's SimBrief username and units when this computer has just paired. A failure is logged and left to the next sync: it does
   * not stop this one.
   *
   * @param client The client for this sync.
   */
  private async takeSettingsOnce(client: TwinSyncClient): Promise<void> {
    if (!simPcSettingsWanted(this.deps.db)) return
    try {
      storeTwinSettings(this.deps.db, await client.settings())
    } catch (error) {
      logger.warn('[twin-sync] could not take the sim PC’s settings:', error)
    }
  }

  /**
   * @returns The client for one sync, which refuses to ask, and refuses an answer, once the sim PC has been forgotten: the link asks whichever
   *   connection is current, so a sync begun with the old sim PC would otherwise carry on with the new one, saying the old one's counter to it
   *   (which gives it a new epoch for no reason).
   */
  private clientForThisSync(): TwinSyncClient {
    const client = this.deps.client
    const stillSame = this.sameSimPcCheck()
    return {
      version: async () => {
        stillSame()
        const version = await client.version()
        stillSame()
        return version
      },
      settings: async () => {
        stillSame()
        const settings = await client.settings()
        stillSame()
        return settings
      },
      syncPullPage: async (...args) => {
        stillSame()
        const page = await client.syncPullPage(...args)
        stillSame()
        return page
      },
      syncPush: async (...args) => {
        stillSame()
        // Before the rows leave: the sim PC holds them from here on, so a restore of this database to before them must show even when the app
        // dies before this sync's end (review of 2026-11-17). The cloud's push needs no mark: it keeps no origin per device, and a restored
        // database also has its cloud pull cursor back, so it is given its own rows again.
        raiseCounterMark(this.deps.db, this.deps.dbPath)
        const result = await client.syncPush(...args)
        stillSame()
        return result
      }
    }
  }

  /**
   * @returns A check that throws once the sim PC has been forgotten since this was called.
   */
  private sameSimPcCheck(): () => void {
    const generation = this.simPcGeneration
    return () => {
      if (this.simPcGeneration !== generation) throw new Error('The sim PC changed during the sync')
    }
  }

  /**
   * Brings the tracks of completed flights after the tables are level, without holding anyone up: Fly, Start and Cancel wait for the sync
   * so the sim PC has the flight, and a long download of old tracks must not stand between a pilot and the button. One pass at a time; a
   * track that could not come now is asked for again at the next sync. A pass cut off because the sim PC was forgotten is begun again at once
   * by a sync of its own with the new one (version check and tables first), when the link is up, since a pass that was running would have kept
   * the sync that followed from starting its own.
   */
  private bringTracks(): void {
    const { afterSync } = this.deps
    if (!afterSync || this.tracksRunning) return
    this.tracksRunning = true
    const generation = this.simPcGeneration
    const stillSame = this.sameSimPcCheck()
    afterSync((ask) => async (name, ...args) => {
      // Tracks are asked for a page at a time by offset, so a pass that changed sim PC part-way through a track would store pages of two.
      stillSame()
      const answer = await ask(name, ...args)
      stillSame()
      return answer
    })
      .catch((error: unknown) => {
        logger.warn('[twin-sync] could not bring the tracks of completed flights:', error)
      })
      .finally(() => {
        this.tracksRunning = false
        if (this.simPcGeneration !== generation && this.deps.canSync()) runLogged('twin sync', this.run())
      })
  }

  /** @returns What those who ask during a sync wait on. */
  private startWaiting(): { settle: (ok: boolean) => void } {
    let settle: (ok: boolean) => void = () => {}
    const promise = new Promise<boolean>((resolve) => (settle = resolve))
    this.waiting = { promise }
    return { settle }
  }

  private set(next: TwinSyncStatus): void {
    this.current = next
    for (const listener of this.listeners) listener()
  }
}
