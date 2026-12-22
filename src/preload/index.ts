/** The preload: exposes the typed IPC API to the renderer as `window.winglog`. No logic here. */

import { airlineApi } from './airlines'
import { contextBridge, ipcRenderer } from 'electron'
import {
  IpcChannels,
  type AircraftUpdate,
  type AltitudeUnit,
  type AppLanguage,
  type BeyondAtcConnectionStatus,
  type BeyondAtcSettings,
  type BeyondAtcState,
  type BeyondAtcTranscriptEntry,
  type HostLinkStatus,
  type LanDeviceKind,
  type LanSettings,
  type StorageStatus,
  type UpdateSettings,
  type UpdateStatus,
  type WindowSettingsPatch,
  type BeyondAtcStepClimbStatus,
  type BeyondAtcArrivalClearance,
  type DataFormat,
  type DispatchOpenSimBriefParams,
  type WingLogApi,
  type GsxRemoteCommandBar,
  type GsxRemoteCommandId,
  type GsxRemoteConnectionStatus,
  type GsxRemoteGateInfo,
  type GsxRemoteMenuState,
  type GsxRemotePromptState,
  type GsxRemoteServiceStatus,
  type GsxRemoteSettings,
  type GsxRoutine,
  type GsxRoutineCancelChoice,
  type GsxRoutineProgress,
  type GsxSettings,
  type TrackingSettings,
  type LandingDistanceUnit,
  type FlightTimes,
  type MapLanguage,
  type NavdataProcedureKind,
  type NewFlight,
  type ProcedureSelection,
  type SimConnectionStatus,
  type SimTelemetry,
  type StartFreeFlightInput,
  type RunMode,
  type Theme,
  type Background,
  type TrackPoint,
  type WeightUnit,
  type WindSpeedUnit,
  type AtisRequest,
  type NetworkAtc,
  type NetworkControllers,
  type NetworkTraffic,
  type SimTraffic,
  type OnlineNetwork,
  type OnlineNetworkSettings,
  type OnlineStatus,
  type TrafficLayers
} from '@shared/ipc'
import type { PlannedRoute, TaxiRoute } from '@shared/live'

const api: WingLogApi = {
  ...airlineApi,
  aircraftUpdate: (aircraft: AircraftUpdate) => ipcRenderer.invoke(IpcChannels.aircraftUpdate, aircraft),
  aircraftDelete: (id: number) => ipcRenderer.invoke(IpcChannels.aircraftDelete, id),
  aircraftReplace: (retiredId: number, replacementId: number) =>
    ipcRenderer.invoke(IpcChannels.aircraftReplace, retiredId, replacementId),
  aircraftRetire: (id: number) => ipcRenderer.invoke(IpcChannels.aircraftRetire, id),
  aircraftUnretire: (id: number) => ipcRenderer.invoke(IpcChannels.aircraftUnretire, id),
  aircraftImport: (format?: DataFormat) => ipcRenderer.invoke(IpcChannels.aircraftImport, format),
  aircraftExport: (format?: DataFormat) => ipcRenderer.invoke(IpcChannels.aircraftExport, format),
  aircraftPickPhoto: () => ipcRenderer.invoke(IpcChannels.aircraftPickPhoto),
  aircraftOpenPhotoPage: (url: string) => ipcRenderer.invoke(IpcChannels.aircraftOpenPhotoPage, url),
  getSimConnectionStatus: () => ipcRenderer.invoke(IpcChannels.simConnectionStatusGet),
  onSimTelemetry: (listener: (telemetry: SimTelemetry) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, telemetry: SimTelemetry): void => listener(telemetry)
    ipcRenderer.on(IpcChannels.simTelemetry, handler)
    return () => ipcRenderer.removeListener(IpcChannels.simTelemetry, handler)
  },
  onSimConnectionStatus: (listener: (status: SimConnectionStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: SimConnectionStatus): void => listener(status)
    ipcRenderer.on(IpcChannels.simConnectionStatus, handler)
    return () => ipcRenderer.removeListener(IpcChannels.simConnectionStatus, handler)
  },
  flightList: () => ipcRenderer.invoke(IpcChannels.flightList),
  flightCreate: (flight: NewFlight) => ipcRenderer.invoke(IpcChannels.flightCreate, flight),
  flightCancel: (id: number) => ipcRenderer.invoke(IpcChannels.flightCancel, id),
  flightDelete: (id: number, revertLocation?: boolean) =>
    ipcRenderer.invoke(IpcChannels.flightDelete, id, revertLocation),
  flightDeleteLocationImpact: (id: number) => ipcRenderer.invoke(IpcChannels.flightDeleteLocationImpact, id),
  flightLinkAircraft: (flightId: number, aircraftId: number) =>
    ipcRenderer.invoke(IpcChannels.flightLinkAircraft, flightId, aircraftId),
  dispatchFetchOfp: () => ipcRenderer.invoke(IpcChannels.dispatchFetchOfp),
  dispatchGetInProgressFlight: () => ipcRenderer.invoke(IpcChannels.dispatchGetInProgressFlight),
  dispatchOpenSimBrief: (params: DispatchOpenSimBriefParams) =>
    ipcRenderer.invoke(IpcChannels.dispatchOpenSimBrief, params),
  dispatchOpenSimBriefAirframes: (airframeId: string | null) =>
    ipcRenderer.invoke(IpcChannels.dispatchOpenSimBriefAirframes, airframeId),
  dispatchOpenOfpPdf: (ofpJson: string) => ipcRenderer.invoke(IpcChannels.dispatchOpenOfpPdf, ofpJson),
  settingsGetSimbriefUsername: () => ipcRenderer.invoke(IpcChannels.settingsGetSimbriefUsername),
  settingsSetSimbriefUsername: (username: string) =>
    ipcRenderer.invoke(IpcChannels.settingsSetSimbriefUsername, username),
  dispatchGenerateOfp: (params: DispatchOpenSimBriefParams) =>
    ipcRenderer.invoke(IpcChannels.dispatchGenerateOfp, params),
  dispatchLoginSimbrief: () => ipcRenderer.invoke(IpcChannels.dispatchLoginSimbrief),
  dispatchSimbriefLoginStatus: () => ipcRenderer.invoke(IpcChannels.dispatchSimbriefLoginStatus),
  dispatchLogoutSimbrief: () => ipcRenderer.invoke(IpcChannels.dispatchLogoutSimbrief),
  dispatchFetchSimbriefUsername: () => ipcRenderer.invoke(IpcChannels.dispatchFetchSimbriefUsername),
  dispatchGenerationAvailable: () => ipcRenderer.invoke(IpcChannels.dispatchGenerationAvailable),
  settingsGetWeightUnit: () => ipcRenderer.invoke(IpcChannels.settingsGetWeightUnit),
  settingsSetWeightUnit: (unit: WeightUnit) => ipcRenderer.invoke(IpcChannels.settingsSetWeightUnit, unit),
  settingsGetAltitudeUnit: () => ipcRenderer.invoke(IpcChannels.settingsGetAltitudeUnit),
  settingsSetAltitudeUnit: (unit: AltitudeUnit) =>
    ipcRenderer.invoke(IpcChannels.settingsSetAltitudeUnit, unit),
  settingsGetMapLanguage: () => ipcRenderer.invoke(IpcChannels.settingsGetMapLanguage),
  settingsSetMapLanguage: (language: MapLanguage) =>
    ipcRenderer.invoke(IpcChannels.settingsSetMapLanguage, language),
  settingsGetAppLanguage: () => ipcRenderer.invoke(IpcChannels.settingsGetAppLanguage),
  settingsSetAppLanguage: (language: AppLanguage) =>
    ipcRenderer.invoke(IpcChannels.settingsSetAppLanguage, language),
  settingsGetSystemLocale: () => ipcRenderer.invoke(IpcChannels.settingsGetSystemLocale),
  settingsGetWindSpeedUnit: () => ipcRenderer.invoke(IpcChannels.settingsGetWindSpeedUnit),
  settingsSetWindSpeedUnit: (unit: WindSpeedUnit) =>
    ipcRenderer.invoke(IpcChannels.settingsSetWindSpeedUnit, unit),
  settingsGetLandingDistanceUnit: () => ipcRenderer.invoke(IpcChannels.settingsGetLandingDistanceUnit),
  settingsSetLandingDistanceUnit: (unit: LandingDistanceUnit) =>
    ipcRenderer.invoke(IpcChannels.settingsSetLandingDistanceUnit, unit),
  settingsGetFlightTimes: () => ipcRenderer.invoke(IpcChannels.settingsGetFlightTimes),
  settingsSetFlightTimes: (times: FlightTimes) =>
    ipcRenderer.invoke(IpcChannels.settingsSetFlightTimes, times),
  settingsGetTheme: () => ipcRenderer.invoke(IpcChannels.settingsGetTheme),
  settingsSetTheme: (theme: Theme) => ipcRenderer.invoke(IpcChannels.settingsSetTheme, theme),
  settingsGetBackground: () => ipcRenderer.invoke(IpcChannels.settingsGetBackground),
  settingsSetBackground: (background: Background) =>
    ipcRenderer.invoke(IpcChannels.settingsSetBackground, background),
  settingsGetRunMode: () => ipcRenderer.invoke(IpcChannels.settingsGetRunMode),
  settingsSetRunMode: (mode: RunMode) => ipcRenderer.invoke(IpcChannels.settingsSetRunMode, mode),
  appUseAnotherPcSimAndRestart: () => ipcRenderer.invoke(IpcChannels.appUseAnotherPcSimAndRestart),
  appTakeOpenConnectOnStart: () => ipcRenderer.invoke(IpcChannels.appTakeOpenConnectOnStart),
  trackingStart: (flightId: number) => ipcRenderer.invoke(IpcChannels.trackingStart, flightId),
  trackingStartFree: (input: StartFreeFlightInput) =>
    ipcRenderer.invoke(IpcChannels.trackingStartFree, input),
  trackingGetFreeFlightPrefill: (input) =>
    ipcRenderer.invoke(IpcChannels.trackingGetFreeFlightPrefill, input),
  trackingStop: () => ipcRenderer.invoke(IpcChannels.trackingStop),
  trackingFinish: () => ipcRenderer.invoke(IpcChannels.trackingFinish),
  trackingGetActive: () => ipcRenderer.invoke(IpcChannels.trackingGetActive),
  trackPointList: (flightId: number) => ipcRenderer.invoke(IpcChannels.trackPointList, flightId),
  trackPointCleanup: (flightId: number) => ipcRenderer.invoke(IpcChannels.trackPointCleanup, flightId),
  trackEstimateGet: (flightId: number) => ipcRenderer.invoke(IpcChannels.trackEstimateGet, flightId),
  trackEstimateFill: (flightId: number) => ipcRenderer.invoke(IpcChannels.trackEstimateFill, flightId),
  trackEstimateClear: (flightId: number) => ipcRenderer.invoke(IpcChannels.trackEstimateClear, flightId),
  onTrackingPoint: (listener: (point: TrackPoint) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, point: TrackPoint): void => listener(point)
    ipcRenderer.on(IpcChannels.trackingPoint, handler)
    return () => ipcRenderer.removeListener(IpcChannels.trackingPoint, handler)
  },
  onTrackingPointsUpdated: (listener: (points: TrackPoint[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, points: TrackPoint[]): void => listener(points)
    ipcRenderer.on(IpcChannels.trackingPointsUpdated, handler)
    return () => ipcRenderer.removeListener(IpcChannels.trackingPointsUpdated, handler)
  },
  onProcedureSelection: (listener: (selection: ProcedureSelection | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, selection: ProcedureSelection | null): void =>
      listener(selection)
    ipcRenderer.on(IpcChannels.procedureSelection, handler)
    return () => ipcRenderer.removeListener(IpcChannels.procedureSelection, handler)
  },
  getTaxiRoute: () => ipcRenderer.invoke(IpcChannels.taxiRouteGet),
  onTaxiRoute: (listener: (route: TaxiRoute | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, route: TaxiRoute | null): void => listener(route)
    ipcRenderer.on(IpcChannels.taxiRoute, handler)
    return () => ipcRenderer.removeListener(IpcChannels.taxiRoute, handler)
  },
  getPlannedRoute: () => ipcRenderer.invoke(IpcChannels.plannedRouteGet),
  onPlannedRoute: (listener: (route: PlannedRoute | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, route: PlannedRoute | null): void => listener(route)
    ipcRenderer.on(IpcChannels.plannedRoute, handler)
    return () => ipcRenderer.removeListener(IpcChannels.plannedRoute, handler)
  },
  getNetworkTraffic: () => ipcRenderer.invoke(IpcChannels.networkTrafficGet),
  getNetworkTrafficWhole: () => ipcRenderer.invoke(IpcChannels.networkTrafficWholeGet),
  onNetworkTraffic: (listener: (traffic: NetworkTraffic) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, traffic: NetworkTraffic): void => listener(traffic)
    ipcRenderer.on(IpcChannels.networkTraffic, handler)
    return () => ipcRenderer.removeListener(IpcChannels.networkTraffic, handler)
  },
  getSimTraffic: () => ipcRenderer.invoke(IpcChannels.simTrafficGet),
  onSimTraffic: (listener: (traffic: SimTraffic) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, traffic: SimTraffic): void => listener(traffic)
    ipcRenderer.on(IpcChannels.simTraffic, handler)
    return () => ipcRenderer.removeListener(IpcChannels.simTraffic, handler)
  },
  onlineGetPretend: () => ipcRenderer.invoke(IpcChannels.onlineGetPretend),
  onlineSetPretend: (callsign: string | null) => ipcRenderer.invoke(IpcChannels.onlineSetPretend, callsign),
  onlineAtisGet: (requests: AtisRequest[]) => ipcRenderer.invoke(IpcChannels.onlineAtisGet, requests),
  getNetworkAtc: () => ipcRenderer.invoke(IpcChannels.networkAtcGet),
  onNetworkAtc: (listener: (atc: NetworkAtc) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, atc: NetworkAtc): void => listener(atc)
    ipcRenderer.on(IpcChannels.networkAtc, handler)
    return () => ipcRenderer.removeListener(IpcChannels.networkAtc, handler)
  },
  getNetworkControllers: () => ipcRenderer.invoke(IpcChannels.networkControllersGet),
  onNetworkControllers: (listener: (controllers: NetworkControllers) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, controllers: NetworkControllers): void =>
      listener(controllers)
    ipcRenderer.on(IpcChannels.networkControllers, handler)
    return () => ipcRenderer.removeListener(IpcChannels.networkControllers, handler)
  },
  getOnlineStatus: () => ipcRenderer.invoke(IpcChannels.onlineStatusGet),
  onOnlineStatus: (listener: (status: OnlineStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: OnlineStatus): void => listener(status)
    ipcRenderer.on(IpcChannels.onlineStatus, handler)
    return () => ipcRenderer.removeListener(IpcChannels.onlineStatus, handler)
  },
  getTrafficLayers: () => ipcRenderer.invoke(IpcChannels.trafficLayersGet),
  onTrafficLayers: (listener: (layers: TrafficLayers) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, layers: TrafficLayers): void => listener(layers)
    ipcRenderer.on(IpcChannels.trafficLayers, handler)
    return () => ipcRenderer.removeListener(IpcChannels.trafficLayers, handler)
  },
  onlinePrefileFromOfp: (ofpJson: string, network: OnlineNetwork) =>
    ipcRenderer.invoke(IpcChannels.onlinePrefileFromOfp, ofpJson, network),
  onlinePrefileForFlight: (flightId: number, network: OnlineNetwork) =>
    ipcRenderer.invoke(IpcChannels.onlinePrefileForFlight, flightId, network),
  trafficSetNetworkOn: (on: boolean) => ipcRenderer.invoke(IpcChannels.trafficSetNetworkOn, on),
  trafficSetSimOn: (on: boolean) => ipcRenderer.invoke(IpcChannels.trafficSetSimOn, on),
  trafficSetAtcOn: (on: boolean) => ipcRenderer.invoke(IpcChannels.trafficSetAtcOn, on),
  logbookListCompletedFlights: (id) => ipcRenderer.invoke(IpcChannels.logbookListCompletedFlights, id),
  logbookGetFlight: (id: number) => ipcRenderer.invoke(IpcChannels.logbookGetFlight, id),
  logbookGetStats: (id) => ipcRenderer.invoke(IpcChannels.logbookGetStats, id),
  logbookGetRouteMap: (id) => ipcRenderer.invoke(IpcChannels.logbookGetRouteMap, id),
  logbookGetHomeStats: (id) => ipcRenderer.invoke(IpcChannels.logbookGetHomeStats, id),
  logbookGetSuggestions: () => ipcRenderer.invoke(IpcChannels.logbookGetSuggestions),
  appGetStartPage: () => ipcRenderer.invoke(IpcChannels.appGetStartPage),
  logbookFleetStats: () => ipcRenderer.invoke(IpcChannels.logbookFleetStats),
  logbookImportCsv: () => ipcRenderer.invoke(IpcChannels.logbookImportCsv),
  logbookImportJson: () => ipcRenderer.invoke(IpcChannels.logbookImportJson),
  logbookExport: (format: DataFormat) => ipcRenderer.invoke(IpcChannels.logbookExport, format),
  logbookListInvoices: (flightId: number) => ipcRenderer.invoke(IpcChannels.logbookListInvoices, flightId),
  settingsGetTracking: () => ipcRenderer.invoke(IpcChannels.settingsGetTracking),
  settingsSetTracking: (settings: TrackingSettings) =>
    ipcRenderer.invoke(IpcChannels.settingsSetTracking, settings),
  settingsGetGsx: () => ipcRenderer.invoke(IpcChannels.settingsGetGsx),
  settingsSetGsx: (settings: GsxSettings) => ipcRenderer.invoke(IpcChannels.settingsSetGsx, settings),
  settingsCheckGsxFirstLaunch: () => ipcRenderer.invoke(IpcChannels.settingsCheckGsxFirstLaunch),
  gsxBrowseFolder: () => ipcRenderer.invoke(IpcChannels.gsxBrowseFolder),
  gsxRescanFlight: (flightId: number) => ipcRenderer.invoke(IpcChannels.gsxRescanFlight, flightId),
  gsxAttachNotailReceipt: (flightId: number, jsonPath: string) =>
    ipcRenderer.invoke(IpcChannels.gsxAttachNotailReceipt, flightId, jsonPath),
  gsxOpenReceipt: (sourceHtmlPath: string) => ipcRenderer.invoke(IpcChannels.gsxOpenReceipt, sourceHtmlPath),
  logbookOpenOfpPdf: (flightId: number) => ipcRenderer.invoke(IpcChannels.logbookOpenOfpPdf, flightId),
  logbookListLandings: (flightId: number) => ipcRenderer.invoke(IpcChannels.logbookListLandings, flightId),
  logbookListAllLandings: () => ipcRenderer.invoke(IpcChannels.logbookListAllLandings),
  logbookGreatCircleRoute: (depIcao: string, arrIcao: string) =>
    ipcRenderer.invoke(IpcChannels.logbookGreatCircleRoute, depIcao, arrIcao),
  fleetListLandings: (aircraftId: number) => ipcRenderer.invoke(IpcChannels.fleetListLandings, aircraftId),
  fleetListFlights: (aircraftId: number) => ipcRenderer.invoke(IpcChannels.fleetListFlights, aircraftId),
  logbookListFlightScores: () => ipcRenderer.invoke(IpcChannels.logbookListFlightScores),
  aircraftLookupByRegistration: (registration: string) =>
    ipcRenderer.invoke(IpcChannels.aircraftLookupByRegistration, registration),
  aircraftTypeSearch: (query: string) => ipcRenderer.invoke(IpcChannels.aircraftTypeSearch, query),
  simbriefAirframesForType: (icaoType: string) =>
    ipcRenderer.invoke(IpcChannels.simbriefAirframesForType, icaoType),
  simbriefCreateCustomAirframe: (shareUrl: string) =>
    ipcRenderer.invoke(IpcChannels.simbriefCreateCustomAirframe, shareUrl),
  airportSearch: (query: string) => ipcRenderer.invoke(IpcChannels.airportSearch, query),
  airportListAirfields: () => ipcRenderer.invoke(IpcChannels.airportListAirfields),
  airportPositions: (icaos: string[]) => ipcRenderer.invoke(IpcChannels.airportPositions, icaos),
  airlineSearch: (query: string) => ipcRenderer.invoke(IpcChannels.airlineSearch, query),
  airlineFindByIcao: (icao: string) => ipcRenderer.invoke(IpcChannels.airlineFindByIcao, icao),
  weatherGetMetars: (icaoCodes: string[]) => ipcRenderer.invoke(IpcChannels.weatherGetMetars, icaoCodes),
  fxGetRate: (targetCurrency: string, date?: string) =>
    ipcRenderer.invoke(IpcChannels.fxGetRate, targetCurrency, date),
  authLogin: (email: string, password: string) => ipcRenderer.invoke(IpcChannels.authLogin, email, password),
  authSignup: (email: string, password: string, inviteCode: string) =>
    ipcRenderer.invoke(IpcChannels.authSignup, email, password, inviteCode),
  authLogout: () => ipcRenderer.invoke(IpcChannels.authLogout),
  authDeleteAccount: (password: string) => ipcRenderer.invoke(IpcChannels.authDeleteAccount, password),
  authForgotPassword: (email: string) => ipcRenderer.invoke(IpcChannels.authForgotPassword, email),
  authResetPassword: (email: string, code: string, password: string) =>
    ipcRenderer.invoke(IpcChannels.authResetPassword, email, code, password),
  syncNow: () => ipcRenderer.invoke(IpcChannels.syncNow),
  syncStatus: () => ipcRenderer.invoke(IpcChannels.syncStatus),
  appGetVersion: () => ipcRenderer.invoke(IpcChannels.appGetVersion),
  appGetCapabilities: () => ipcRenderer.invoke(IpcChannels.appGetCapabilities),
  diagLog: (category, message) => ipcRenderer.invoke(IpcChannels.diagLog, category, message),
  appLogRendererError: (context, message) =>
    ipcRenderer.invoke(IpcChannels.appLogRendererError, context, message),
  appLogRendererInfo: (tag, message) => ipcRenderer.invoke(IpcChannels.appLogRendererInfo, tag, message),
  captureKeepState: (flightId) => ipcRenderer.invoke(IpcChannels.captureKeepState, flightId),
  captureKeep: (flightId) => ipcRenderer.invoke(IpcChannels.captureKeep, flightId),
  appOpenGithub: () => ipcRenderer.invoke(IpcChannels.appOpenGithub),
  appOpenManual: () => ipcRenderer.invoke(IpcChannels.appOpenManual),
  navdataRefreshAirport: (icao: string) => ipcRenderer.invoke(IpcChannels.navdataRefreshAirport, icao),
  navdataGetStatus: () => ipcRenderer.invoke(IpcChannels.navdataGetStatus),
  navdataHasAirport: (icao: string) => ipcRenderer.invoke(IpcChannels.navdataHasAirport, icao),
  navdataListRunways: (icao: string) => ipcRenderer.invoke(IpcChannels.navdataListRunways, icao),
  navdataListSids: (icao: string, runway?: string | null) =>
    ipcRenderer.invoke(IpcChannels.navdataListSids, icao, runway),
  navdataListStars: (icao: string, runway?: string | null) =>
    ipcRenderer.invoke(IpcChannels.navdataListStars, icao, runway),
  navdataListApproaches: (icao: string, runway?: string | null) =>
    ipcRenderer.invoke(IpcChannels.navdataListApproaches, icao, runway),
  navdataGetProcedureWaypoints: (
    icao: string,
    kind: NavdataProcedureKind,
    identifier: string,
    runway?: string | null,
    transition?: string | null
  ) =>
    ipcRenderer.invoke(IpcChannels.navdataGetProcedureWaypoints, icao, kind, identifier, runway, transition),
  navdataRefreshTaxiNetwork: (icao: string) =>
    ipcRenderer.invoke(IpcChannels.navdataRefreshTaxiNetwork, icao),
  navdataHasTaxiNetwork: (icao: string) => ipcRenderer.invoke(IpcChannels.navdataHasTaxiNetwork, icao),
  navdataGetTaxiNetwork: (icao: string) => ipcRenderer.invoke(IpcChannels.navdataGetTaxiNetwork, icao),
  navdataGetStands: (icao: string) => ipcRenderer.invoke(IpcChannels.navdataGetStands, icao),
  fleetListLastParked: () => ipcRenderer.invoke(IpcChannels.fleetListLastParked),
  trackingSetProcedureSelection: (selection: ProcedureSelection) =>
    ipcRenderer.invoke(IpcChannels.trackingSetProcedureSelection, selection),
  trackingGetProcedureSelection: () => ipcRenderer.invoke(IpcChannels.trackingGetProcedureSelection),
  trackingSetDestination: (icao: string | null) =>
    ipcRenderer.invoke(IpcChannels.trackingSetDestination, icao),
  trackingSetDeparture: (icao: string | null) => ipcRenderer.invoke(IpcChannels.trackingSetDeparture, icao),
  trackingGetOrphanedFlight: () => ipcRenderer.invoke(IpcChannels.trackingGetOrphanedFlight),
  trackingResumeOrphaned: (flightId: number) =>
    ipcRenderer.invoke(IpcChannels.trackingResumeOrphaned, flightId),
  trackingDiscardOrphaned: (flightId: number) =>
    ipcRenderer.invoke(IpcChannels.trackingDiscardOrphaned, flightId),
  settingsGetGsxRemote: () => ipcRenderer.invoke(IpcChannels.settingsGetGsxRemote),
  settingsSetGsxRemote: (settings: GsxRemoteSettings) =>
    ipcRenderer.invoke(IpcChannels.settingsSetGsxRemote, settings),
  gsxRemoteGetStatus: () => ipcRenderer.invoke(IpcChannels.gsxRemoteGetStatus),
  onGsxRemoteStatus: (listener: (status: GsxRemoteConnectionStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: GsxRemoteConnectionStatus): void =>
      listener(status)
    ipcRenderer.on(IpcChannels.gsxRemoteStatus, handler)
    return () => ipcRenderer.removeListener(IpcChannels.gsxRemoteStatus, handler)
  },
  gsxRemoteGetServices: () => ipcRenderer.invoke(IpcChannels.gsxRemoteGetServices),
  onGsxRemoteServices: (listener: (services: GsxRemoteServiceStatus[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, services: GsxRemoteServiceStatus[]): void =>
      listener(services)
    ipcRenderer.on(IpcChannels.gsxRemoteServices, handler)
    return () => ipcRenderer.removeListener(IpcChannels.gsxRemoteServices, handler)
  },
  gsxRemoteGetGateInfo: () => ipcRenderer.invoke(IpcChannels.gsxRemoteGetGateInfo),
  onGsxRemoteGate: (listener: (gate: GsxRemoteGateInfo | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, gate: GsxRemoteGateInfo | null): void =>
      listener(gate)
    ipcRenderer.on(IpcChannels.gsxRemoteGate, handler)
    return () => ipcRenderer.removeListener(IpcChannels.gsxRemoteGate, handler)
  },
  gsxRemoteGetMenu: () => ipcRenderer.invoke(IpcChannels.gsxRemoteGetMenu),
  onGsxRemoteMenu: (listener: (menu: GsxRemoteMenuState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, menu: GsxRemoteMenuState): void => listener(menu)
    ipcRenderer.on(IpcChannels.gsxRemoteMenu, handler)
    return () => ipcRenderer.removeListener(IpcChannels.gsxRemoteMenu, handler)
  },
  gsxRemoteGetPrompt: () => ipcRenderer.invoke(IpcChannels.gsxRemoteGetPrompt),
  onGsxRemotePrompt: (listener: (prompt: GsxRemotePromptState | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, prompt: GsxRemotePromptState | null): void =>
      listener(prompt)
    ipcRenderer.on(IpcChannels.gsxRemotePrompt, handler)
    return () => ipcRenderer.removeListener(IpcChannels.gsxRemotePrompt, handler)
  },
  gsxRemoteGetCommandBar: () => ipcRenderer.invoke(IpcChannels.gsxRemoteGetCommandBar),
  onGsxRemoteCommandBar: (listener: (commandBar: GsxRemoteCommandBar) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, commandBar: GsxRemoteCommandBar): void =>
      listener(commandBar)
    ipcRenderer.on(IpcChannels.gsxRemoteCommandBar, handler)
    return () => ipcRenderer.removeListener(IpcChannels.gsxRemoteCommandBar, handler)
  },
  gsxRemotePickMenu: (index: number) => ipcRenderer.invoke(IpcChannels.gsxRemotePickMenu, index),
  gsxRemoteSearch: (text: string) => ipcRenderer.invoke(IpcChannels.gsxRemoteSearch, text),
  gsxRemoteToggleMenu: () => ipcRenderer.invoke(IpcChannels.gsxRemoteToggleMenu),
  gsxRemoteSubmitPrompt: (gen: number, text: string) =>
    ipcRenderer.invoke(IpcChannels.gsxRemoteSubmitPrompt, gen, text),
  gsxRemoteCancelPrompt: (gen: number) => ipcRenderer.invoke(IpcChannels.gsxRemoteCancelPrompt, gen),
  gsxRemoteRunCommand: (id: GsxRemoteCommandId) => ipcRenderer.invoke(IpcChannels.gsxRemoteRunCommand, id),
  gsxRoutineGet: () => ipcRenderer.invoke(IpcChannels.gsxRoutineGet),
  onGsxRoutine: (listener: (progress: GsxRoutineProgress | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: GsxRoutineProgress | null): void =>
      listener(progress)
    ipcRenderer.on(IpcChannels.gsxRoutine, handler)
    return () => ipcRenderer.removeListener(IpcChannels.gsxRoutine, handler)
  },
  gsxRoutineStart: (id: string) => ipcRenderer.invoke(IpcChannels.gsxRoutineStart, id),
  gsxRoutineCancel: (choice?: GsxRoutineCancelChoice) =>
    ipcRenderer.invoke(IpcChannels.gsxRoutineCancel, ...(choice === undefined ? [] : [choice])),
  gsxRoutinesList: () => ipcRenderer.invoke(IpcChannels.gsxRoutinesList),
  gsxRoutinesSave: (routine: GsxRoutine) => ipcRenderer.invoke(IpcChannels.gsxRoutinesSave, routine),
  gsxRoutinesDelete: (id: string) => ipcRenderer.invoke(IpcChannels.gsxRoutinesDelete, id),
  atcAreasGetStatus: () => ipcRenderer.invoke(IpcChannels.atcAreasGetStatus),
  atcAreasSetAuto: (on: boolean) => ipcRenderer.invoke(IpcChannels.atcAreasSetAuto, on),
  atcAreasCheckNow: () => ipcRenderer.invoke(IpcChannels.atcAreasCheckNow),
  settingsGetOnlineNetwork: () => ipcRenderer.invoke(IpcChannels.settingsGetOnlineNetwork),
  settingsSetOnlineNetwork: (settings: OnlineNetworkSettings) =>
    ipcRenderer.invoke(IpcChannels.settingsSetOnlineNetwork, settings),
  settingsGetBeyondAtc: () => ipcRenderer.invoke(IpcChannels.settingsGetBeyondAtc),
  settingsSetBeyondAtc: (settings: BeyondAtcSettings) =>
    ipcRenderer.invoke(IpcChannels.settingsSetBeyondAtc, settings),
  beyondAtcGetStatus: () => ipcRenderer.invoke(IpcChannels.beyondAtcGetStatus),
  onBeyondAtcStatus: (listener: (status: BeyondAtcConnectionStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: BeyondAtcConnectionStatus): void =>
      listener(status)
    ipcRenderer.on(IpcChannels.beyondAtcStatus, handler)
    return () => ipcRenderer.removeListener(IpcChannels.beyondAtcStatus, handler)
  },
  beyondAtcGetState: () => ipcRenderer.invoke(IpcChannels.beyondAtcGetState),
  onBeyondAtcState: (listener: (state: BeyondAtcState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: BeyondAtcState): void => listener(state)
    ipcRenderer.on(IpcChannels.beyondAtcState, handler)
    return () => ipcRenderer.removeListener(IpcChannels.beyondAtcState, handler)
  },
  beyondAtcGetTranscript: () => ipcRenderer.invoke(IpcChannels.beyondAtcGetTranscript),
  beyondAtcGetAtis: () => ipcRenderer.invoke(IpcChannels.beyondAtcGetAtis),
  onBeyondAtcTranscript: (listener: (transcript: BeyondAtcTranscriptEntry[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, transcript: BeyondAtcTranscriptEntry[]): void =>
      listener(transcript)
    ipcRenderer.on(IpcChannels.beyondAtcTranscript, handler)
    return () => ipcRenderer.removeListener(IpcChannels.beyondAtcTranscript, handler)
  },
  beyondAtcSetAction: (label: string) => ipcRenderer.invoke(IpcChannels.beyondAtcSetAction, label),
  beyondAtcSetFrequency: (frequency: string) =>
    ipcRenderer.invoke(IpcChannels.beyondAtcSetFrequency, frequency),
  beyondAtcSetFrequencyCom2: (frequency: string) =>
    ipcRenderer.invoke(IpcChannels.beyondAtcSetFrequencyCom2, frequency),
  beyondAtcSetAutoTune: (value: boolean) => ipcRenderer.invoke(IpcChannels.beyondAtcSetAutoTune, value),
  beyondAtcSetAutoRespond: (value: boolean) => ipcRenderer.invoke(IpcChannels.beyondAtcSetAutoRespond, value),
  settingsGetUpdates: () => ipcRenderer.invoke(IpcChannels.settingsGetUpdates),
  settingsSetUpdates: (settings: UpdateSettings) =>
    ipcRenderer.invoke(IpcChannels.settingsSetUpdates, settings),
  onCloseConfirmRequested: (listener: () => void) => {
    const handler = (): void => listener()
    ipcRenderer.on(IpcChannels.closeConfirmRequested, handler)
    return () => ipcRenderer.removeListener(IpcChannels.closeConfirmRequested, handler)
  },
  closeConfirmAnswer: (close: boolean) => ipcRenderer.invoke(IpcChannels.closeConfirmAnswer, close),
  settingsGetWindow: () => ipcRenderer.invoke(IpcChannels.settingsGetWindow),
  settingsSetWindow: (settings: WindowSettingsPatch) =>
    ipcRenderer.invoke(IpcChannels.settingsSetWindow, settings),
  getStorageStatus: () => ipcRenderer.invoke(IpcChannels.storageGetStatus),
  onStorageStatus: (listener: (status: StorageStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: StorageStatus): void => listener(status)
    ipcRenderer.on(IpcChannels.storageStatus, handler)
    return () => ipcRenderer.removeListener(IpcChannels.storageStatus, handler)
  },
  updatesGetStatus: () => ipcRenderer.invoke(IpcChannels.updatesGetStatus),
  onUpdateStatus: (listener: (status: UpdateStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: UpdateStatus): void => listener(status)
    ipcRenderer.on(IpcChannels.updatesStatus, handler)
    return () => ipcRenderer.removeListener(IpcChannels.updatesStatus, handler)
  },
  updatesCheckNow: () => ipcRenderer.invoke(IpcChannels.updatesCheckNow),
  updatesSkipVersion: (version: string) => ipcRenderer.invoke(IpcChannels.updatesSkipVersion, version),
  updatesOpenRelease: () => ipcRenderer.invoke(IpcChannels.updatesOpenRelease),
  updatesDownload: () => ipcRenderer.invoke(IpcChannels.updatesDownload),
  updatesInstall: () => ipcRenderer.invoke(IpcChannels.updatesInstall),
  beyondAtcGetStepClimb: () => ipcRenderer.invoke(IpcChannels.beyondAtcGetStepClimb),
  onBeyondAtcStepClimb: (listener: (status: BeyondAtcStepClimbStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: BeyondAtcStepClimbStatus): void =>
      listener(status)
    ipcRenderer.on(IpcChannels.beyondAtcStepClimb, handler)
    return () => ipcRenderer.removeListener(IpcChannels.beyondAtcStepClimb, handler)
  },
  beyondAtcSetStepClimb: (enabled: boolean) => ipcRenderer.invoke(IpcChannels.beyondAtcSetStepClimb, enabled),
  beyondAtcAnswerClearance: (sourceTs: number) =>
    ipcRenderer.invoke(IpcChannels.beyondAtcAnswerClearance, sourceTs),
  beyondAtcGetArrival: () => ipcRenderer.invoke(IpcChannels.beyondAtcGetArrival),
  onBeyondAtcArrival: (listener: (clearance: BeyondAtcArrivalClearance | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, clearance: BeyondAtcArrivalClearance | null): void =>
      listener(clearance)
    ipcRenderer.on(IpcChannels.beyondAtcArrival, handler)
    return () => ipcRenderer.removeListener(IpcChannels.beyondAtcArrival, handler)
  },
  setupGetState: () => ipcRenderer.invoke(IpcChannels.setupGetState),
  setupGetContext: () => ipcRenderer.invoke(IpcChannels.setupGetContext),
  setupComplete: () => ipcRenderer.invoke(IpcChannels.setupComplete),
  lanGetStatus: () => ipcRenderer.invoke(IpcChannels.lanGetStatus),
  hostLinkGetStatus: () => ipcRenderer.invoke(IpcChannels.hostLinkGetStatus),
  hostLinkPair: (address: string, code: string) =>
    ipcRenderer.invoke(IpcChannels.hostLinkPair, address, code),
  hostLinkForget: () => ipcRenderer.invoke(IpcChannels.hostLinkForget),
  onDataChanged: (listener: () => void) => {
    const handler = (): void => listener()
    ipcRenderer.on(IpcChannels.dataChanged, handler)
    return () => ipcRenderer.removeListener(IpcChannels.dataChanged, handler)
  },
  onHostLinkStatus: (listener: (status: HostLinkStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: HostLinkStatus): void => listener(status)
    ipcRenderer.on(IpcChannels.hostLinkStatus, handler)
    return () => ipcRenderer.removeListener(IpcChannels.hostLinkStatus, handler)
  },
  lanSetSettings: (settings: Partial<LanSettings>) =>
    ipcRenderer.invoke(IpcChannels.lanSetSettings, settings),
  lanStartPairing: (kind?: LanDeviceKind) => ipcRenderer.invoke(IpcChannels.lanStartPairing, kind),
  lanStopPairing: (kind?: LanDeviceKind) => ipcRenderer.invoke(IpcChannels.lanStopPairing, kind),
  lanRevokeDevice: (id: number) => ipcRenderer.invoke(IpcChannels.lanRevokeDevice, id),
  lanRenameDevice: (id: number, name: string) => ipcRenderer.invoke(IpcChannels.lanRenameDevice, id, name)
}

contextBridge.exposeInMainWorld('winglog', api)
