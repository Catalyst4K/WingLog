/** The renderer uses the same theme-specific WingLog marks as the desktop app icons. */

import lightMark from '../../../../build/icon.png'
import darkMark from '../../../../build/icon-dark.png'
import { cn } from '@/lib/utils'

/**
 * Shows the WingLog mark alongside a visible name or within the app's own header.
 *
 * @param props The mark's size and placement classes.
 * @returns The decorative mark.
 */
export function WingLogMark(props: { className?: string }): React.JSX.Element {
  return (
    <span
      data-slot="winglog-mark"
      aria-hidden="true"
      className={cn('inline-block size-6 shrink-0', props.className)}
    >
      <img src={lightMark} alt="" className="block size-full dark:hidden" />
      <img src={darkMark} alt="" className="hidden size-full dark:block" />
    </span>
  )
}
