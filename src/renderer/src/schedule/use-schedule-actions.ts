/** Fly now and Delete, each asking first when it would lose something (board 07's dialogs). */
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Airline, Aircraft, DispatchOfp, ScheduledFlight, ScheduleDispatch } from '@shared/ipc'
import { flightLabel } from '../flight-label'
import type { useConfirm } from '../hooks/use-confirm'
import { winglogApi } from '../data/winglog-api'
import { flightCode } from './schedule-format'

/**
 * @param options What Dispatch holds, the airlines, how to ask, and what to do after.
 * @param options.hasPlan True while Dispatch holds something Fly now would replace.
 * @param options.plan The SimBrief plan it holds, when it is one.
 * @param options.airlines The airlines, for a flight's name.
 * @param options.confirm The page's confirmation dialog.
 * @param options.onFly Fills Dispatch and opens it.
 * @param options.reload Reads the schedule again.
 * @returns The two handlers for a row.
 */
export function useScheduleActions(options: {
  hasPlan: boolean
  plan: DispatchOfp | null
  airlines: Airline[]
  confirm: ReturnType<typeof useConfirm>[0]
  onFly: (fill: ScheduleDispatch) => void
  reload: () => Promise<void>
}): Record<'fly' | 'remove', (row: ScheduledFlight, plane: Aircraft) => Promise<void>> {
  const { t } = useTranslation()

  function nameOf(row: ScheduledFlight, plane: Aircraft): string {
    const airline = options.airlines.find((a) => a.id === plane.airlineId)
    return flightLabel({
      ...row,
      flightNumber: flightCode(airline?.icao ?? plane.operatorIcao, row.flightNumber)
    })
  }

  function replaceHint(flight: string): string {
    const { plan } = options
    if (!plan) return t('schedule.replaceFilledHint', { flight })
    return t('schedule.replaceHint', {
      flight,
      plan: flightLabel(plan),
      planAndRoute: [plan.flightNumber, `${plan.depIcao} → ${plan.arrIcao}`].filter(Boolean).join(' ')
    })
  }

  async function fly(row: ScheduledFlight, plane: Aircraft): Promise<void> {
    if (
      options.hasPlan &&
      !(await options.confirm({
        title: t('schedule.replace'),
        description: replaceHint(nameOf(row, plane)),
        confirmLabel: t('home.fromHere.replace')
      }))
    )
      return
    options.onFly({ flight: row, operatorIcao: plane.operatorIcao ?? '' })
  }

  async function remove(row: ScheduledFlight, plane: Aircraft): Promise<void> {
    if (
      !(await options.confirm({
        title: t('schedule.deleteTitle', { flight: nameOf(row, plane) }),
        description: t('schedule.deleteHint'),
        confirmLabel: t('fleetView.detail.delete'),
        destructive: true
      }))
    )
      return
    try {
      await winglogApi().scheduleDelete(row.id)
      await options.reload()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }
  return { fly, remove }
}
