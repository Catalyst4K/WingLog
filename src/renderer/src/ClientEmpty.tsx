/**
 * What Fleet and Logbook say on a client when there is nothing to list (winglog-backend's docs/plans/multi-device.md, step 2 follow-up).
 * A client's fleet and logbook arrive from the sim PC, so it is never told to add or import them: two computers that each make the same
 * aircraft give it two ids, which sync then has to merge.
 */

import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { ClientPairing } from './app/use-host-link'

/**
 * @param props How far the client is paired, what to say once it is, and what opens Connect to a sim PC.
 * @returns The empty state: nothing until the link has been read, then either the way to pair or the words for a paired client.
 */
export function ClientEmpty(props: {
  pairing: Exclude<ClientPairing, 'host'>
  pairedMessage: string
  onConnect?: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (props.pairing === 'unknown') return null
  if (props.pairing === 'paired')
    return <p className="text-sm text-muted-foreground">{props.pairedMessage}</p>
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">{t('clientEmpty.unpaired')}</p>
      <Button type="button" onClick={() => props.onConnect?.()}>
        {t('settingsView.addDevice.connectTitle')}
      </Button>
    </div>
  )
}
