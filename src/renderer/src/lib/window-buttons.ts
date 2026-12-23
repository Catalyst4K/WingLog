/** The window's own buttons, which the system draws over the page (main/window/title-bar.ts), for code that can't use the CSS values. */

/** The part of the browser's Window Controls Overlay used here; TypeScript's DOM types don't have it. */
interface WindowControlsOverlay extends EventTarget {
  visible: boolean
  getTitlebarAreaRect: () => DOMRect
}

/**
 * @returns The overlay, or undefined where the browser has none.
 */
export function windowControlsOverlay(): WindowControlsOverlay | undefined {
  return (navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlay }).windowControlsOverlay
}

/** How far a menu keeps from the window's edges, in CSS pixels. */
const EDGE_GAP_PX = 10

/** How far a menu keeps from the window's buttons: one that opens upwards is drawn 4 px higher than it is placed (select.tsx). */
const BUTTONS_GAP_PX = 4

/**
 * Where a menu or a pop-up may open: not under the window's buttons, which are drawn over it and would take its clicks.
 *
 * @returns The room to keep free at each edge of the window.
 */
export function menuCollisionPadding(): { top: number; right: number; bottom: number; left: number } {
  const overlay = windowControlsOverlay()
  const buttons = overlay?.visible ? overlay.getTitlebarAreaRect().bottom + BUTTONS_GAP_PX : 0
  return { top: Math.max(EDGE_GAP_PX, buttons), right: EDGE_GAP_PX, bottom: EDGE_GAP_PX, left: EDGE_GAP_PX }
}
