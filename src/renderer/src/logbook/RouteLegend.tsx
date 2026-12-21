/** The route's legend on a Logbook flight's map, just above its sheet (board 14): what the lines mean. */

import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

/**
 * A 22 by 6 sample of a line, in the colour its class sets.
 *
 * @param props The colour class, the line's width and its dashes.
 * @returns The element.
 */
function Sample(props: { className: string; width: number; dash?: string }): React.JSX.Element {
  return (
    <svg width="22" height="6" aria-hidden="true" className={props.className}>
      <line
        x1="1"
        y1="3"
        x2="21"
        y2="3"
        stroke="currentColor"
        strokeWidth={props.width}
        strokeDasharray={props.dash}
      />
    </svg>
  )
}

/**
 * Planned, Flown, and Estimated once gaps are filled; with no flight plan, the approximate route's caption in place of Planned.
 *
 * @param props Whether the route is approximate, whether there are estimated stretches, and the classes that place it.
 * @returns The element.
 */
export function RouteLegend(props: {
  approximate: boolean
  estimated: boolean
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <p
      className={cn('glass-panel m-0 flex items-center gap-4 px-3 py-1.5 text-xs', props.className)}
      data-testid="route-legend"
    >
      {props.approximate ? (
        <span className="font-medium">{t('flightMap.approximateRoute')}</span>
      ) : (
        <span className="inline-flex items-center gap-1.5">
          <Sample className="text-plan" width={1.8} dash="5 3" />
          {t('logbookView.planned')}
        </span>
      )}
      <span className="inline-flex items-center gap-1.5">
        <Sample className="text-foreground" width={3.4} />
        {t('logbookView.flown')}
      </span>
      {props.estimated && (
        <span className="inline-flex items-center gap-1.5">
          <Sample className="text-foreground" width={2.4} dash="4 3" />
          {t('logbookView.estimated')}
        </span>
      )}
    </p>
  )
}
