/**
 * Keeps the tray icon, the window's taskbar icon and the Dock icon matching the system's light or dark setting
 * (winglog-backend's docs/plans/logo-v2.md): the light mark "a" in light mode, the dark mark "b" in dark mode.
 * The Electron pieces come in through functions, so the choice is tested without Electron.
 */

import type { Platform } from '../platform/platform'

/** How long macOS is given to finish changing its appearance before the icon is chosen again. */
const APPEARANCE_SETTLE_MS = 500

/** What the switcher is built from. */
export interface AppIconSwitcherDeps {
  /** This machine's platform: macOS has a Dock icon, the others a taskbar icon on the window. */
  platform: Platform
  /** The picture's path for the system's setting right now. */
  currentIconPath: () => string
  /** Puts a picture on the tray icon, if there is one. */
  setTrayIcon: (path: string) => void
  /** Puts a picture on the window's taskbar icon (Windows and Linux). */
  setWindowIcon: (path: string) => void
  /** Puts a picture on the Dock icon (macOS). */
  setDockIcon: (path: string) => void
}

/** Applies the icon for the system's setting. Call `apply` at start-up and whenever the system's setting changes. */
export class AppIconSwitcher {
  constructor(private readonly deps: AppIconSwitcherDeps) {}

  /** Puts the picture for the system's current setting on every icon this platform can change while running. */
  apply(): void {
    const path = this.deps.currentIconPath()
    this.deps.setTrayIcon(path)
    if (this.deps.platform === 'darwin') this.deps.setDockIcon(path)
    else this.deps.setWindowIcon(path)
  }

  /**
   * macOS can notify us before Electron has refreshed its colours. Re-read the
   * appearance after the transition, even if Electron missed the update.
   *
   * @param preferences The macOS distributed notification service.
   * @returns Stops listening and cancels any pending refresh.
   */
  watchMacAppearance(
    preferences: Pick<Electron.SystemPreferences, 'subscribeNotification' | 'unsubscribeNotification'>
  ): () => void {
    let pending: ReturnType<typeof setTimeout> | undefined
    const id = preferences.subscribeNotification('AppleInterfaceThemeChangedNotification', () => {
      clearTimeout(pending)
      pending = setTimeout(() => this.apply(), APPEARANCE_SETTLE_MS)
    })
    return () => {
      preferences.unsubscribeNotification(id)
      clearTimeout(pending)
    }
  }
}
