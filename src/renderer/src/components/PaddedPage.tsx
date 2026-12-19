/**
 * The padded, scrolling frame a page sits in. App gives it to every page but the ones whose globe fills the page to its edges (Home,
 * Fleet, the Logbook, docs glass-lists.md); those use it themselves for their views without a globe (an aircraft, the form, a flight).
 */

/** The frame's classes, shared with App so the two can't drift. */
export const PADDED_PAGE_CLASS = 'min-h-0 overflow-auto p-4 sm:p-8'

/**
 * @param props What the frame holds.
 * @returns The element: the frame, filling its parent's height.
 */
export function PaddedPage(props: { children: React.ReactNode }): React.JSX.Element {
  return <div className={`h-full ${PADDED_PAGE_CLASS}`}>{props.children}</div>
}
