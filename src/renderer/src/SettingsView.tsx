/**
 * The Settings tab: a list of pages down the side in three groups (winglog-backend's docs/plans/v2-design.md, Part 5), one page open at
 * a time. Each card's state is a hook in settings/use-settings-state.ts; the cards are in settings/.
 */

import { winglogApi } from './data/winglog-api'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import type {
  AltitudeUnit,
  AppLanguage,
  AppVersion,
  LandingDistanceUnit,
  FlightTimes,
  MapLanguage,
  Theme,
  Background,
  WeightUnit,
  WindSpeedUnit
} from '@shared/ipc'
import { LanguageRows, SegmentedRow, TrackingFields, UnitRows } from './SettingsFields'
import { trackingLabels } from './tracking-labels'
import { UpdatesCard } from './UpdatesCard'
import { WindowCard } from './settings/WindowCard'
import { SettingsCard, SettingsPageHeader } from './settings/ui/SettingsCard'
import type { LightState } from '@/components/StatusLight'
import { Button } from '@/components/ui/button'
import { PADDED_PAGE_CLASS } from './components/PaddedPage'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { SettingsNav, type SettingsCategory } from './settings/SettingsNav'
import { DevicesPage } from './settings/DevicesPage'
import { useCapabilities } from './app/capabilities-context'
import { simReachLight } from '@/components/sim-reach'
import { useHostLinkStatus } from './app/use-host-link'
import { useSettingsNavStatus } from './settings/use-settings-nav-status'
import { useResetSignal } from './hooks/use-reset-signal'
import { asyncHandler, runAsync } from './report-error'
import { BeyondAtcCard, CredentialsCard, GsxCard, GsxRemoteCard } from './settings/AddonCards'
import { NavdataCard } from './navdata/NavdataCycle'
import { OnlineNetworkCard } from './settings/OnlineNetworkCard'
import { CloudSyncCard, DataCard } from './settings/DataCards'
import {
  useBeyondAtcSettings,
  useCloudSync,
  useDataTransfer,
  useGsxRemoteSettings,
  useGsxSettings,
  useSimbriefCredentials
} from './settings/use-settings-state'

const DEFAULT_SETTINGS_CATEGORY: SettingsCategory = 'general'
/** Every page is one column of sections (the width is SettingsCard's); the sections space themselves. */
const PANEL = 'flex min-w-0 flex-col'
/**
 * A page's own glass panel beside the list (board 15): the sky round it, the page's sections inside, each opened by its ink rule.
 * As wide as a section (SettingsCard's 760 px) plus the panel's padding.
 */
const PAGE = 'glass-panel min-w-0 w-full max-w-[808px] flex-1 p-4 sm:p-6 @3xl:ml-5'

/**
 * The light on an add-on's page: what the connection is doing, not only whether the add-on is switched on.
 *
 * @param enabled Whether the add-on is turned on.
 * @param state The add-on's connection.
 * @returns Off when turned off; green when connected; amber while it is turned on but not connected (connecting, or its program is not running).
 */
function addonLight(enabled: boolean, state: 'connected' | 'connecting' | 'disconnected'): LightState {
  if (!enabled) return 'off'
  return state === 'connected' ? 'green' : 'amber'
}

/** The unit, language and theme settings App owns, with their change handlers. */
interface AppWideSettings {
  weightUnit: WeightUnit
  onWeightUnitChange: (unit: WeightUnit) => void
  altitudeUnit: AltitudeUnit
  onAltitudeUnitChange: (unit: AltitudeUnit) => void
  windSpeedUnit: WindSpeedUnit
  onWindSpeedUnitChange: (unit: WindSpeedUnit) => void
  landingDistanceUnit: LandingDistanceUnit
  onLandingDistanceUnitChange: (unit: LandingDistanceUnit) => void
  flightTimes: FlightTimes
  onFlightTimesChange: (times: FlightTimes) => void
  mapLanguage: MapLanguage
  onMapLanguageChange: (language: MapLanguage) => void
  appLanguage: AppLanguage
  onAppLanguageChange: (language: AppLanguage) => void
  theme: Theme
  onThemeChange: (theme: Theme) => void
  background: Background
  onBackgroundChange: (background: Background) => void
}

/**
 * Settings → General: units and languages, appearance (theme and background), the window, and automatic tracking.
 *
 * @param props The app-wide settings and their change handlers.
 * @returns The element.
 */
function InterfacePanel(props: AppWideSettings): React.JSX.Element {
  const { t } = useTranslation()
  const isClient = useCapabilities().runMode === 'client'
  return (
    <>
      <SettingsCard title={t('settingsView.units.cardTitle')}>
        <UnitRows
          weightUnit={props.weightUnit}
          onWeightUnitChange={props.onWeightUnitChange}
          altitudeUnit={props.altitudeUnit}
          onAltitudeUnitChange={props.onAltitudeUnitChange}
          windSpeedUnit={props.windSpeedUnit}
          onWindSpeedUnitChange={props.onWindSpeedUnitChange}
          landingDistanceUnit={props.landingDistanceUnit}
          onLandingDistanceUnitChange={props.onLandingDistanceUnitChange}
          flightTimes={props.flightTimes}
          onFlightTimesChange={props.onFlightTimesChange}
        />
      </SettingsCard>

      <SettingsCard title={t('settingsView.language.cardTitle')}>
        <LanguageRows
          mapLanguage={props.mapLanguage}
          onMapLanguageChange={props.onMapLanguageChange}
          appLanguage={props.appLanguage}
          onAppLanguageChange={props.onAppLanguageChange}
        />
      </SettingsCard>

      <SettingsCard title={t('settingsView.appearance.cardTitle')}>
        <SegmentedRow
          label={t('settingsView.theme.cardTitle')}
          value={props.theme}
          options={[
            { value: 'light', label: t('settingsView.theme.light') },
            { value: 'dark', label: t('settingsView.theme.dark') },
            { value: 'system', label: t('settingsView.theme.system') }
          ]}
          onChange={props.onThemeChange}
        />
        <SegmentedRow
          label={t('settingsView.background.label')}
          note={t('settingsView.background.note')}
          value={props.background}
          options={[
            { value: 'timeOfDay', label: t('settingsView.background.timeOfDay') },
            { value: 'plain', label: t('settingsView.background.plain') }
          ]}
          onChange={props.onBackgroundChange}
        />
      </SettingsCard>

      <WindowCard />

      <SettingsCard
        title={t('settingsView.tracking.cardTitle')}
        description={
          isClient
            ? t('settingsView.tracking.clientDescription')
            : t('settingsView.tracking.description', trackingLabels(t))
        }
      >
        <TrackingFields />
      </SettingsCard>
    </>
  )
}

/**
 * A category title followed by its settings sections.
 *
 * @param props The page and its sections.
 * @returns The element.
 */
function SettingsPage(props: {
  category: Exclude<SettingsCategory, 'devices'>
  children: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className={PANEL}>
      <SettingsPageHeader title={t(`settingsView.categories.${props.category}`)} />
      <div className={`${PANEL} mt-[26px]`}>{props.children}</div>
    </div>
  )
}

/**
 * Settings → About: the version, the disclaimer, the manual and the setup.
 *
 * @param props The app version, and the handler that reruns the setup.
 * @returns The element.
 */
function AboutCard(props: { appVersion: AppVersion | null; onRunSetup?: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <SettingsCard
      title={`WingLog${props.appVersion ? ` v${props.appVersion.version}` : ''}`}
      description={t('settingsView.about.description')}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={asyncHandler('SettingsView appOpenManual', async () => {
              if (!(await winglogApi().appOpenManual())) toast.error(t('settingsView.about.manualMissing'))
            })}
          >
            {t('settingsView.about.openManual')}
          </Button>
          {props.onRunSetup && (
            <Button type="button" variant="outline" size="sm" onClick={props.onRunSetup}>
              {t('settingsView.about.runSetup')}
            </Button>
          )}
        </>
      }
    >
      {props.appVersion?.commit && (
        <p className="font-mono text-xs text-muted-foreground">{props.appVersion.commit}</p>
      )}
      <p className="text-sm font-medium text-foreground">{t('settingsView.about.simulationOnly')}</p>
      <p className="text-sm text-foreground">{t('settingsView.about.disclaimer')}</p>
      <p className="text-xs text-muted-foreground">{t('settingsView.about.credits')}</p>
      <p className="text-xs text-muted-foreground">
        {t('settingsView.about.license')}{' '}
        <button
          type="button"
          onClick={asyncHandler('SettingsView appOpenGithub', () => winglogApi().appOpenGithub())}
          className="cursor-pointer underline underline-offset-2 hover:text-foreground"
        >
          github.com/Catalyst4K/WingLog
        </button>
      </p>
    </SettingsCard>
  )
}

/**
 * The Settings tab.
 *
 * @param props Each app-wide setting and its change handler.
 * @returns The element.
 */
export function SettingsView(
  props: AppWideSettings & {
    /** Mirrors this toggle's live value up to App.tsx, which gates the GSX Remote Control tab
     *  on it — App.tsx doesn't otherwise see this card's own settings
     *  state, which lives entirely in this component. */
    onGsxRemoteEnabledChange: (enabled: boolean) => void
    /** Same reasoning as onGsxRemoteEnabledChange, for the BeyondATC tab. */
    onBeyondAtcEnabledChange: (enabled: boolean) => void
    /** Settings → About → "Run setup again" reopens the first-launch setup. */
    onRunSetup?: () => void
    /** Bumped by App.tsx when the Settings tab is clicked while already active — returns to
     *  the first category (docs/plans/navigation-tab-behaviour.md). See useResetSignal. */
    resetSignal?: number
    /** Open Devices with Add a device on Connect to a sim PC (once: after "Use another PC's sim", or at the end of a client's setup). */
    openConnect?: boolean
    onOpenConnectConsumed?: () => void
  }
): React.JSX.Element {
  const { t } = useTranslation()
  // A client is not the sim's host: the pages of what only the sim PC runs are not offered, and its Devices page pairs it (multi-device builds).
  const { runMode } = useCapabilities()
  const isClient = runMode === 'client'
  const hostLink = useHostLinkStatus(isClient)
  // Called in the order the settings used to load in, so the IPC calls go out in that order.
  const credentials = useSimbriefCredentials()
  const gsx = useGsxSettings()
  const gsxRemote = useGsxRemoteSettings(props.onGsxRemoteEnabledChange)
  const beyondAtc = useBeyondAtcSettings(props.onBeyondAtcEnabledChange)
  const sync = useCloudSync()
  const data = useDataTransfer()
  const navStatus = useSettingsNavStatus(!isClient)
  const [appVersion, setAppVersion] = useState<AppVersion | null>(null)
  // Purely transient UI state, not persisted — this app has no routing beyond the top tab
  // bar, no reason to add any for a sub-navigation within one of its pages.
  const [category, setCategory] = useState<SettingsCategory>(
    props.openConnect ? 'devices' : DEFAULT_SETTINGS_CATEGORY
  )
  // Devices opens its Add a device when it mounts with this, and the request is spent. Cleared when that dialog closes, so coming back to
  // Devices (the tab mounts again) doesn't open it again.
  const [openConnect, setOpenConnect] = useState(props.openConnect ?? false)
  // Asked for while Settings is already open (the setup run again from About): a new request, not one still being spent.
  const asked = props.openConnect ?? false
  const [lastAsked, setLastAsked] = useState(asked)
  if (asked !== lastAsked) {
    setLastAsked(asked)
    if (asked) {
      setOpenConnect(true)
      setCategory('devices')
    }
  }
  const { onOpenConnectConsumed } = props
  useEffect(() => {
    if (openConnect) onOpenConnectConsumed?.()
  }, [openConnect, onOpenConnectConsumed])
  useResetSignal(props.resetSignal, () => setCategory(DEFAULT_SETTINGS_CATEGORY))
  const scrollArea = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = 0
  }, [category])

  useEffect(() => {
    runAsync('SettingsView appGetVersion', winglogApi().appGetVersion().then(setAppVersion))
  }, [])

  return (
    <div
      ref={scrollArea}
      data-slot="settings-scroll"
      className={`@container-size h-full scroll-pt-24 ${PADDED_PAGE_CLASS}`}
    >
      <h1 className="sr-only">{t('settingsView.title')}</h1>

      <Tabs
        orientation="vertical"
        value={category}
        onValueChange={(value) => setCategory(value as SettingsCategory)}
        className="flex-col items-start gap-0 @3xl:flex-row"
      >
        <SettingsNav
          category={category}
          onChange={setCategory}
          status={{
            gsxRemote: addonLight(gsxRemote.settings.enabled, gsxRemote.status.state),
            beyondAtc: addonLight(beyondAtc.settings.enabled, beyondAtc.status.state),
            about: navStatus.about,
            // On a client the page's light is how far the sim can be reached; on the sim PC, whether a paired device is connected.
            devices: isClient
              ? hostLink
                ? { light: simReachLight(hostLink.state, hostLink.hostSim ?? undefined) }
                : {}
              : navStatus.devices
          }}
          mode={{ isClient }}
        />

        <TabsContent value="general" className={PAGE}>
          <SettingsPage category="general">
            <InterfacePanel {...props} />
          </SettingsPage>
        </TabsContent>

        <TabsContent value="devices" className={PAGE}>
          <DevicesPage startAdding={openConnect} onStartAddingDone={() => setOpenConnect(false)} />
        </TabsContent>

        <TabsContent value="accounts" className={PAGE}>
          <SettingsPage category="accounts">
            <CredentialsCard credentials={credentials} />
          </SettingsPage>
        </TabsContent>

        <TabsContent value="gsx" className={PAGE}>
          <SettingsPage category="gsx">
            <GsxCard gsx={gsx} />
            <GsxRemoteCard gsxRemote={gsxRemote} />
          </SettingsPage>
        </TabsContent>

        <TabsContent value="beyondAtc" className={PAGE}>
          <SettingsPage category="beyondAtc">
            <BeyondAtcCard beyondAtc={beyondAtc} />
          </SettingsPage>
        </TabsContent>

        <TabsContent value="online" className={PAGE}>
          <SettingsPage category="online">
            <OnlineNetworkCard />
          </SettingsPage>
        </TabsContent>

        <TabsContent value="navdata" className={PAGE}>
          <SettingsPage category="navdata">
            <NavdataCard />
          </SettingsPage>
        </TabsContent>

        <TabsContent value="data" className={PAGE}>
          <SettingsPage category="data">
            <DataCard data={data} />
            {/* Cloud sync build-time flag (docs/plans/public-release-v1.md, Decision 1) —
                hidden entirely in a public build, not just disabled: the syncLogin/etc.
                channels this card calls don't exist there at all (see index.ts). */}
            {/* v8 ignore next -- vitest.config.ts's `define` fixes the flag at `true`, so the
                "hidden in a public build" arm of this && can't be exercised in this test run. */}
            {__WINGLOG_CLOUD_SYNC_ENABLED__ && <CloudSyncCard sync={sync} />}
          </SettingsPage>
        </TabsContent>

        <TabsContent value="about" className={PAGE}>
          <SettingsPage category="about">
            <AboutCard appVersion={appVersion} onRunSetup={props.onRunSetup} />
            <UpdatesCard />
          </SettingsPage>
        </TabsContent>
      </Tabs>
    </div>
  )
}
