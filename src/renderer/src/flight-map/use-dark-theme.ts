/** The theme as it changes, for what can't restyle itself by CSS: a map draws its colours when it is made. */

import { useSyncExternalStore } from 'react'
import { isDarkTheme } from './map-layers'

/**
 * @param onChange Called when the document's classes change.
 * @returns Stops watching.
 */
function watchTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

/**
 * Whether the app is dark, kept current: the `dark` class is switched by use-display-settings.ts, on its own when the theme follows the
 * system.
 *
 * @returns True while the document carries the `dark` class.
 */
export function useDarkTheme(): boolean {
  return useSyncExternalStore(watchTheme, isDarkTheme)
}
