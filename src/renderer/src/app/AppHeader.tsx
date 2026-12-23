/**
 * The app's header: the tab strip, the online badge and the sim connection badge. It is also the window's title bar: it moves the window, and
 * leaves room for the system's own buttons (main/window/title-bar.ts).
 */

import { WingLogMark } from '../components/WingLogMark'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { AppPage, HostLinkStatus, SimConnectionStatus } from '@shared/ipc'
import { StatusLight, type LightState } from '@/components/StatusLight'
import { useRef, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useNarrowWindow, useWindowMatches } from '../hooks/use-narrow-window'
import { useRoomBesideTabs, useTabsWrap } from '../hooks/use-tabs-wrap'
import { cn } from '@/lib/utils'
import { DevBuildBadge } from '../DevBuildBadge'
import { OnlineBadge } from '../online/OnlineBadge'
import { useCapabilities } from './capabilities-context'
import { SIM_REACH_TEXT, simReach, simReachLight } from '@/components/sim-reach'
import { useHostLinkStatus } from './use-host-link'

/**
 * The tabs, in order. GSX Remote Control and BeyondATC's own tabs are gated on their settings'
 * `enabled` flag — hidden until turned on in Settings, rather than always
 * shown regardless of configuration.
 *
 * @param t The translation function.
 * @param gsxRemoteEnabled Whether GSX Remote Control is turned on.
 * @param beyondAtcEnabled Whether BeyondATC is turned on.
 * @returns Each tab's page, label and icon.
 */
function appTabs(
  t: TFunction,
  gsxRemoteEnabled: boolean,
  beyondAtcEnabled: boolean
): { page: AppPage; label: string }[] {
  return [
    { page: 'home', label: t('app.tabs.home') },
    { page: 'fleet', label: t('app.tabs.fleet') },
    { page: 'schedule', label: t('app.tabs.schedule') },
    { page: 'dispatch', label: t('app.tabs.dispatch') },
    { page: 'track', label: t('app.tabs.track') },
    ...(gsxRemoteEnabled ? [{ page: 'gsx' as const, label: t('app.tabs.gsx') }] : []),
    ...(beyondAtcEnabled ? [{ page: 'beyondatc' as const, label: t('app.tabs.beyondAtc') }] : []),
    { page: 'logbook', label: t('app.tabs.logbook') },
    { page: 'settings', label: t('app.tabs.settings') }
  ]
}

/**
 * The tabs that stay in the bar however narrow the window is; the others go behind "More" (glass-shell.md step 3). Schedule joins these
 * when its page exists (virtual-airline.md; glass round 4, decision 1).
 */
const ALWAYS_SHOWN: AppPage[] = ['home', 'fleet', 'schedule', 'dispatch', 'track', 'logbook']

/** Below this width (Tailwind's `sm`) the tabs always have their own row, under the status lights and the window's buttons. */
const TWO_ROWS_QUERY = '(max-width: 639px)'

/**
 * Splits the tabs into those in the bar and those behind More. More only holds two or more pages: with one, it stays a tab (glass
 * round 4, decision 2).
 *
 * @param tabs Every tab, in order.
 * @param narrow Whether the window is narrow, or the tabs would need a second line.
 * @returns The tabs shown in the bar, and the folded ones (empty when there is no More).
 */
function splitTabs<T extends { page: AppPage }>(tabs: T[], narrow: boolean): { shown: T[]; folded: T[] } {
  const folded = narrow ? tabs.filter((tab) => !ALWAYS_SHOWN.includes(tab.page)) : []
  if (folded.length < 2) return { shown: tabs, folded: [] }
  return { shown: tabs.filter((tab) => ALWAYS_SHOWN.includes(tab.page)), folded }
}

/**
 * The tabs folded away in a narrow window: a "More" button that opens a short list (winglog-backend docs/plans/v2-design.md, D9). Its
 * label is the page you are on when that is one of them, underlined like a tab, so the bar still says where you are.
 *
 * @param props The folded tabs, the page open, and the handler.
 * @returns The element.
 */
function MoreTabs(props: {
  items: { page: AppPage; label: string }[]
  current: AppPage | undefined
  /** Whether the tabs have their own, lower row. */
  twoRows: boolean
  onPick: (page: AppPage) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const active = props.items.find((item) => item.page === props.current)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'relative inline-flex h-8 shrink-0 items-center gap-1 px-[9px] font-display text-[0.9375rem] font-medium tracking-[-0.01em] whitespace-nowrap outline-none',
            !props.twoRows && 'h-14',
            'after:absolute after:inset-x-0 after:bottom-[-5px] after:h-0.5 after:bg-foreground',
            !props.twoRows && 'after:bottom-0',
            active ? 'font-semibold text-foreground' : 'text-foreground/70 after:opacity-0',
            'hover:text-foreground focus-visible:text-foreground'
          )}
        >
          {active ? active.label : t('app.tabs.more')}
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-48 p-1">
        <ul className="flex flex-col">
          {props.items.map((item) => (
            <li key={item.page}>
              <button
                type="button"
                className={cn(
                  'flex w-full items-center rounded-md px-3 py-2 text-left text-sm hover:bg-muted',
                  item.page === props.current && 'font-medium'
                )}
                onClick={() => {
                  setOpen(false)
                  props.onPick(item.page)
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

function connectionStatusLabel(status: SimConnectionStatus, t: TFunction): string {
  switch (status.state) {
    case 'connected':
      return t('app.connection.connected')
    case 'connecting':
      return t('app.connection.connecting')
    case 'disconnected':
      return t('app.connection.disconnected')
  }
}

function connectionStateLabel(status: SimConnectionStatus, t: TFunction): string {
  return t(`app.connection.states.${status.state}`)
}

/**
 * The sim connection as a light: green connected, amber connecting, red lost.
 *
 * @param status The sim connection status.
 * @returns The light's state.
 */
function connectionLight(status: SimConnectionStatus): LightState {
  switch (status.state) {
    case 'connected':
      return 'green'
    case 'connecting':
      return 'amber'
    case 'disconnected':
      return 'red'
  }
}

/**
 * What the header shows of the connection on a client: the word "Sim PC" and the lights. Off when no sim PC is paired, red when it is not
 * connected, amber when it is but its sim is not, green when both are.
 *
 * @param props The link (null before it has been read); its `hostSim` is the sim PC's own sim state.
 * @returns The element.
 */
function SimPcLight(props: { link: HostLinkStatus | null }): React.JSX.Element {
  const { t } = useTranslation()
  const state = props.link?.state ?? 'unpaired'
  // The sim PC's sim state comes with the link's own status, which forgets it when the sim PC is forgotten.
  const simState = props.link?.hostSim ?? undefined
  const reach = simReach(state, simState)
  const stateText = t(`app.connection.simPcStates.${state}`)
  // Red keeps the link's own reason (not reachable, certificate changed, ...); the other three say it in one sentence.
  const sentence =
    reach === 'no-pc' ? t('app.connection.simPcBadge', { state: stateText }) : t(SIM_REACH_TEXT[reach])
  return (
    <span title={sentence} className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
      <span aria-hidden="true">{t('app.connection.simPcLabel')}</span>
      <StatusLight state={simReachLight(state, simState)} count={3} />
      <span className="sr-only">{sentence}</span>
    </span>
  )
}

/**
 * Which tabs are folded behind More, and whether the tabs need their own row. Folding comes first: the second row is for when the tabs still
 * wrap with the less-used ones folded, or when there are none to fold.
 *
 * @param tabs Every tab, in order.
 * @param narrow Whether the window is narrow.
 * @returns The refs of the tab list and of the badges beside it, the tabs shown, the folded ones, and whether the header has two rows.
 */
function useTabLayout<T extends { page: AppPage; label: string }>(
  tabs: T[],
  narrow: boolean
): {
  listRef: React.RefObject<HTMLDivElement | null>
  badgesRef: React.RefObject<HTMLDivElement | null>
  shown: T[]
  folded: T[]
  twoRows: boolean
} {
  const listRef = useRef<HTMLDivElement>(null)
  const badgesRef = useRef<HTMLDivElement>(null)
  const room = useRoomBesideTabs(badgesRef)
  const contents = [...tabs.map((tab) => tab.label), room].join('|')
  const wraps = useTabsWrap(listRef, contents)
  const { shown, folded } = splitTabs(tabs, narrow || wraps)
  const hasNoneToFold = splitTabs(tabs, true).folded.length === 0
  const stillWraps = useTabsWrap(listRef, contents, folded.length > 0 || hasNoneToFold)
  const isSmall = useWindowMatches(TWO_ROWS_QUERY)
  return { listRef, badgesRef, shown, folded, twoRows: isSmall || stillWraps }
}

/**
 * The app's logo at the header's left end, at every width: the window has no title bar to show it in. It keeps a gap from macOS's buttons.
 *
 * @param props The space after it.
 * @returns The logo.
 */
function HeaderMark(props: { className?: string }): React.JSX.Element {
  return <WingLogMark className={cn('ml-[min(env(titlebar-area-x,0px),0.5rem)]', props.className)} />
}

/**
 * The header: one tab per enabled page, then the dev-build and online badges and the sim connection light.
 *
 * @param props Which optional tabs exist, the tab-click handler, and the sim connection status.
 * @returns The element.
 */
export function AppHeader(props: {
  gsxRemoteEnabled: boolean
  beyondAtcEnabled: boolean
  onTabClick: (page: AppPage) => void
  /** The page open, so the "More" button can say when it is one of the folded ones. */
  current?: AppPage
  simStatus: SimConnectionStatus
}): React.JSX.Element {
  const { t } = useTranslation()
  const { simStatus } = props
  const isClient = useCapabilities().runMode === 'client'
  const hostLink = useHostLinkStatus(isClient)
  const narrow = useNarrowWindow()
  const tabs = appTabs(t, props.gsxRemoteEnabled, props.beyondAtcEnabled)
  const { listRef, badgesRef, shown, folded, twoRows } = useTabLayout(tabs, narrow)
  return (
    // A glass bar over the sky, 56 px from sm up (glass-shell.md step 3, board 01). Text-only tabs (v2). In a narrow window the
    // less-used ones fold behind a "More" menu (D9), and tabs that still don't fit get a row of their own under the status lights.
    <header
      data-rows={twoRows ? 2 : 1}
      className={cn(
        'glass-bar title-bar relative z-10 flex items-center justify-between [--bar-pad:0.5rem] min-[1024px]:[--bar-pad:1rem]',
        twoRows ? 'flex-col-reverse pb-1' : 'min-h-14 gap-3'
      )}
    >
      <div className={cn('flex min-w-0 items-center', twoRows ? 'w-full px-2' : 'clear-of-buttons-left')}>
        {!twoRows && <HeaderMark className="mr-1 min-[1024px]:mr-2" />}
        <TabsList
          ref={listRef}
          variant="line"
          className={cn(
            'min-w-0 flex-wrap gap-0 p-0 group-data-horizontal/tabs:h-auto max-[480px]:grid max-[480px]:grid-cols-2 min-[1024px]:gap-0.5',
            twoRows ? 'w-full justify-between' : 'justify-start'
          )}
        >
          {shown.map(({ page: tabPage, label }) => (
            <TabsTrigger
              key={tabPage}
              value={tabPage}
              className={cn(
                'rounded-none text-[0.9375rem] data-active:font-semibold',
                twoRows
                  ? 'h-8 px-1'
                  : 'h-14 px-[9px] group-data-horizontal/tabs:after:bottom-0 min-[1024px]:px-3'
              )}
              onClick={() => props.onTabClick(tabPage)}
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {folded.length > 0 && (
          <MoreTabs items={folded} current={props.current} twoRows={twoRows} onPick={props.onTabClick} />
        )}
      </div>
      <div
        className={cn(
          'clear-of-buttons-right flex shrink-0 items-center',
          twoRows && 'clear-of-buttons-left h-14 w-full justify-between'
        )}
      >
        {/* On the upper row, where there is room to spare, so that it costs the tabs none. */}
        {twoRows && <HeaderMark />}
        <div ref={badgesRef} className="flex shrink-0 items-center gap-2">
          <DevBuildBadge />
          {/* Not below sm: the tabs and the sim light only just fit at 360 px. Narrow, the network alone (the callsign on hover). */}
          <OnlineBadge compact={narrow} className="hidden sm:inline-flex" />
          {isClient ? (
            <SimPcLight link={hostLink} />
          ) : (
            <span
              title={connectionStatusLabel(simStatus, t)}
              className={cn(
                'flex shrink-0 items-center gap-2 text-sm',
                simStatus.state === 'disconnected' ? 'text-destructive' : 'text-muted-foreground'
              )}
            >
              {/* The word and the lights only; the state is in the lights' colour, the tooltip and, for a screen reader, here. */}
              <span aria-hidden="true">{t('app.connection.label')}</span>
              <StatusLight state={connectionLight(simStatus)} count={3} />
              <span className="sr-only">
                {t('app.connection.badge', { state: connectionStateLabel(simStatus, t) })}
              </span>
            </span>
          )}
        </div>
      </div>
    </header>
  )
}
