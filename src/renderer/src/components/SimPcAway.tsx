/** What a page that lives on the sim PC says and shows while a client can't reach it (GSX's Ground services, BeyondATC). */

import { useTranslation } from 'react-i18next'
import type { SimPcAway } from '../app/use-host-link'

/**
 * The one line such a page has to say: why the sim PC is away, when it is, else what the page would have said.
 *
 * @param props Why the sim PC is away, or null; what to say when it isn't; and the line's padding.
 * @returns The line.
 */
export function SimPcNotice(props: {
  away: SimPcAway
  otherwise?: string
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <p className={`text-xs text-muted-foreground ${props.className ?? ''}`}>
      {props.away ? t(`simPcAway.${props.away}`) : props.otherwise}
    </p>
  )
}

/**
 * Hides a page's live content while the sim PC can't be reached, so nothing old reads as happening now. It stays mounted, so
 * anything half typed is there when the connection returns.
 *
 * @param props Why the sim PC is away, or null; the notice's padding; and the page.
 * @returns The notice when away, and the page.
 */
export function WhileSimPcReachable(props: {
  away: SimPcAway
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <>
      {props.away && <SimPcNotice away={props.away} className={props.className} />}
      <div className="contents" hidden={props.away !== null}>
        {props.children}
      </div>
    </>
  )
}
