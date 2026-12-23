/**
 * The main window's title bar: hidden on Windows and macOS, with the system's own minimise, maximise and close buttons laid over the page's
 * header (plans/window-buttons.md). The page reads the room they leave from the CSS `titlebar-area-*` values (index.css). SimBrief's windows
 * keep the standard frame, and so does Linux, where only CI runs WingLog.
 */

import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron'
import log from 'electron-log/main'
import type { Platform } from '../platform/platform'

/** The header's height in CSS pixels (AppHeader's 56 px): the system centres its buttons in it. */
export const TITLE_BAR_HEIGHT_PX = 56

/** The page's ink in each theme (the renderer's `--foreground`). */
const INK_LIGHT = '#161512'
const INK_DARK = '#f1eee6'

/** Lets the header's glass show behind Windows' buttons. */
const SEE_THROUGH = 'rgba(0, 0, 0, 0)'

/**
 * No `trafficLightPosition` for macOS: the height already centres the buttons, and moving them makes the page's left inset jump while the
 * window is resized (electron/electron#56240).
 *
 * @param platform The operating system.
 * @param isDark Whether the page is in its dark theme.
 * @returns The window options that put the buttons in the header; none where the frame is kept.
 */
export function titleBarOptions(platform: Platform, isDark: boolean): BrowserWindowConstructorOptions {
  if (platform === 'darwin') {
    return { titleBarStyle: 'hidden', titleBarOverlay: { height: TITLE_BAR_HEIGHT_PX } }
  }
  if (platform === 'win32') {
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        height: TITLE_BAR_HEIGHT_PX,
        color: SEE_THROUGH,
        symbolColor: isDark ? INK_DARK : INK_LIGHT
      }
    }
  }
  return {}
}

/**
 * Draws Windows' buttons in the theme's ink. Only for the main window: Electron throws for one without an overlay. A failure is only logged:
 * the colour is decoration, and this runs while the app starts.
 *
 * @param window The main window.
 * @param platform The operating system. macOS colours its own buttons.
 * @param isDark Whether the page is in its dark theme.
 */
export function applyTitleBarInk(window: BrowserWindow, platform: Platform, isDark: boolean): void {
  if (platform !== 'win32' || window.isDestroyed()) return
  try {
    window.setTitleBarOverlay({ color: SEE_THROUGH, symbolColor: isDark ? INK_DARK : INK_LIGHT })
  } catch (error) {
    log.warn('[window] could not colour the window buttons:', error)
  }
}
