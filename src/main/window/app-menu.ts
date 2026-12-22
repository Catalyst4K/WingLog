/**
 * The native menu. Windows has none: navigation is the window's own, and a bare File/Edit bar above it was clutter. macOS needs one, since
 * copy, paste, select all, undo, hide, minimise and close are delivered through it: only the system's own items, and no View menu, which
 * would bring Reload and the developer tools.
 */
import type { MenuItemConstructorOptions } from 'electron'
import type { Platform } from '../platform/platform'

/**
 * @param platform The operating system.
 * @returns The menu's template, or null for no menu.
 */
export function applicationMenuTemplate(platform: Platform): MenuItemConstructorOptions[] | null {
  return platform === 'darwin' ? [{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }] : null
}
