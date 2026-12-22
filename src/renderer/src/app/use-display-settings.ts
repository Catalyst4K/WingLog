/** The persisted display settings the app shell loads once and threads to every view. */

import { winglogApi } from '../data/winglog-api'
import { useCallback, useEffect, useState } from 'react'
import type {
  AltitudeUnit,
  AppLanguage,
  Background,
  LandingDistanceUnit,
  FlightTimes,
  MapLanguage,
  Theme,
  WeightUnit,
  WindSpeedUnit
} from '@shared/ipc'
import { resolveAppLanguage } from '@shared/app-language'
import i18n from '../i18n'
import { runAsync } from '../report-error'
import { useCapabilities } from './capabilities-context'
import { useHostLinkStatus } from './use-host-link'
import { useDataChanged } from './use-data-changed'

/** The persisted display settings, and the handlers that change and save them. */
export interface DisplaySettings {
  weightUnit: WeightUnit
  altitudeUnit: AltitudeUnit
  windSpeedUnit: WindSpeedUnit
  mapLanguage: MapLanguage
  appLanguage: AppLanguage
  landingDistanceUnit: LandingDistanceUnit
  flightTimes: FlightTimes
  theme: Theme
  /** Whether the dark theme is on, once 'system' is resolved: the sky needs to know. */
  dark: boolean
  /** What is under every page: the sky following the clock, or a plain one. */
  background: Background
  /** Gates the GSX Remote Control tab — hidden until its settings load, then tracks live
   *  toggles from Settings, so the tab appears or disappears immediately rather than only
   *  after the next app restart. */
  gsxRemoteEnabled: boolean
  setGsxRemoteEnabled: (enabled: boolean) => void
  /** Gates the BeyondATC tab, the same way. */
  beyondAtcEnabled: boolean
  setBeyondAtcEnabled: (enabled: boolean) => void
  onWeightUnitChange: (unit: WeightUnit) => Promise<void>
  onAltitudeUnitChange: (unit: AltitudeUnit) => Promise<void>
  onWindSpeedUnitChange: (unit: WindSpeedUnit) => Promise<void>
  onLandingDistanceUnitChange: (unit: LandingDistanceUnit) => Promise<void>
  onFlightTimesChange: (times: FlightTimes) => Promise<void>
  onMapLanguageChange: (language: MapLanguage) => Promise<void>
  onAppLanguageChange: (language: AppLanguage) => Promise<void>
  onThemeChange: (theme: Theme) => Promise<void>
  onBackgroundChange: (background: Background) => Promise<void>
}

/**
 * A client has no GSX or BeyondATC of its own: its tabs follow the sim PC's settings, asked again whenever the link comes up.
 *
 * @param setGsxRemoteEnabled Sets whether the GSX tab shows.
 * @param setBeyondAtcEnabled Sets whether the BeyondATC tab shows.
 */
function useSimPcAddOns(
  setGsxRemoteEnabled: (enabled: boolean) => void,
  setBeyondAtcEnabled: (enabled: boolean) => void
): void {
  const linkState = useHostLinkStatus(useCapabilities().runMode === 'client')?.state
  useEffect(() => {
    if (linkState !== 'connected') return
    runAsync(
      'App settingsGetGsxRemote (sim PC)',
      winglogApi()
        .settingsGetGsxRemote()
        .then((settings) => setGsxRemoteEnabled(settings.enabled))
    )
    runAsync(
      'App settingsGetBeyondAtc (sim PC)',
      winglogApi()
        .settingsGetBeyondAtc()
        .then((settings) => setBeyondAtcEnabled(settings.enabled))
    )
  }, [linkState, setGsxRemoteEnabled, setBeyondAtcEnabled])
}

/**
 * Reads the stored units on mount, and again when a sync has changed the data: a second computer takes the sim PC's units at its first
 * sync after pairing. The setters are React state setters, which never change.
 *
 * @param setWeightUnit Sets the weight unit.
 * @param setAltitudeUnit Sets the altitude unit.
 * @param setWindSpeedUnit Sets the wind speed unit.
 * @param setLandingDistanceUnit Sets the landing distance unit.
 */
function useStoredUnits(
  setWeightUnit: (unit: WeightUnit) => void,
  setAltitudeUnit: (unit: AltitudeUnit) => void,
  setWindSpeedUnit: (unit: WindSpeedUnit) => void,
  setLandingDistanceUnit: (unit: LandingDistanceUnit) => void
): void {
  const load = useCallback(() => {
    runAsync('App settingsGetWeightUnit', winglogApi().settingsGetWeightUnit().then(setWeightUnit))
    runAsync('App settingsGetAltitudeUnit', winglogApi().settingsGetAltitudeUnit().then(setAltitudeUnit))
    runAsync('App settingsGetWindSpeedUnit', winglogApi().settingsGetWindSpeedUnit().then(setWindSpeedUnit))
    runAsync(
      'App settingsGetLandingDistanceUnit',
      winglogApi().settingsGetLandingDistanceUnit().then(setLandingDistanceUnit)
    )
  }, [setWeightUnit, setAltitudeUnit, setWindSpeedUnit, setLandingDistanceUnit])
  useEffect(load, [load])
  useDataChanged(load)
}

/**
 * Applies the resolved theme by toggling the `dark` class index.css's tokens key off (docs/plans/settings-ui-page.md). 'system' resolves
 * via prefers-color-scheme and keeps listening, so the app follows an OS appearance change made while it's open.
 *
 * @param theme The theme setting.
 * @returns Whether the dark theme is on, once 'system' is resolved.
 */
function useResolvedTheme(theme: Theme): boolean {
  const [dark, setDark] = useState(false)
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    function applyResolvedTheme(): void {
      const isDark = theme === 'dark' || (theme === 'system' && media.matches)
      document.documentElement.classList.toggle('dark', isDark)
      setDark(isDark)
    }
    applyResolvedTheme()
    if (theme !== 'system') return
    media.addEventListener('change', applyResolvedTheme)
    return () => media.removeEventListener('change', applyResolvedTheme)
  }, [theme])
  return dark
}

/**
 * Loads the display settings once on mount, applies the theme, and saves each change.
 *
 * @returns The settings and their change handlers.
 */
export function useDisplaySettings(): DisplaySettings {
  const [weightUnit, setWeightUnit] = useState<WeightUnit>('lb')
  const [altitudeUnit, setAltitudeUnit] = useState<AltitudeUnit>('ft')
  const [windSpeedUnit, setWindSpeedUnit] = useState<WindSpeedUnit>('kt')
  const [mapLanguage, setMapLanguage] = useState<MapLanguage>('en')
  const [appLanguage, setAppLanguage] = useState<AppLanguage>('system')
  const [landingDistanceUnit, setLandingDistanceUnit] = useState<LandingDistanceUnit>('ft')
  const [flightTimes, setFlightTimes] = useState<FlightTimes>('utc')
  const [theme, setTheme] = useState<Theme>('system')
  const [background, setBackground] = useState<Background>('timeOfDay')
  const [gsxRemoteEnabled, setGsxRemoteEnabled] = useState(false)
  const [beyondAtcEnabled, setBeyondAtcEnabled] = useState(false)
  useSimPcAddOns(setGsxRemoteEnabled, setBeyondAtcEnabled)

  useStoredUnits(setWeightUnit, setAltitudeUnit, setWindSpeedUnit, setLandingDistanceUnit)

  useEffect(() => {
    runAsync('App settingsGetFlightTimes', winglogApi().settingsGetFlightTimes().then(setFlightTimes))
    runAsync('App settingsGetMapLanguage', winglogApi().settingsGetMapLanguage().then(setMapLanguage))
    runAsync('App settingsGetTheme', winglogApi().settingsGetTheme().then(setTheme))
    runAsync('App settingsGetBackground', winglogApi().settingsGetBackground().then(setBackground))
    runAsync(
      'App settingsGetGsxRemote',
      winglogApi()
        .settingsGetGsxRemote()
        .then((settings) => setGsxRemoteEnabled(settings.enabled))
    )
    runAsync(
      'App settingsGetBeyondAtc',
      winglogApi()
        .settingsGetBeyondAtc()
        .then((settings) => setBeyondAtcEnabled(settings.enabled))
    )
    runAsync(
      'App settingsGetAppLanguage',
      Promise.all([winglogApi().settingsGetAppLanguage(), winglogApi().settingsGetSystemLocale()]).then(
        ([saved, systemLocale]) => {
          setAppLanguage(saved)
          runAsync('i18n: change language', i18n.changeLanguage(resolveAppLanguage(saved, systemLocale)))
        }
      )
    )
  }, [])

  const dark = useResolvedTheme(theme)

  return {
    weightUnit,
    altitudeUnit,
    windSpeedUnit,
    mapLanguage,
    appLanguage,
    landingDistanceUnit,
    flightTimes,
    theme,
    dark,
    background,
    gsxRemoteEnabled,
    setGsxRemoteEnabled,
    beyondAtcEnabled,
    setBeyondAtcEnabled,
    onWeightUnitChange: async (unit) => {
      setWeightUnit(unit)
      await winglogApi().settingsSetWeightUnit(unit)
    },
    onAltitudeUnitChange: async (unit) => {
      setAltitudeUnit(unit)
      await winglogApi().settingsSetAltitudeUnit(unit)
    },
    onWindSpeedUnitChange: async (unit) => {
      setWindSpeedUnit(unit)
      await winglogApi().settingsSetWindSpeedUnit(unit)
    },
    onLandingDistanceUnitChange: async (unit) => {
      setLandingDistanceUnit(unit)
      await winglogApi().settingsSetLandingDistanceUnit(unit)
    },
    onFlightTimesChange: async (times) => {
      setFlightTimes(times)
      await winglogApi().settingsSetFlightTimes(times)
    },
    onMapLanguageChange: async (language) => {
      setMapLanguage(language)
      await winglogApi().settingsSetMapLanguage(language)
    },
    onAppLanguageChange: async (language) => {
      setAppLanguage(language)
      await winglogApi().settingsSetAppLanguage(language)
      const systemLocale = await winglogApi().settingsGetSystemLocale()
      runAsync('i18n: change language', i18n.changeLanguage(resolveAppLanguage(language, systemLocale)))
    },
    onThemeChange: async (next) => {
      setTheme(next)
      await winglogApi().settingsSetTheme(next)
    },
    onBackgroundChange: async (next) => {
      setBackground(next)
      await winglogApi().settingsSetBackground(next)
    }
  }
}
