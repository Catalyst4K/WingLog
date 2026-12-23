/**
 * The thin border Windows 11 draws round a window, which follows the system's accent colour (a blue edge that looked foreign against the
 * app). It is set to the app's own ground colour, so the window's edge blends with the page; Windows 10 draws no such border and ignores it.
 * The main window's buttons, which sit in the page's header, take the theme's ink at the same moments (window/title-bar.ts).
 */

import { BrowserWindow, nativeTheme } from 'electron'
import type { Theme } from '@shared/ipc'
import { currentPlatform } from './platform/platform'
import { applyTitleBarInk } from './window/title-bar'

/** The page's ground colour in each theme (the renderer's `--background`). */
const GROUND_LIGHT = '#ebe8de'
const GROUND_DARK = '#100f0e'

/**
 * @param theme The theme setting.
 * @param systemIsDark Whether the system is in its dark mode (what "System" follows).
 * @returns Whether the page is dark in that theme.
 */
export function isPageDark(theme: Theme, systemIsDark: boolean): boolean {
  return theme === 'dark' || (theme === 'system' && systemIsDark)
}

/**
 * @param theme The theme setting.
 * @param systemIsDark Whether the system is in its dark mode (what "System" follows).
 * @returns The colour of the page's ground in that theme.
 */
export function edgeColour(theme: Theme, systemIsDark: boolean): string {
  return isPageDark(theme, systemIsDark) ? GROUND_DARK : GROUND_LIGHT
}

/**
 * Gives a window the edge colour of the theme. A failure is ignored: the edge is decoration.
 *
 * @param window The window.
 * @param theme The theme setting.
 */
export function applyWindowEdge(window: BrowserWindow, theme: Theme): void {
  if (currentPlatform() !== 'win32' || window.isDestroyed()) return
  try {
    window.setAccentColor(edgeColour(theme, nativeTheme.shouldUseDarkColors))
  } catch {
    // Older Windows, or a window that is closing: nothing to change.
  }
}

/**
 * Applies the theme's edge to every window and its ink to the main window's buttons, and again whenever the system's own light or dark mode
 * changes (for "System").
 *
 * @param getTheme Reads the stored theme setting.
 * @param mainWindow The one window whose buttons sit in the page.
 * @returns A function that re-applies both now (after the setting changes).
 */
export function keepWindowEdgesInStep(getTheme: () => Theme, mainWindow: BrowserWindow): () => void {
  const apply = (): void => {
    const theme = getTheme()
    for (const window of BrowserWindow.getAllWindows()) applyWindowEdge(window, theme)
    applyTitleBarInk(mainWindow, currentPlatform(), isPageDark(theme, nativeTheme.shouldUseDarkColors))
  }
  nativeTheme.on('updated', apply)
  return apply
}
