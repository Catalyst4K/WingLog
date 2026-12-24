/**
 * Downloads and installs a release from inside WingLog (winglog-backend's
 * docs/plans/one-click-update.md; the Mac's is DevVault Projects/WingLog/plans/mac-auto-update.md). The update check (update-check.ts) stays the source of truth
 * for whether there is an update; this is only the download-and-install mechanism, wrapping
 * electron-updater behind a small interface so it can be tested without a real installer.
 *
 * Nothing installs by itself: the pilot presses "Restart to update", and never while a flight is
 * being tracked.
 */

import { EventEmitter } from 'node:events'
import type { UpdateInstallOutcome, UpdateInstallState } from '@shared/ipc'

/** The slice of electron-updater's `AppUpdater` this uses. */
export interface UpdaterEngine {
  checkForUpdates(): Promise<{ updateInfo: { version: string } } | null>
  downloadUpdate(): Promise<string[]>
  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
}

export interface UpdateInstallerOptions {
  /** Null on a build that can't install by itself (unpackaged, dev build, Linux). */
  engine: UpdaterEngine | null
  isFlightActive: () => boolean
  /** True on a Mac, where macOS can only replace an app that isn't on a read-only volume. */
  needsApplicationsFolder?: boolean
  log?: (message: string) => void
}

/**
 * Whether this build can install an update itself: an installed Windows or Mac build of a release.
 * The dev build would replace itself with the public release, and an unpackaged or Linux build
 * has nothing to install with, so those keep "Download" opening the release page.
 *
 * @param build What kind of build is running.
 * @returns True if the in-app install is available.
 */
export function canInstallInApp(build: {
  isPackaged: boolean
  isDevBuild: boolean
  platform: string
}): boolean {
  const canPlatformInstall = build.platform === 'win32' || build.platform === 'darwin'
  return build.isPackaged && !build.isDevBuild && canPlatformInstall
}

const IDLE: UpdateInstallState = { supported: false, phase: 'idle', percent: 0 }

/**
 * Holds the download's progress and does the install.
 */
export class UpdateInstaller extends EventEmitter<{ state: [UpdateInstallState] }> {
  private state: UpdateInstallState
  private readonly log: (message: string) => void

  constructor(private readonly options: UpdateInstallerOptions) {
    super()
    this.log = options.log ?? (() => {})
    this.state = {
      ...IDLE,
      supported: options.engine !== null,
      ...(options.needsApplicationsFolder && { needsApplicationsFolder: true })
    }
    options.engine?.on('download-progress', (progress) => {
      if (this.state.phase === 'downloading')
        this.setState({ ...this.state, percent: toPercent(progress.percent) })
    })
    // A failed download rejects in download(). This is for what goes wrong after "Restart to update": on a Mac that is when the file
    // is handed to macOS, which refuses a bad signature or a read-only folder.
    options.engine?.on('error', (error) => {
      if (this.state.phase !== 'installing') return
      this.log(`install failed: ${error.message}`)
      this.setState({ ...this.state, phase: 'installFailed', percent: 0 })
    })
  }

  /**
   * @returns The current install state.
   */
  getState(): UpdateInstallState {
    return this.state
  }

  /**
   * Downloads `version` in the background. Does nothing if it is already downloading, ready or installing. After a failed install this
   * is "Try again".
   * The updater looks at the release itself; if it finds a different version from the one the
   * update check found, nothing is downloaded.
   *
   * @param version The version the update check found.
   */
  async download(version: string): Promise<void> {
    const { engine } = this.options
    if (!engine || ['downloading', 'ready', 'installing'].includes(this.state.phase)) return
    this.setState({ ...this.state, phase: 'downloading', percent: 0 })
    try {
      const found = await engine.checkForUpdates()
      if (found?.updateInfo.version !== version) {
        throw new Error(`the updater found ${found?.updateInfo.version ?? 'nothing'}, expected ${version}`)
      }
      await engine.downloadUpdate()
      this.setState({ ...this.state, phase: 'ready', percent: 100 })
    } catch (error) {
      this.log(`download failed: ${error instanceof Error ? error.message : String(error)}`)
      this.setState({ ...this.state, phase: 'error', percent: 0 })
    }
  }

  /**
   * Runs the downloaded installer and restarts WingLog. Refused while a flight is being tracked,
   * so an update can never close the app under a flight.
   *
   * @returns What happened.
   */
  installAndRestart(): UpdateInstallOutcome {
    const { engine } = this.options
    if (!engine || this.state.phase !== 'ready') return 'notReady'
    if (this.options.isFlightActive()) return 'flightActive'
    // Set first: the library can report an error from inside quitAndInstall (on Windows, with no downloaded installer to run).
    this.setState({ ...this.state, phase: 'installing' })
    engine.quitAndInstall(true, true)
    return 'started'
  }

  /** The restart's quit was cancelled at the close question: the update is still downloaded, so it is offered again. */
  quitCancelled(): void {
    if (this.state.phase === 'installing') this.setState({ ...this.state, phase: 'ready', percent: 100 })
  }

  private setState(state: UpdateInstallState): void {
    this.state = state
    this.emit('state', state)
  }
}

function toPercent(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : 0
}
