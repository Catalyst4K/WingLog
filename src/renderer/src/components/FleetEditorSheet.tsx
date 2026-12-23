/** A right-hand editor sheet under the app's header (56 px), as wide as the page in a narrow window and below the window's buttons. */
import type { ComponentProps } from 'react'
import { DialogContent } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

/**
 * @param props Accessible dialog content and optional styles.
 * @returns The editor sheet.
 */
export function FleetEditorSheet(props: ComponentProps<typeof DialogContent>): React.JSX.Element {
  const { className, ...rest } = props
  return (
    <DialogContent
      {...rest}
      className={cn(
        'top-(--buttons-height) right-0 bottom-auto left-auto flex h-(--below-buttons) max-h-none max-w-none translate-x-0 translate-y-0 flex-col overflow-y-auto rounded-none p-5 sm:top-14 sm:h-[calc(100dvh-3.5rem)] sm:max-w-none min-[50rem]:max-w-[480px] min-[50rem]:rounded-l-lg',
        className
      )}
    />
  )
}
