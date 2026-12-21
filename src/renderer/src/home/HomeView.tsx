/**
 * The Home tab (docs home-page.md, step 2; glass round 4, board 02): the route globe on the time-of-day sky, the totals in glass over its
 * top left, and the pane in glass over its right-hand rim (in a narrow window, a sheet under the globe). Dragging the globe fades the
 * glass. An empty logbook is the same page at zero; a client not paired yet sees one card, the way to pair.
 */

import { useNextScheduledFlight } from '../schedule/use-next-scheduled-flight'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { useClientPairing } from '../app/use-host-link'
import { useNarrowWindow } from '../hooks/use-narrow-window'
import { RouteGlobe } from '../globe/RouteGlobe'
import { pickFact } from './home-facts'
import {
  homeGlobeInputs,
  narrowLayout,
  wideLayout,
  NARROW_MAX_RADIUS_PX,
  PANE_INSET_PX,
  PANE_WIDTH_PX
} from './home-globe'
import { HomePane, LoadFailedCard, PairCard, type PaneActions } from './HomePane'
import { HomeTotals } from './HomeTotals'
import { asyncHandler } from '../report-error'
import { useConfirm } from '../hooks/use-confirm'
import type { DraftRoute } from '../app/use-app-state'
import { useGlassFade } from './use-glass-fade'
import { useHomeData } from './use-home-data'

/** The narrow window's globe box: the globe's full height and the gap above it, in CSS pixels; the sheet overlaps its lower rim. */
const NARROW_GLOBE_BOX = `min(${NARROW_MAX_RADIUS_PX * 2 + 24}px, calc(100vw - 16px))`

/**
 * The Home tab.
 *
 * @param props Where Home's links lead: Track, Dispatch, a flight in the Logbook, the Logbook's Stats tab, and Connect to a sim PC; and
 *   whether Dispatch holds a draft, which a suggestion replaces only once the pilot says so.
 * @returns The element.
 */
export function HomeView(
  props: PaneActions & { onOpenStats: () => void; onConnect: () => void; hasDraft?: boolean }
): React.JSX.Element {
  const { t } = useTranslation()
  const { data, failed, reload } = useHomeData()
  const [confirm, confirmDialog] = useConfirm()
  const pairing = useClientPairing()
  const narrow = useNarrowWindow()
  const fade = useGlassFade()
  // One fact per visit: picked once, when Home opens.
  const [random] = useState(() => Math.random())
  const unpaired = pairing === 'unpaired'
  const next = useNextScheduledFlight(!unpaired)

  const globe = useMemo(() => {
    if (!data || unpaired) return homeGlobeInputs({ routes: [], skippedRoutes: 0 }, null)
    const { from, fromPosition } = data.suggestions
    return homeGlobeInputs(data.routeMap, from ? { icao: from, position: fromPosition } : null)
  }, [data, unpaired])
  const planned = data && !unpaired ? (data.flightNow?.ends ?? null) : null

  const globeElement = (
    <RouteGlobe
      routes={globe.routes}
      planned={planned}
      airports={globe.airports}
      openingCentre={globe.openingCentre}
      layout={narrow ? narrowLayout : wideLayout}
      // Narrow, the page scrolls to the sheet under the globe: a plain wheel scrolls it, and Ctrl with the wheel (a pinch on a trackpad) zooms.
      zoomNeedsCtrl={narrow}
      label={t('home.globeLabel', { count: globe.routes.length })}
      onDragStart={fade.onDragStart}
      onDragEnd={fade.onDragEnd}
    />
  )
  const totals = data && !unpaired && (
    <HomeTotals
      stats={data.stats}
      fact={pickFact(data.stats.records, random)}
      onOpenStats={props.onOpenStats}
      className={fade.glassClassName}
    />
  )
  async function planRoute(route: DraftRoute): Promise<void> {
    if (
      props.hasDraft &&
      !(await confirm({
        title: t('schedule.replace'),
        description: t('home.fromHere.replaceHint', { icao: route.arrIcao }),
        confirmLabel: t('home.fromHere.replace')
      }))
    )
      return
    props.onPlanRoute(route)
  }
  let pane: React.ReactNode = null
  if (unpaired) pane = <PairCard onConnect={props.onConnect} />
  else if (data)
    pane = (
      <HomePane
        {...props}
        nextScheduled={next}
        data={data}
        layout={narrow ? 'sheet' : 'column'}
        onPlanRoute={asyncHandler('Plan a suggested route', planRoute)}
      />
    )
  else if (failed) pane = <LoadFailedCard onRetry={reload} />

  if (narrow) {
    return (
      <div className="h-full overflow-y-auto" data-home-globe-page>
        <h1 className="sr-only">{t('app.tabs.home')}</h1>
        <div className="relative" style={{ height: NARROW_GLOBE_BOX }}>
          {globeElement}
          <div data-home-globe-panel className="absolute top-3.5 left-3.5 z-10 max-w-[calc(100%-1.75rem)]">
            {totals}
          </div>
        </div>
        {pane && <Sheet className={fade.glassClassName}>{pane}</Sheet>}
        {confirmDialog}
      </div>
    )
  }
  return (
    <div className="relative h-full overflow-hidden" data-home-globe-page>
      <h1 className="sr-only">{t('app.tabs.home')}</h1>
      {globeElement}
      <div
        className="absolute top-4 left-4 z-10"
        data-home-globe-panel
        style={{ maxWidth: `min(440px, calc(100% - ${PANE_WIDTH_PX + 3 * PANE_INSET_PX}px))` }}
      >
        {totals}
      </div>
      {pane && (
        <div
          className={cn(
            'glass-panel absolute top-4 right-4 z-10 max-h-[calc(100%-2rem)] overflow-y-auto px-[18px] pt-1.5 pb-3.5',
            fade.glassClassName
          )}
          data-testid="home-flight-pane"
          data-home-globe-panel
          style={{ width: PANE_WIDTH_PX }}
        >
          {pane}
        </div>
      )}
      <span className="glass-panel absolute bottom-3 left-4 z-10 rounded px-2 py-0.5 text-xs text-muted-foreground">
        Natural Earth
      </span>
      {confirmDialog}
    </div>
  )
}

/**
 * The narrow window's sheet: one glass panel under the globe, over its lower rim.
 *
 * @param props The sheet's contents and the glass's classes.
 * @returns The element.
 */
function Sheet(props: { children: React.ReactNode; className: string }): React.JSX.Element {
  return (
    <div
      data-testid="home-flight-pane"
      data-home-globe-panel
      className={cn(
        'glass-panel relative z-10 mx-3.5 -mt-[60px] mb-4 px-[18px] pt-1.5 pb-3.5',
        props.className
      )}
    >
      {props.children}
    </div>
  )
}
