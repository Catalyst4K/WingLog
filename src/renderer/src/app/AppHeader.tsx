/** The app's header: the tab strip, the online badge and the sim connection badge. */

import { WingLogMark } from '../components/WingLogMark'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { AppPage, HostLinkStatus, SimConnectionStatus } from '@shared/ipc'
import { StatusLight, type LightState } from '@/components/StatusLight'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useNarrowWindow } from '../hooks/use-narrow-window'
import { useTabsWrap } from '../hooks/use-tabs-wrap'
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
            'relative inline-flex h-8 shrink-0 items-center gap-1 px-[9px] font-display text-[0.9375rem] font-medium tracking-[-0.01em] whitespace-nowrap outline-none sm:h-14',
            'after:absolute after:inset-x-0 after:bottom-[-5px] after:h-0.5 after:bg-foreground sm:after:bottom-0',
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
  const { listRef, wraps } = useTabsWrap(tabs.map((tab) => tab.label).join('|'))
  const { shown, folded } = splitTabs(tabs, narrow || wraps)
  return (
    // A glass bar over the sky, 56 px from sm up (glass-shell.md step 3, board 01). Text-only tabs (v2). In a narrow window the
    // less-used ones fold behind a "More" menu (D9), and anything still too wide wraps.
    <header className="glass-bar relative z-10 flex flex-wrap items-center justify-between gap-2 px-2 py-1 sm:min-h-14 sm:flex-nowrap sm:gap-3 sm:py-0 min-[1024px]:px-4">
      <div className="flex min-w-0 items-center max-sm:w-full">
        <WingLogMark className="mr-2 hidden min-[1280px]:inline-block" />
        <TabsList
          ref={listRef}
          variant="line"
          className="min-w-0 flex-wrap justify-start gap-0 p-0 group-data-horizontal/tabs:h-auto max-sm:w-full max-sm:justify-between max-[480px]:grid max-[480px]:grid-cols-2 min-[1024px]:gap-0.5"
        >
          {shown.map(({ page: tabPage, label }) => (
            <TabsTrigger
              key={tabPage}
              value={tabPage}
              className="h-8 rounded-none px-[9px] text-[0.9375rem] data-active:font-semibold max-sm:px-1 sm:h-14 sm:group-data-horizontal/tabs:after:bottom-0 min-[1024px]:px-3"
              onClick={() => props.onTabClick(tabPage)}
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {folded.length > 0 && <MoreTabs items={folded} current={props.current} onPick={props.onTabClick} />}
      </div>
      <div className="flex shrink-0 items-center gap-2">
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
    </header>
  )
}
