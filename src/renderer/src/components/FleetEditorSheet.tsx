/** A right-hand editor sheet that fills a narrow window. */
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
        'inset-y-0 right-0 left-auto flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col overflow-y-auto rounded-none p-5 sm:max-w-none min-[50rem]:max-w-md',
        className
      )}
    />
  )
}
