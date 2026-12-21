/** A named, controlled switch for an independent on/off setting. */

import { cn } from '@/lib/utils'

/**
 * @param props The stable accessible name, current state, and toggle handler.
 * @returns A keyboard-operable switch with a moving thumb.
 */
export function FeatureSwitch(props: {
  label: string
  enabled: boolean
  disabled?: boolean
  compact?: boolean
  onChange: (enabled: boolean) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-label={props.label}
      aria-checked={props.enabled}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.enabled)}
      className={cn(
        'group/switch inline-flex w-11 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-default disabled:opacity-50 any-pointer-coarse:min-h-11',
        props.compact ? 'h-8' : 'h-9'
      )}
    >
      <span
        aria-hidden="true"
        className="flex h-5 w-9 items-center rounded-full border border-muted-foreground bg-muted px-0.5 group-aria-checked/switch:border-primary group-aria-checked/switch:bg-primary"
      >
        <span className="size-3.5 rounded-full bg-foreground transition-transform group-aria-checked/switch:translate-x-4 group-aria-checked/switch:bg-primary-foreground motion-reduce:transition-none" />
      </span>
    </button>
  )
}
