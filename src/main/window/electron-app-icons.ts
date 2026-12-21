/** Connects system appearance changes to the running app icons and removes listeners on quit. */

import { app, nativeImage, nativeTheme, systemPreferences, type BrowserWindow } from 'electron'
import { onQuit } from '../logging/on-quit'
import { currentPlatform } from '../platform/platform'
import { AppIconSwitcher } from './AppIconSwitcher'
import type { TrayController } from './TrayController'

/**
 * @returns Whether the system is in dark mode. macOS is asked for its appearance right now, since Electron's own answer can be behind; it
 *   is used only where macOS cannot say, and on the other platforms.
 */
export function isSystemDark(): boolean {
  const appearance = currentPlatform() === 'darwin' ? systemPreferences.effectiveAppearance : 'unknown'
  return appearance === 'unknown' ? nativeTheme.shouldUseDarkColors : appearance === 'dark'
}

/**
 * Keeps the tray icon, the window's taskbar icon and the Dock icon on the mark that suits the system's light or dark setting,
 * now and whenever it changes (winglog-backend's docs/plans/logo-v2.md). The icon the system draws before WingLog runs stays the light mark.
 *
 * @param window The main window.
 * @param trayController Owns the tray icon.
 * @param currentIconPath The picture for the system's setting right now.
 */
export function keepAppIconsInStep(
  window: BrowserWindow,
  trayController: TrayController,
  currentIconPath: () => string
): void {
  const switcher = new AppIconSwitcher({
    platform: currentPlatform(),
    currentIconPath,
    setTrayIcon: (path) => trayController.setIcon(path),
    setWindowIcon: (path) => {
      if (!window.isDestroyed()) window.setIcon(nativeImage.createFromPath(path))
    },
    setDockIcon: (path) => app.dock?.setIcon(nativeImage.createFromPath(path))
  })
  switcher.apply()
  const apply = (): void => switcher.apply()
  nativeTheme.on('updated', apply)
  onQuit(app, 'stop icon updates', () => {
    nativeTheme.off('updated', apply)
  })
  if (currentPlatform() === 'darwin') {
    const stop = switcher.watchMacAppearance(systemPreferences)
    onQuit(app, 'stop Dock appearance updates', stop)
  }
}
