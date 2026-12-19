/** A shared, awaitable confirmation dialog. */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'

interface ConfirmOptions {
  title: string
  description: React.ReactNode
  /** Never a bare "Yes" — says what the button does, e.g. "Delete flight" (docs/plans/
   *  destructive-action-confirmations.md, decision 3). */
  confirmLabel: string
  cancelLabel?: string
  /** Styles the confirm button destructive-red and sets it apart, at the left of the buttons. Only for what can't be undone
   *  (v2-design.md, "The design rules"): leave unset for anything else, e.g. "Fly this plan instead?" or discarding a plan. */
  destructive?: boolean
}

/**
 * One shared confirmation dialog per component tree, replacing the eight-line
 * AlertDialog-plus-useState scaffolding a call site would otherwise repeat (docs/plans/
 * destructive-action-confirmations.md, step 2). `confirm(...)` resolves `true`/`false`
 * once the user picks an option — await it inline rather than juggling open state by hand.
 *
 * @returns The confirm function, and the dialog element to render.
 */
export function useConfirm(): [(options: ConfirmOptions) => Promise<boolean>, React.JSX.Element] {
  const { t } = useTranslation()
  const [pending, setPending] = useState<{
    options: ConfirmOptions
    resolve: (value: boolean) => void
  } | null>(null)

  function confirm(options: ConfirmOptions): Promise<boolean> {
    return new Promise((resolve) => setPending({ options, resolve }))
  }

  function settle(value: boolean): void {
    pending?.resolve(value)
    setPending(null)
  }

  const dialog = (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && settle(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{pending?.options.title}</AlertDialogTitle>
          <AlertDialogDescription>{pending?.options.description}</AlertDialogDescription>
        </AlertDialogHeader>
        {pending?.options.destructive ? (
          // Set apart: the action that can't be undone on the left, Back on the right (glass-shell.md step 4).
          <AlertDialogFooter className="sm:justify-between">
            <AlertDialogAction variant="destructive" onClick={() => settle(true)}>
              {pending.options.confirmLabel}
            </AlertDialogAction>
            <AlertDialogCancel onClick={() => settle(false)}>
              {pending.options.cancelLabel ?? t('useConfirm.back')}
            </AlertDialogCancel>
          </AlertDialogFooter>
        ) : (
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => settle(false)}>
              {pending?.options.cancelLabel ?? t('useConfirm.back')}
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => settle(true)}>
              {pending?.options.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )

  return [confirm, dialog]
}
