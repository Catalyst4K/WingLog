/** App settings and preferences, first-launch setup, update checks and sync status. */

/** Settings → Tracking (winglog-backend's docs/plans/tracking-auto-toggles.md). Both on by
 *  default; off falls back to the manual Start tracking / Finish & save buttons. */
export interface TrackingSettings {
  /** Start tracking an armed flight once the sim has settled at the departure. */
  autoStart: boolean
  /** Finish the flight once parked with engines off after landing. */
  autoFinish: boolean
}

/** A newer WingLog release found on GitHub (winglog-backend's docs/plans/update-check.md). */
export interface UpdateRelease {
  /** "1.4.1", no "v". */
  version: string
  /** The GitHub release page — validated in main to be on WingLog's own releases. */
  url: string
  /** Release notes, plain text (Markdown source), capped. Never rendered as HTML. */
  notes: string
  publishedAt: string | null
}

/** The in-app download and install of a found update (main/updates/update-install.ts). */
export interface UpdateInstallState {
  /** False on a build that can't install itself (unpackaged, the dev build, Linux): Download opens the release page. */
  supported: boolean
  /** `error` is a failed download; `installFailed` is a failure after "Restart to update" was pressed. */
  phase: 'idle' | 'downloading' | 'ready' | 'installing' | 'installFailed' | 'error'
  /** 0 to 100, while downloading. */
  percent: number
  /** True where an update can only be installed with WingLog in the Applications folder (a Mac). */
  needsApplicationsFolder?: boolean
}

/** What "Restart to update" did: it never runs while a flight is being tracked. */
export type UpdateInstallOutcome = 'started' | 'flightActive' | 'notReady'

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'available' | 'upToDate' | 'error'
  install: UpdateInstallState
  currentVersion: string
  latest: UpdateRelease | null
  /** ISO time of the last finished check, successful or not. */
  checkedAt: string | null
  /** "Skip this version": no banner for this one. */
  skippedVersion: string | null
}

/** Settings → About. On by default. */
export interface UpdateSettings {
  checkEnabled: boolean
}

/** Settings → Interface → Window. */
export interface WindowSettings {
  /** Minimising the window hides it to a tray icon instead of the taskbar. Off by default. */
  minimizeToTray: boolean
  /** Whether this install can show a tray icon at all (Windows only for now). */
  trayAvailable: boolean
  /** Run in the background: WingLog starts in the tray with no window, and keeps tracking and serving other WingLogs. Off by default. */
  hostOnly: boolean
  /** Whether "run in the background" is offered: a multi-device build, as the sim PC's host, where a tray exists. */
  backgroundAvailable: boolean
  /** WingLog starts when the user signs in to Windows. Off by default. */
  startWithWindows: boolean
  /** Whether "start with Windows" is offered: only an installed copy can add itself to the sign-in list. */
  startWithWindowsAvailable: boolean
}

/** What the window settings can be changed to; anything left out stays as it is. */
export type WindowSettingsPatch = Partial<
  Pick<WindowSettings, 'minimizeToTray' | 'hostOnly' | 'startWithWindows'>
>

/** First-launch setup (winglog-backend's docs/plans/first-launch-setup.md). */
export interface SetupState {
  /** A new install that hasn't finished or closed the setup yet. */
  show: boolean
  /** An existing user's first launch of a version with the setup: a one-off "what's new". */
  whatsNew: boolean
}

export interface SetupContext {
  gsxFolderFound: boolean
  gsxFolderPath: string | null
  /** BeyondATC answering on this PC right now. Shown, never acted on by itself. */
  beyondAtcRunning: boolean
}

/**
 * Display unit for weights app-wide (Fleet and Dispatch both). Storage stays SI (kg)
 * regardless — see §5 — this only controls what the UI shows/accepts. Defaults to 'lb'
 * if never set.
 */
export type WeightUnit = 'kg' | 'lb'

/**
 * Settings' UI page theme (docs/plans/settings-ui-page.md) — 'system' resolves via
 * `window.matchMedia('(prefers-color-scheme: dark)')` and keeps listening, so a user on
 * 'system' sees the app follow an OS appearance change made while it's open. Defaults to
 * 'system' if never set.
 */
export type Theme = 'light' | 'dark' | 'system'

/**
 * What is under every page (docs glass-shell.md, step 2): 'timeOfDay' is the sky, following this computer's clock; 'plain' holds the
 * 08:00 sky in light and the 22:00 sky in dark, never moving. Kept per computer, like the theme. Defaults to 'timeOfDay'.
 */
export type Background = 'timeOfDay' | 'plain'

/**
 * Display unit for OFP-derived altitudes (Dispatch's cruise altitude and step climbs).
 * A step climb point is sometimes a metric flight level rather than a standard one (e.g.
 * crossing Chinese airspace) — see parseStepClimbs in simbrief-client.ts for how that's
 * detected and converted to a real feet value. 'ft'/'m' both show every point converted
 * to that one unit; 'hybrid' shows each point in whichever unit it was actually coded
 * in (its `native` field) — feet for a standard level, metres for a metric one — which
 * is how a route crossing into e.g. Chinese airspace actually reads on the OFP itself.
 * Defaults to 'ft' if never set.
 */
export type AltitudeUnit = 'ft' | 'm' | 'hybrid'

/** Display unit for METAR wind speed. Most stations report in knots, but ICAO METARs
 *  outside North America commonly use an `MPS` wind group instead — 'kt' is the default
 *  since knots is the unit most of this app already assumes elsewhere. The raw METAR text
 *  is always shown verbatim regardless of this setting; it only controls a separately
 *  formatted wind line alongside it. */
export type WindSpeedUnit = 'kt' | 'mps'

/** Language of the base map's place names (winglog-backend docs/plans/
 *  map-language-and-declutter.md). 'local' is each place's own native name. */
export type { MapLanguage } from '../map-language'

/**
 * The app's own UI display language (winglog-backend docs/plans/v1-2.md Part 3, decisions.md), distinct from
 * MapLanguage above, which only affects map place names. 'system' (the default) resolves to the OS locale client-side
 * (app-language.ts's resolveAppLanguage), falling back to English when no catalogue exists for it; the rest are an explicit
 * override, persisted once chosen. Aviation terms of art (ILS, STAR, SID, FL, QNH, ICAO idents) and anything sourced from
 * SimBrief (no documented language support) stay in English regardless. Covers both the renderer and main-process strings
 * (native dialog titles, the startup error box's title); see src/main/i18n.ts.
 *
 * `zh-CN`/`zh-TW` are two catalogues, not one 'zh' with a region: Simplified and Traditional Chinese are different written
 * forms, and Traditional's terminology differs further by region; `zh-TW` covers Taiwan and Macau, while Hong Kong uses `zh-HK` (app-language.ts).
 * Electron's `app.getLocale()` is documented to return exactly these codes for Chinese locales (electronjs.org/docs/latest/api/
 * app#appgetlocale), not yet confirmed on a Chinese-locale Windows install.
 */
export type AppLanguage =
  | 'system'
  | 'en'
  | 'de'
  | 'es'
  | 'fr'
  | 'it'
  | 'ru'
  | 'nl-NL'
  | 'nl-BE'
  | 'pt-BR'
  | 'uk'
  | 'ja'
  | 'ko'
  | 'zh-HK'
  | 'zh-CN'
  | 'zh-TW'

/**
 * Display unit for Logbook's two runway-relative landing measurements (distance from
 * threshold, centreline offset) and the touchdown diagram's labels — docs/plans/
 * logbook-detail-improvements.md, item 4. Defaults to 'ft' (Callum's call), unlike most of
 * this app's other unit settings — landing distances read most naturally in feet even for
 * pilots who otherwise think in metric. Deliberately scoped to just these two fields:
 * touchdown rate stays fpm and speeds/wind stay kt regardless of this setting.
 */
export type LandingDistanceUnit = 'ft' | 'm'

/**
 * How finished flights' dates and times are written: in UTC, as flown, or in this computer's own time. Each computer keeps its own choice.
 * Schedule, Dispatch and Track are always UTC.
 */
export type FlightTimes = 'utc' | 'local'

/** The app's tabs — also the native menu bar's top-level items, see main/menu.ts. */
export type AppPage =
  'home' | 'fleet' | 'schedule' | 'dispatch' | 'track' | 'gsx' | 'beyondatc' | 'logbook' | 'settings'

/** Cloud sync's runtime status (winglog-backend/docs/plans/cloud-sync.md) — polled by
 *  Settings' "Cloud sync" section rather than pushed, since a sync is infrequent and
 *  short (launch + manual "Sync now"), not worth a dedicated push channel for. */
export interface SyncStatus {
  loggedIn: boolean
  email: string | null
  syncing: boolean
  /** ISO 8601 UTC of the last sync that completed without throwing — individual tables
   *  can still have skipped/rejected rows even when this is set; see lastError for
   *  whether the run itself failed outright. */
  lastSyncedAt: string | null
  lastError: string | null
}
