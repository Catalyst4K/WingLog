import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import type {
  BeyondAtcConnectionStatus,
  BeyondAtcSettings,
  GsxRemoteConnectionStatus,
  GsxRemoteSettings,
  GsxSettings,
  SyncStatus
} from '@shared/ipc'
import i18n from './i18n'
import { CapabilitiesProvider } from './app/capabilities'
import { SettingsView } from './SettingsView'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

// Radix Select reaches for pointer-capture/scroll APIs jsdom doesn't implement — without
// these, opening the GSX currency dropdown throws inside Radix's own event handlers (same
// polyfill DispatchView.test.tsx/FleetView.test.tsx already needed).
beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
})

function makeGsx(overrides: Partial<GsxSettings> = {}): GsxSettings {
  return { enabled: false, folderPath: null, displayCurrency: 'USD', ...overrides }
}

function makeSyncStatus(overrides: Partial<SyncStatus> = {}): SyncStatus {
  return { loggedIn: false, email: null, syncing: false, lastSyncedAt: null, lastError: null, ...overrides }
}

function makeGsxRemote(overrides: Partial<GsxRemoteSettings> = {}): GsxRemoteSettings {
  return { enabled: false, host: 'localhost', port: null, ...overrides }
}

function makeGsxRemoteStatus(overrides: Partial<GsxRemoteConnectionStatus> = {}): GsxRemoteConnectionStatus {
  return { state: 'disconnected', lastError: null, ...overrides }
}

function makeBeyondAtc(overrides: Partial<BeyondAtcSettings> = {}): BeyondAtcSettings {
  return { enabled: false, host: 'localhost', ...overrides }
}

function makeBeyondAtcStatus(overrides: Partial<BeyondAtcConnectionStatus> = {}): BeyondAtcConnectionStatus {
  return { state: 'disconnected', lastError: null, ...overrides }
}

function createWinglog(overrides: Record<string, unknown> = {}): typeof window.winglog {
  return {
    settingsGetSimbriefUsername: vi.fn().mockResolvedValue(null),
    dispatchSimbriefLoginStatus: vi.fn().mockResolvedValue(false),
    settingsGetGsx: vi.fn().mockResolvedValue(makeGsx()),
    settingsGetTracking: vi.fn().mockResolvedValue({ autoStart: true, autoFinish: true }),
    settingsSetTracking: vi.fn().mockResolvedValue(undefined),
    syncStatus: vi.fn().mockResolvedValue(makeSyncStatus()),
    appGetVersion: vi.fn().mockResolvedValue({ version: '1.2.3', commit: null }),
    appGetCapabilities: vi.fn().mockResolvedValue({ runMode: 'host', canHostSim: true, multiDevice: false }),
    settingsGetRunMode: vi.fn().mockResolvedValue(null),
    settingsSetRunMode: vi.fn().mockResolvedValue(undefined),
    hostLinkGetStatus: vi.fn().mockResolvedValue({
      state: 'unpaired',
      address: null,
      hostSim: null,
      sync: { state: 'idle', lastSyncedAt: null }
    }),
    onHostLinkStatus: vi.fn(() => () => {}),
    settingsGetUpdates: vi.fn().mockResolvedValue({ checkEnabled: true }),
    settingsSetUpdates: vi.fn().mockResolvedValue(undefined),
    settingsGetWindow: vi.fn().mockResolvedValue({ minimizeToTray: false, trayAvailable: true }),
    settingsSetWindow: vi.fn().mockResolvedValue(undefined),
    updatesGetStatus: vi.fn().mockResolvedValue({
      state: 'idle',
      currentVersion: '1.2.3',
      latest: null,
      checkedAt: null,
      skippedVersion: null
    }),
    onUpdateStatus: vi.fn().mockReturnValue(() => {}),
    updatesCheckNow: vi.fn().mockResolvedValue({
      state: 'upToDate',
      currentVersion: '1.2.3',
      latest: null,
      checkedAt: null,
      skippedVersion: null
    }),
    updatesSkipVersion: vi.fn().mockResolvedValue(undefined),
    updatesOpenRelease: vi.fn().mockResolvedValue(undefined),
    setupGetState: vi.fn().mockResolvedValue({ show: false, whatsNew: false }),
    setupGetContext: vi
      .fn()
      .mockResolvedValue({ gsxFolderFound: false, gsxFolderPath: null, beyondAtcRunning: false }),
    setupComplete: vi.fn().mockResolvedValue(undefined),
    appOpenManual: vi.fn().mockResolvedValue(true),
    settingsSetGsx: vi.fn().mockResolvedValue(undefined),
    gsxBrowseFolder: vi.fn().mockResolvedValue(null),
    settingsGetGsxRemote: vi.fn().mockResolvedValue(makeGsxRemote()),
    settingsSetGsxRemote: vi.fn().mockResolvedValue(undefined),
    gsxRemoteGetStatus: vi.fn().mockResolvedValue(makeGsxRemoteStatus()),
    onGsxRemoteStatus: vi.fn().mockReturnValue(() => {}),
    settingsGetBeyondAtc: vi.fn().mockResolvedValue(makeBeyondAtc()),
    navdataGetStatus: vi.fn().mockResolvedValue({
      source: 'default',
      cycle: null,
      revision: null,
      validTo: null,
      calendarCycle: '2611',
      state: 'default'
    }),
    settingsGetOnlineNetwork: vi.fn().mockResolvedValue({
      network: null,
      vatsimCid: null,
      ivaoVid: null,
      keepBeyondAtcOnline: false,
      simTrafficButton: true
    }),
    settingsSetBeyondAtc: vi.fn().mockResolvedValue(undefined),
    beyondAtcGetStatus: vi.fn().mockResolvedValue(makeBeyondAtcStatus()),
    onBeyondAtcStatus: vi.fn().mockReturnValue(() => {}),
    settingsSetSimbriefUsername: vi.fn().mockResolvedValue(undefined),
    dispatchLoginSimbrief: vi.fn().mockResolvedValue(undefined),
    dispatchFetchSimbriefUsername: vi.fn().mockResolvedValue(null),
    dispatchLogoutSimbrief: vi.fn().mockResolvedValue(undefined),
    aircraftImport: vi.fn().mockResolvedValue(null),
    aircraftExport: vi.fn().mockResolvedValue(false),
    authLogin: vi.fn().mockResolvedValue(makeSyncStatus()),
    authSignup: vi.fn().mockResolvedValue(makeSyncStatus()),
    authLogout: vi.fn().mockResolvedValue(makeSyncStatus()),
    syncNow: vi.fn().mockResolvedValue(makeSyncStatus()),
    logbookImportCsv: vi.fn().mockResolvedValue(null),
    logbookImportJson: vi.fn().mockResolvedValue(null),
    logbookExport: vi.fn().mockResolvedValue(false),
    appOpenGithub: vi.fn().mockResolvedValue(undefined),
    lanGetStatus: vi.fn().mockResolvedValue({
      settings: { enabled: false, port: 8765 },
      addresses: [],
      listening: false,
      url: null,
      problem: null,
      connections: 0,
      pairing: null,
      devices: []
    }),
    ...overrides
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any
}

function setWinglog(overrides: Record<string, unknown> = {}): typeof window.winglog {
  const winglog = createWinglog(overrides)
  window.winglog = winglog
  return winglog
}

beforeEach(() => {
  setWinglog()
})

afterEach(() => {
  vi.clearAllMocks()
})

function renderSettings(
  props: Partial<React.ComponentProps<typeof SettingsView>> = {}
): ReturnType<typeof render> {
  return render(settingsElement(props))
}

/** The same element for a first render and a rerender. */
function settingsElement(props: Partial<React.ComponentProps<typeof SettingsView>>): React.JSX.Element {
  return (
    <CapabilitiesProvider>
      <SettingsView
        weightUnit={props.weightUnit ?? 'kg'}
        onWeightUnitChange={props.onWeightUnitChange ?? vi.fn()}
        altitudeUnit={props.altitudeUnit ?? 'ft'}
        onAltitudeUnitChange={props.onAltitudeUnitChange ?? vi.fn()}
        windSpeedUnit={props.windSpeedUnit ?? 'kt'}
        onWindSpeedUnitChange={props.onWindSpeedUnitChange ?? vi.fn()}
        landingDistanceUnit={props.landingDistanceUnit ?? 'ft'}
        onLandingDistanceUnitChange={props.onLandingDistanceUnitChange ?? vi.fn()}
        flightTimes={props.flightTimes ?? 'utc'}
        onFlightTimesChange={props.onFlightTimesChange ?? vi.fn()}
        mapLanguage={props.mapLanguage ?? 'en'}
        onMapLanguageChange={props.onMapLanguageChange ?? vi.fn()}
        appLanguage={props.appLanguage ?? 'system'}
        onAppLanguageChange={props.onAppLanguageChange ?? vi.fn()}
        theme={props.theme ?? 'system'}
        onThemeChange={props.onThemeChange ?? vi.fn()}
        background={props.background ?? 'timeOfDay'}
        onBackgroundChange={props.onBackgroundChange ?? vi.fn()}
        onGsxRemoteEnabledChange={props.onGsxRemoteEnabledChange ?? vi.fn()}
        onBeyondAtcEnabledChange={props.onBeyondAtcEnabledChange ?? vi.fn()}
        resetSignal={props.resetSignal}
        openConnect={props.openConnect}
        onOpenConnectConsumed={props.onOpenConnectConsumed}
      />
    </CapabilitiesProvider>
  )
}

describe('SettingsView on a second computer', () => {
  it('shows the username once a sync has stored it, and keeps what is being typed', async () => {
    const listeners: (() => void)[] = []
    const username = vi.fn().mockResolvedValue(null)
    setWinglog({
      settingsGetSimbriefUsername: username,
      onDataChanged: vi.fn((listener: () => void) => {
        listeners.push(listener)
        return () => {}
      })
    })
    renderSettings()
    await userEvent.setup().click(screen.getByRole('tab', { name: /SimBrief and Navigraph/ }))
    const field = await screen.findByLabelText<HTMLInputElement>('SimBrief username')
    username.mockResolvedValue('example-pilot')
    act(() => listeners.forEach((listener) => listener()))
    await waitFor(() => expect(field.value).toBe('example-pilot'))
    await userEvent.setup().type(field, '-typed')
    act(() => listeners.forEach((listener) => listener()))
    await waitFor(() => expect(username).toHaveBeenCalledTimes(3))
    expect(field.value).toBe('example-pilot-typed')
    // Emptied by the pilot, it stays empty.
    await userEvent.setup().clear(field)
    act(() => listeners.forEach((listener) => listener()))
    await waitFor(() => expect(username).toHaveBeenCalledTimes(4))
    expect(field.value).toBe('')
  })
})

describe('SettingsView', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('renders its title and units in the active i18next language, not a hardcoded English string', async () => {
    await i18n.changeLanguage('de')
    renderSettings()
    expect(await screen.findByText('Einstellungen')).toBeInTheDocument()
    expect(screen.getByText('Einheiten')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Info und Updates' })).toBeInTheDocument()
  })

  it('renders in Simplified and Traditional Chinese, two catalogues sharing a language but not a script', async () => {
    await i18n.changeLanguage('zh-CN')
    const { unmount } = renderSettings()
    expect(await screen.findByText('设置')).toBeInTheDocument()
    expect(screen.getByText('单位')).toBeInTheDocument()
    unmount()

    await i18n.changeLanguage('zh-TW')
    renderSettings()
    expect(await screen.findByText('設定')).toBeInTheDocument()
    expect(screen.getByText('單位')).toBeInTheDocument()
  })

  it('composes a pluralized import summary toast in Chinese, whose plural rule has only one category ("other")', async () => {
    await i18n.changeLanguage('zh-CN')
    setWinglog({
      aircraftImport: vi
        .fn()
        .mockResolvedValue({ imported: 2, skipped: [{ registration: 'G-DUP', reason: 'already exists' }] })
    })
    const user = userEvent.setup()
    renderSettings()
    await user.click(screen.getByRole('tab', { name: '导入和导出' }))
    await user.click((await screen.findAllByRole('button', { name: '导入' }))[0])

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('已导入 2 架飞机。 已跳过 1 个：G-DUP (already exists)')
    )
  })

  it('composes a pluralized import summary toast in the active i18next language', async () => {
    await i18n.changeLanguage('de')
    setWinglog({
      aircraftImport: vi
        .fn()
        .mockResolvedValue({ imported: 2, skipped: [{ registration: 'G-DUP', reason: 'already exists' }] })
    })
    const user = userEvent.setup()
    renderSettings()
    await user.click(screen.getByRole('tab', { name: 'Import und Export' }))
    await user.click((await screen.findAllByRole('button', { name: 'Importieren' }))[0])

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        '2 Flugzeuge importiert. 1 übersprungen: G-DUP (already exists)'
      )
    )
  })

  describe('category tabs', () => {
    it('lists the pages in three groups, and shows General (Units, Theme) by default', async () => {
      renderSettings()
      expect(await screen.findByText('Units')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Appearance' })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Window' })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'General' })).toBeInTheDocument()
      expect(
        screen.queryByText('Units, language, how WingLog looks, and how it tracks.')
      ).not.toBeInTheDocument()
      expect(screen.queryByText('Credentials')).not.toBeInTheDocument()
      expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
        'General',
        'Devices',
        'SimBrief and Navigraph',
        'GSX',
        'ATC',
        'Online network',
        'Navdata',
        'Import and export',
        'About and updates'
      ])
      for (const group of ['App', 'Accounts and add-ons', 'Your data'])
        expect(screen.getByText(group)).toBeInTheDocument()
    })

    describe('with multi-device built in', () => {
      const HOST = { runMode: 'host', canHostSim: true, multiDevice: true }
      const CLIENT = { runMode: 'client', canHostSim: false, multiDevice: true }

      it('has one Devices page after General on a host, where the run mode is chosen', async () => {
        setWinglog({ appGetCapabilities: vi.fn().mockResolvedValue(HOST) })
        const user = userEvent.setup()
        renderSettings()
        const tab = await screen.findByRole('tab', { name: 'Devices' })
        expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
          'General',
          'Devices',
          'SimBrief and Navigraph',
          'GSX',
          'ATC',
          'Online network',
          'Navdata',
          'Import and export',
          'About and updates'
        ])
        await user.click(tab)
        expect(await screen.findByRole('heading', { name: 'Devices' })).toBeInTheDocument()
        expect(
          screen.getByText('Other computers and phones that use this PC’s sim. Each one is paired once.')
        ).toBeInTheDocument()
        expect(await screen.findByRole('heading', { name: 'This computer' })).toBeInTheDocument()
      })

      it('leaves out the pages of what only the sim PC runs on a client, and shows its sim PC on the Devices page', async () => {
        setWinglog({ appGetCapabilities: vi.fn().mockResolvedValue(CLIENT) })
        const user = userEvent.setup()
        renderSettings()
        await screen.findByRole('tab', { name: /Devices/ })
        await waitFor(() =>
          expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
            'General',
            'Devices',
            'SimBrief and Navigraph',
            'Import and export',
            'About and updates'
          ])
        )
        await user.click(screen.getByRole('tab', { name: /Devices/ }))
        expect(await screen.findByRole('heading', { name: 'Sim PC' })).toBeInTheDocument()
        expect(screen.getByText(/^Phones and tablets pair with the sim PC/)).toBeInTheDocument()
      })

      it('shows the sim PC’s automatic start and finish read only on a client, with nothing to press', async () => {
        const winglog = setWinglog({
          appGetCapabilities: vi.fn().mockResolvedValue(CLIENT),
          settingsGetTracking: vi.fn().mockResolvedValue({ autoStart: true, autoFinish: false })
        })
        renderSettings()
        // A setting's row is its label's grandparent's parent: label, the line holding it, the column, the row.
        const rowOf = (label: HTMLElement): HTMLElement => label.parentElement!.parentElement!.parentElement!
        // The rows are the sim PC's once the run mode has arrived: the labels found before it are replaced.
        await waitFor(() => expect(screen.getAllByText('Set on the sim PC')).toHaveLength(2))
        const startRow = rowOf(screen.getByText('Start tracking automatically'))
        const finishRow = rowOf(screen.getByText('Finish flights automatically'))
        await waitFor(() => expect(within(startRow).getByText('On')).toBeInTheDocument())
        expect(within(finishRow).getByText('Off')).toBeInTheDocument()
        expect(screen.getAllByText('Set on the sim PC')).toHaveLength(2)
        expect(
          screen.getByText(
            'These are the sim PC’s settings, shown here read only. Change them in WingLog on the sim PC.'
          )
        ).toBeInTheDocument()
        // No switch to press and no "what off means" note: the Mac cannot change either.
        expect(screen.queryByRole('switch', { name: 'Start tracking automatically' })).not.toBeInTheDocument()
        expect(screen.queryByText(/press Start tracking on Track yourself/)).not.toBeInTheDocument()
        expect(winglog.settingsSetTracking).not.toHaveBeenCalled()
      })

      it('asks again for the sim PC’s automatic start and finish when the link comes up, having asked while it was down', async () => {
        // Every screen that reads the link subscribes on its own.
        const listeners: ((status: unknown) => void)[] = []
        const linkChanged = (status: unknown): void => listeners.forEach((listener) => listener(status))
        // Down until the link says "connected": every ask before it (the mount, the link's first status) is answered null.
        let up = false
        const settingsGetTracking = vi.fn(() =>
          Promise.resolve(up ? { autoStart: false, autoFinish: true } : null)
        )
        setWinglog({
          appGetCapabilities: vi.fn().mockResolvedValue(CLIENT),
          hostLinkGetStatus: vi.fn().mockResolvedValue({ state: 'offline', address: null }),
          onHostLinkStatus: vi.fn((listener: (status: unknown) => void) => {
            listeners.push(listener)
            return () => undefined
          }),
          settingsGetTracking
        })
        renderSettings()
        expect(await screen.findAllByText('Not available right now')).toHaveLength(2)
        const askedBefore = settingsGetTracking.mock.calls.length
        up = true
        act(() => linkChanged({ state: 'connected', address: '192.168.1.20:5051', hostSim: 'connected' }))
        await waitFor(() => expect(screen.queryAllByText('Not available right now')).toHaveLength(0))
        expect(settingsGetTracking.mock.calls.length).toBeGreaterThan(askedBefore)
        expect(screen.getAllByText('On')).not.toHaveLength(0)
      })

      it('says the sim PC’s automatic start and finish are not available while it cannot be asked', async () => {
        setWinglog({
          appGetCapabilities: vi.fn().mockResolvedValue(CLIENT),
          settingsGetTracking: vi.fn().mockResolvedValue(null)
        })
        renderSettings()
        expect(await screen.findAllByText('Not available right now')).toHaveLength(2)
      })

      it.each([
        ['connected', 'green'],
        ['connecting', 'amber'],
        ['disconnected', 'amber'],
        [null, 'amber']
      ])(
        'lights the Devices page on a client by how far the sim is reached: connected to the sim PC with its sim %s is %s',
        async (hostSim, light) => {
          setWinglog({
            appGetCapabilities: vi.fn().mockResolvedValue(CLIENT),
            hostLinkGetStatus: vi.fn().mockResolvedValue({
              state: 'connected',
              address: '192.168.1.20:5051',
              hostSim,
              sync: { state: 'idle', lastSyncedAt: null }
            })
          })
          renderSettings()
          const tab = await screen.findByRole('tab', { name: /Devices/ })
          await waitFor(() =>
            expect(tab.querySelector('[data-slot="status-light"]')).toHaveAttribute('data-state', light)
          )
        }
      )

      it('opens Devices with Connect to a sim PC when asked at start, and says the request was used', async () => {
        setWinglog({ appGetCapabilities: vi.fn().mockResolvedValue(CLIENT) })
        const consumed = vi.fn()
        renderSettings({ openConnect: true, onOpenConnectConsumed: consumed })
        expect(await screen.findByRole('heading', { name: 'Devices' })).toBeInTheDocument()
        const dialog = await screen.findByRole('dialog')
        expect(
          await within(dialog).findByRole('heading', { name: 'Connect to a sim PC' })
        ).toBeInTheDocument()
        expect(consumed).toHaveBeenCalledTimes(1)
      })

      it('opens Connect to a sim PC when asked while Settings is already open', async () => {
        setWinglog({ appGetCapabilities: vi.fn().mockResolvedValue(CLIENT) })
        const consumed = vi.fn()
        const { rerender } = renderSettings({ openConnect: false, onOpenConnectConsumed: consumed })
        expect(await screen.findByRole('tab', { name: /Devices/ })).toBeInTheDocument()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        rerender(settingsElement({ openConnect: true, onOpenConnectConsumed: consumed }))
        const dialog = await screen.findByRole('dialog')
        expect(
          await within(dialog).findByRole('heading', { name: 'Connect to a sim PC' })
        ).toBeInTheDocument()
        expect(consumed).toHaveBeenCalled()
      })

      it('does not open Connect to a sim PC again when the pilot comes back to Devices', async () => {
        const user = userEvent.setup()
        setWinglog({ appGetCapabilities: vi.fn().mockResolvedValue(CLIENT) })
        renderSettings({ openConnect: true, onOpenConnectConsumed: vi.fn() })
        const dialog = await screen.findByRole('dialog')
        await within(dialog).findByRole('heading', { name: 'Connect to a sim PC' })
        await user.keyboard('{Escape}')
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        await user.click(screen.getByRole('tab', { name: /General/ }))
        await user.click(screen.getByRole('tab', { name: /Devices/ }))
        expect(await screen.findByRole('heading', { name: 'Devices' })).toBeInTheDocument()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })

      it('lights the Devices page red on a client when the link is not connected, whatever the sim last said', async () => {
        setWinglog({
          appGetCapabilities: vi.fn().mockResolvedValue(CLIENT),
          hostLinkGetStatus: vi.fn().mockResolvedValue({
            state: 'offline',
            address: '192.168.1.20:5051',
            hostSim: 'connected',
            sync: { state: 'idle', lastSyncedAt: null }
          })
        })
        renderSettings()
        const tab = await screen.findByRole('tab', { name: /Devices/ })
        await waitFor(() =>
          expect(tab.querySelector('[data-slot="status-light"]')).toHaveAttribute('data-state', 'red')
        )
      })
    })

    it('has the Devices page in a build without multi-device too, with phones and tablets only', async () => {
      const user = userEvent.setup()
      renderSettings()
      await user.click(await screen.findByRole('tab', { name: 'Devices' }))
      expect(
        await screen.findByText('Phones and tablets that show this PC’s flight. Each one is paired once.')
      ).toBeInTheDocument()
    })

    it('lights GSX and ATC by their connection: green connected, amber turned on but not connected, off when turned off', async () => {
      setWinglog({
        settingsGetGsxRemote: vi.fn().mockResolvedValue(makeGsxRemote({ enabled: true })),
        gsxRemoteGetStatus: vi.fn().mockResolvedValue(makeGsxRemoteStatus({ state: 'connected' })),
        settingsGetBeyondAtc: vi.fn().mockResolvedValue({ enabled: true, host: 'localhost' })
      })
      renderSettings()
      const light = (name: string): Element | null =>
        screen.getByRole('tab', { name }).querySelector('[data-slot="status-light"]')
      await waitFor(() => expect(light('GSX')).toHaveAttribute('data-state', 'green'))
      // BeyondATC is on but the test's BeyondATC never connects.
      expect(light('ATC')).toHaveAttribute('data-state', 'amber')
      expect(light('General')).toBeNull()
    })

    it('leaves the lights off while the add-ons are turned off, even though they are not connected', async () => {
      setWinglog({
        settingsGetGsxRemote: vi.fn().mockResolvedValue(makeGsxRemote({ enabled: false })),
        settingsGetBeyondAtc: vi.fn().mockResolvedValue({ enabled: false, host: 'localhost' })
      })
      renderSettings()
      const light = (name: string): Element | null =>
        screen.getByRole('tab', { name }).querySelector('[data-slot="status-light"]')
      await waitFor(() => expect(screen.getByRole('tab', { name: 'GSX' })).toBeInTheDocument())
      expect(light('GSX')).toHaveAttribute('data-state', 'off')
      expect(light('ATC')).toHaveAttribute('data-state', 'off')
    })

    it('puts each add-on on its own page', async () => {
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'SimBrief and Navigraph' }))
      expect(await screen.findByText('Credentials')).toBeInTheDocument()
      expect(screen.queryByText('GSX ground services')).not.toBeInTheDocument()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      expect(await screen.findByText('GSX ground services')).toBeInTheDocument()
      expect(screen.getByText('GSX Remote Control')).toBeInTheDocument()
      await user.click(screen.getByRole('tab', { name: 'ATC' }))
      expect(await screen.findByText('BeyondATC')).toBeInTheDocument()
    })

    it('puts the devices, the online network and navdata on their own pages', async () => {
      const user = userEvent.setup()
      renderSettings()
      for (const [name, title] of [
        ['Devices', 'Devices'],
        ['Online network', 'Online network'],
        ['Navdata', 'Navigation data']
      ]) {
        await user.click(screen.getByRole('tab', { name }))
        expect((await within(screen.getByRole('tabpanel')).findAllByText(title)).length).toBeGreaterThan(0)
      }
    })

    it('switches to Import and export', async () => {
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      expect(await screen.findByRole('region', { name: 'Fleet data' })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Logbook data' })).toBeInTheDocument()
    })

    it('switches to the About category', async () => {
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'About and updates' }))
      expect(await screen.findByText('WingLog v1.2.3')).toBeInTheDocument()
    })

    it('does not reset on the initial mount, but returns to the UI category when resetSignal is later bumped', async () => {
      const user = userEvent.setup()
      const { rerender } = render(
        <SettingsView
          weightUnit="kg"
          onWeightUnitChange={vi.fn()}
          altitudeUnit="ft"
          onAltitudeUnitChange={vi.fn()}
          windSpeedUnit="kt"
          onWindSpeedUnitChange={vi.fn()}
          landingDistanceUnit="ft"
          onLandingDistanceUnitChange={vi.fn()}
          flightTimes="utc"
          onFlightTimesChange={vi.fn()}
          mapLanguage="en"
          onMapLanguageChange={vi.fn()}
          appLanguage="system"
          onAppLanguageChange={vi.fn()}
          theme="system"
          onThemeChange={vi.fn()}
          background="timeOfDay"
          onBackgroundChange={vi.fn()}
          onGsxRemoteEnabledChange={vi.fn()}
          onBeyondAtcEnabledChange={vi.fn()}
          resetSignal={1}
        />
      )
      await user.click(screen.getByRole('tab', { name: 'About and updates' }))
      await screen.findByText('WingLog v1.2.3')

      rerender(
        <SettingsView
          weightUnit="kg"
          onWeightUnitChange={vi.fn()}
          altitudeUnit="ft"
          onAltitudeUnitChange={vi.fn()}
          windSpeedUnit="kt"
          onWindSpeedUnitChange={vi.fn()}
          landingDistanceUnit="ft"
          onLandingDistanceUnitChange={vi.fn()}
          flightTimes="utc"
          onFlightTimesChange={vi.fn()}
          mapLanguage="en"
          onMapLanguageChange={vi.fn()}
          appLanguage="system"
          onAppLanguageChange={vi.fn()}
          theme="system"
          onThemeChange={vi.fn()}
          background="timeOfDay"
          onBackgroundChange={vi.fn()}
          onGsxRemoteEnabledChange={vi.fn()}
          onBeyondAtcEnabledChange={vi.fn()}
          resetSignal={2}
        />
      )
      expect(await screen.findByText('Units')).toBeInTheDocument()
    })
  })

  describe('the list of pages', () => {
    it('says how many paired devices, computers and phones, are connected beside Devices, with a green light', async () => {
      const device = (id: number, kind: string, connected: boolean) => ({
        id,
        kind,
        name: 'Device ' + id,
        createdAt: '2026-11-06T10:00:00Z',
        lastSeenAt: null,
        connected
      })
      setWinglog({
        lanGetStatus: vi.fn().mockResolvedValue({
          settings: { enabled: true, port: 8765, twinEnabled: true },
          listening: true,
          url: 'http://192.168.1.2:8765/',
          problem: null,
          connections: 2,
          pairing: null,
          twinPairing: null,
          twinCertificate: null,
          devices: [device(1, 'screen', true), device(2, 'twin', true), device(3, 'screen', false)]
        })
      })
      renderSettings()
      const tab = screen.getByRole('tab', { name: /Devices/ })
      expect(await within(tab).findByText('2 connected')).toBeInTheDocument()
      expect(tab.querySelector('[data-state="green"]')).not.toBeNull()
    })

    it('shows no light and no words beside Devices while paired devices are not connected', async () => {
      setWinglog({
        lanGetStatus: vi.fn().mockResolvedValue({
          settings: { enabled: true, port: 8765, twinEnabled: false },
          listening: true,
          url: 'http://192.168.1.2:8765/',
          problem: null,
          connections: 0,
          pairing: null,
          twinPairing: null,
          twinCertificate: null,
          devices: [
            { id: 1, kind: 'screen', name: 'Phone', createdAt: 'x', lastSeenAt: null, connected: false }
          ]
        })
      })
      renderSettings()
      await waitFor(() => expect(window.winglog.lanGetStatus).toHaveBeenCalled())
      const tab = screen.getByRole('tab', { name: /Devices/ })
      expect(tab.querySelector('[data-slot="status-light"]')).toBeNull()
      expect(tab).toHaveTextContent(/^Devices$/)
    })

    it('says an update is ready beside About, with an amber light', async () => {
      setWinglog({
        onUpdateStatus: vi.fn((listener: (status: unknown) => void) => {
          listener({ state: 'available', install: 'idle', currentVersion: '1.6.0', latest: null })
          return () => {}
        })
      })
      renderSettings()
      const tab = screen.getByRole('tab', { name: /About and updates/ })
      expect(await within(tab).findByText('Update ready')).toBeInTheDocument()
      expect(tab.querySelector('[data-state="amber"]')).not.toBeNull()
    })

    it('has the same pages as a picker for a narrow window, which opens the page chosen', async () => {
      const user = userEvent.setup()
      renderSettings()
      const picker = screen.getByRole('combobox', { name: 'Settings page' })
      expect(picker).toHaveTextContent('General')
      await user.click(picker)
      await user.click(await screen.findByRole('option', { name: /Online network/ }))
      await waitFor(() =>
        expect(screen.getByRole('tab', { name: 'Online network' })).toHaveAttribute('aria-selected', 'true')
      )
    })
  })

  describe('unit and theme settings', () => {
    it('calls onWeightUnitChange with the clicked option', async () => {
      const user = userEvent.setup()
      const onWeightUnitChange = vi.fn()
      renderSettings({ weightUnit: 'kg', onWeightUnitChange })
      await user.click(screen.getByRole('button', { name: 'lb' }))
      expect(onWeightUnitChange).toHaveBeenCalledWith('lb')
    })

    it('calls onAltitudeUnitChange with the clicked option', async () => {
      const user = userEvent.setup()
      const onAltitudeUnitChange = vi.fn()
      renderSettings({ altitudeUnit: 'ft', onAltitudeUnitChange })
      await user.click(screen.getByRole('button', { name: 'Hybrid' }))
      expect(onAltitudeUnitChange).toHaveBeenCalledWith('hybrid')
    })

    it('shows the Hybrid explanation only while Hybrid is selected', async () => {
      const { rerender } = renderSettings({ altitudeUnit: 'ft' })
      expect(screen.queryByText(/shows each step climb/)).not.toBeInTheDocument()

      rerender(settingsElement({ altitudeUnit: 'hybrid' }))
      expect(await screen.findByText(/shows each step climb/)).toBeInTheDocument()

      rerender(settingsElement({ altitudeUnit: 'm' }))
      expect(screen.queryByText(/shows each step climb/)).not.toBeInTheDocument()
    })

    it('calls onWindSpeedUnitChange with the clicked option', async () => {
      const user = userEvent.setup()
      const onWindSpeedUnitChange = vi.fn()
      renderSettings({ windSpeedUnit: 'kt', onWindSpeedUnitChange })
      await user.click(screen.getByRole('button', { name: 'm/s' }))
      expect(onWindSpeedUnitChange).toHaveBeenCalledWith('mps')
    })

    it('offers flight times in UTC or local, starting on UTC', async () => {
      const onFlightTimesChange = vi.fn()
      renderSettings({ onFlightTimesChange })
      const group = await screen.findByRole('group', { name: 'Flight times' })
      expect(within(group).getByRole('button', { name: 'UTC' })).toHaveAttribute('aria-pressed', 'true')
      await userEvent.click(within(group).getByRole('button', { name: 'Local' }))
      expect(onFlightTimesChange).toHaveBeenCalledWith('local')
    })

    it('calls onLandingDistanceUnitChange with the clicked option', async () => {
      const user = userEvent.setup()
      const onLandingDistanceUnitChange = vi.fn()
      renderSettings({ landingDistanceUnit: 'ft', onLandingDistanceUnitChange })
      // Scoped to this row's own button group specifically — "OFP altitudes" also has a
      // "Meters" option.
      const landingRow = screen.getByRole('group', { name: 'Landing distances' })
      await user.click(within(landingRow).getByRole('button', { name: 'Meters' }))
      expect(onLandingDistanceUnitChange).toHaveBeenCalledWith('m')
    })

    it('loads the tracking switches, says what off means, and saves each change (tracking-auto-toggles.md)', async () => {
      const winglog = setWinglog({
        settingsGetTracking: vi.fn().mockResolvedValue({ autoStart: true, autoFinish: false })
      })
      const user = userEvent.setup()
      renderSettings()

      const finishRow = await screen.findByRole('switch', { name: 'Finish flights automatically' })
      await waitFor(() => expect(finishRow).toHaveAttribute('aria-checked', 'false'))
      expect(
        screen.getByText(
          'Off: the flight stays open after you park and shut down, until you press Finish & save.'
        )
      ).toBeInTheDocument()
      expect(
        screen.getByText('Off: after Fly in Dispatch, press Start tracking on Track yourself.')
      ).toBeInTheDocument()

      const startRow = screen.getByRole('switch', { name: 'Start tracking automatically' })
      await user.click(startRow)
      expect(winglog.settingsSetTracking).toHaveBeenCalledWith({ autoStart: false, autoFinish: false })
    })

    it('calls onThemeChange with the clicked option', async () => {
      const user = userEvent.setup()
      const onThemeChange = vi.fn()
      renderSettings({ theme: 'system', onThemeChange })
      await user.click(screen.getByRole('button', { name: 'Dark' }))
      expect(onThemeChange).toHaveBeenCalledWith('dark')
    })

    it('puts Theme and Background together under Appearance, with the Window rows in their own section', async () => {
      renderSettings({ background: 'plain' })
      const appearance = (await screen.findByRole('heading', { name: 'Appearance' })).closest(
        'section'
      ) as HTMLElement
      expect(within(appearance).getByRole('group', { name: 'Theme' })).toBeInTheDocument()
      const background = within(appearance).getByRole('group', { name: 'Background' })
      expect(within(background).getByRole('button', { name: 'Plain', pressed: true })).toBeInTheDocument()
      expect(
        within(appearance).getByText(/The sky and maps follow the time of day on this computer/)
      ).toBeInTheDocument()
      // Run in the background is a different row, in the Window section, so the two never sit together.
      expect(within(appearance).queryByText('Run in the background')).not.toBeInTheDocument()
      const window = screen.getByRole('heading', { name: 'Window' }).closest('section') as HTMLElement
      expect(within(window).getByRole('group', { name: 'When I minimise the window' })).toBeInTheDocument()
    })

    it('calls onBackgroundChange with the clicked option', async () => {
      const user = userEvent.setup()
      const onBackgroundChange = vi.fn()
      renderSettings({ background: 'timeOfDay', onBackgroundChange })
      const group = await screen.findByRole('group', { name: 'Background' })
      await user.click(within(group).getByRole('button', { name: 'Plain' }))
      expect(onBackgroundChange).toHaveBeenCalledWith('plain')
    })

    it('leaves out the Window section where there is no tray, and keeps Appearance', async () => {
      setWinglog({
        settingsGetWindow: vi.fn().mockResolvedValue({ minimizeToTray: false, trayAvailable: false })
      })
      renderSettings()
      expect(await screen.findByRole('group', { name: 'Background' })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Window' })).not.toBeInTheDocument()
    })

    it("keeps most unit rows' explanations out of sight until their info button is clicked", async () => {
      const user = userEvent.setup()
      renderSettings()

      // Not shown up front (winglog-backend docs/plans/v1-2.md Part 4 — four of these
      // hints used to be permanent paragraphs; now they're behind an info popover, one per
      // row).
      expect(screen.queryByText(/System follows Windows/)).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'More info about App language' }))
      expect(await screen.findByText(/System follows Windows/)).toBeInTheDocument()
    })
  })

  describe('SimBrief credentials', () => {
    it('loads and saves the SimBrief username', async () => {
      const winglog = setWinglog({ settingsGetSimbriefUsername: vi.fn().mockResolvedValue('existingalias') })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'SimBrief and Navigraph' }))
      const input = await screen.findByPlaceholderText('Navigraph Alias')
      expect(input).toHaveValue('existingalias')

      await user.clear(input)
      await user.type(input, '  newalias  ')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(winglog.settingsSetSimbriefUsername).toHaveBeenCalledWith('newalias')
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('SimBrief username saved.'))
    })

    it('shows the log-in button when logged out, and logs in without overwriting an existing username', async () => {
      const winglog = setWinglog({
        settingsGetSimbriefUsername: vi.fn().mockResolvedValue('alreadyset'),
        dispatchSimbriefLoginStatus: vi.fn().mockResolvedValue(false)
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'SimBrief and Navigraph' }))
      const loginButton = await screen.findByRole('button', { name: 'Log in with Navigraph' })

      winglog.dispatchSimbriefLoginStatus = vi.fn().mockResolvedValue(true)
      await user.click(loginButton)

      await screen.findByText('Logged in')
      expect(winglog.dispatchLoginSimbrief).toHaveBeenCalled()
      expect(winglog.dispatchFetchSimbriefUsername).not.toHaveBeenCalled()
    })

    it('logs in with a blank username but does not auto-fill anything when the fetch finds none', async () => {
      const winglog = setWinglog({
        settingsGetSimbriefUsername: vi.fn().mockResolvedValue(null),
        dispatchSimbriefLoginStatus: vi.fn().mockResolvedValue(false),
        dispatchFetchSimbriefUsername: vi.fn().mockResolvedValue(null)
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'SimBrief and Navigraph' }))
      const loginButton = await screen.findByRole('button', { name: 'Log in with Navigraph' })

      winglog.dispatchSimbriefLoginStatus = vi.fn().mockResolvedValue(true)
      await user.click(loginButton)

      await screen.findByText('Logged in')
      expect(winglog.dispatchFetchSimbriefUsername).toHaveBeenCalled()
      expect(winglog.settingsSetSimbriefUsername).not.toHaveBeenCalled()
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('shows a loading label while logging in, then auto-fills a blank username on success', async () => {
      const winglog = setWinglog({ dispatchSimbriefLoginStatus: vi.fn().mockResolvedValue(false) })
      let resolveLogin: () => void = () => {}
      winglog.dispatchLoginSimbrief = vi.fn(() => new Promise<void>((resolve) => (resolveLogin = resolve)))
      winglog.dispatchFetchSimbriefUsername = vi.fn().mockResolvedValue('fetchedalias')
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'SimBrief and Navigraph' }))
      const loginButton = await screen.findByRole('button', { name: 'Log in with Navigraph' })

      winglog.dispatchSimbriefLoginStatus = vi.fn().mockResolvedValue(true)
      const clickPromise = user.click(loginButton)
      await screen.findByText('Logging in…')
      resolveLogin()
      await clickPromise

      await waitFor(() => expect(winglog.settingsSetSimbriefUsername).toHaveBeenCalledWith('fetchedalias'))
      expect(await screen.findByDisplayValue('fetchedalias')).toBeInTheDocument()
      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith('SimBrief username filled in automatically: fetchedalias')
      )
    })

    it('shows the logged-in badge and logs out', async () => {
      const winglog = setWinglog({ dispatchSimbriefLoginStatus: vi.fn().mockResolvedValue(true) })
      let resolveLogout: () => void = () => {}
      winglog.dispatchLogoutSimbrief = vi.fn(() => new Promise<void>((resolve) => (resolveLogout = resolve)))
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'SimBrief and Navigraph' }))
      await screen.findByText('Logged in')

      const logoutClick = user.click(screen.getByRole('button', { name: 'Log out' }))
      await screen.findByText('Logging out…')
      resolveLogout()
      await logoutClick

      expect(await screen.findByRole('button', { name: 'Log in with Navigraph' })).toBeInTheDocument()
    })
  })

  describe('GSX ground services', () => {
    it("doesn't restate that it's off by default — the Enabled toggle already shows that", async () => {
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      expect(await screen.findByText(/Attach GSX receipts/)).toBeInTheDocument()
      expect(screen.queryByText(/off by default/i)).not.toBeInTheDocument()
    })

    it('toggles enabled on and off, persisting each change', async () => {
      const winglog = setWinglog({ settingsGetGsx: vi.fn().mockResolvedValue(makeGsx({ enabled: false })) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      const card = within(
        (await screen.findByText('GSX ground services')).closest('[data-slot="card"]') as HTMLElement
      )
      const toggle = await card.findByRole('switch')

      await user.click(toggle)
      await waitFor(() => expect(card.getByRole('switch')).toHaveAttribute('aria-checked', 'true'))
      expect(winglog.settingsSetGsx).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }))

      await user.click(card.getByRole('switch'))
      await waitFor(() => expect(card.getByRole('switch')).toHaveAttribute('aria-checked', 'false'))
      expect(winglog.settingsSetGsx).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }))
    })

    it('browses for a receipts folder and saves the chosen path', async () => {
      const winglog = setWinglog({ gsxBrowseFolder: vi.fn().mockResolvedValue('C:\\GSX\\Receipts') })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      await user.click(await screen.findByRole('button', { name: 'Browse…' }))

      expect(await screen.findByDisplayValue('C:\\GSX\\Receipts')).toBeInTheDocument()
      expect(winglog.settingsSetGsx).toHaveBeenCalledWith(
        expect.objectContaining({ folderPath: 'C:\\GSX\\Receipts' })
      )
    })

    it('leaves the folder path untouched when the browse dialog is cancelled', async () => {
      const winglog = setWinglog({ gsxBrowseFolder: vi.fn().mockResolvedValue(null) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      await user.click(await screen.findByRole('button', { name: 'Browse…' }))

      expect(screen.getByPlaceholderText('Not set')).toHaveValue('')
      expect(winglog.settingsSetGsx).not.toHaveBeenCalled()
    })

    it('changes the display currency', async () => {
      const winglog = setWinglog()
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      await screen.findByText('GSX Remote Control')
      const currency = screen
        .getAllByRole('combobox')
        .find((c) => c.getAttribute('aria-label') !== 'Settings page')
      await user.click(currency as HTMLElement)
      await user.click(await screen.findByRole('option', { name: /GBP/ }))

      expect(winglog.settingsSetGsx).toHaveBeenCalledWith(expect.objectContaining({ displayCurrency: 'GBP' }))
    })
  })

  describe('GSX Remote Control', () => {
    function findCard(): Promise<HTMLElement> {
      return screen
        .findByText('GSX Remote Control')
        .then((el) => el.closest('[data-slot="card"]') as HTMLElement)
    }

    it('toggles enabled on and off, persisting each change', async () => {
      const winglog = setWinglog({
        settingsGetGsxRemote: vi.fn().mockResolvedValue(makeGsxRemote({ enabled: false }))
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      const card = within(await findCard())
      const toggle = await card.findByRole('switch')

      await user.click(toggle)
      await waitFor(() => expect(card.getByRole('switch')).toHaveAttribute('aria-checked', 'true'))
      expect(winglog.settingsSetGsxRemote).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }))

      await user.click(card.getByRole('switch'))
      await waitFor(() => expect(card.getByRole('switch')).toHaveAttribute('aria-checked', 'false'))
      expect(winglog.settingsSetGsxRemote).toHaveBeenLastCalledWith(
        expect.objectContaining({ enabled: false })
      )
    })

    it('saves a host change', async () => {
      const winglog = setWinglog({
        settingsGetGsxRemote: vi.fn().mockResolvedValue(makeGsxRemote({ host: 'localhost' }))
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      const card = within(await findCard())

      const hostInput = await card.findByDisplayValue('localhost')
      await user.clear(hostInput)
      await user.type(hostInput, '192.168.1.50')
      hostInput.blur()

      await waitFor(() =>
        expect(winglog.settingsSetGsxRemote).toHaveBeenLastCalledWith(
          expect.objectContaining({ host: '192.168.1.50' })
        )
      )
    })

    it('saves a valid port on blur', async () => {
      const winglog = setWinglog({
        settingsGetGsxRemote: vi.fn().mockResolvedValue(makeGsxRemote({ port: null }))
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      const card = within(await findCard())

      const portInput = card.getByPlaceholderText('8744')
      await user.type(portInput, '8091')
      portInput.blur()

      await waitFor(() =>
        expect(winglog.settingsSetGsxRemote).toHaveBeenCalledWith(expect.objectContaining({ port: 8091 }))
      )
    })

    it('does not save an out-of-range port', async () => {
      const winglog = setWinglog({
        settingsGetGsxRemote: vi.fn().mockResolvedValue(makeGsxRemote({ port: null }))
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      const card = within(await findCard())

      const portInput = card.getByPlaceholderText('8744')
      await user.type(portInput, '99999')
      portInput.blur()

      await waitFor(() => expect(portInput).toHaveValue(99999))
      expect(winglog.settingsSetGsxRemote).not.toHaveBeenCalled()
    })

    it('shows a status badge only while enabled, reflecting the live connection state', async () => {
      setWinglog({
        settingsGetGsxRemote: vi.fn().mockResolvedValue(makeGsxRemote({ enabled: true, port: 8744 })),
        gsxRemoteGetStatus: vi.fn().mockResolvedValue(makeGsxRemoteStatus({ state: 'connected' }))
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      const card = within(await findCard())

      expect(await card.findByText('Connected')).toBeInTheDocument()
    })

    it('hides the status badge while disabled', async () => {
      setWinglog({ settingsGetGsxRemote: vi.fn().mockResolvedValue(makeGsxRemote({ enabled: false })) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      const card = within(await findCard())

      expect(card.queryByText('Connected')).not.toBeInTheDocument()
      expect(card.queryByText('Disconnected')).not.toBeInTheDocument()
    })

    it('updates the status badge from a live onGsxRemoteStatus push', async () => {
      let pushStatus: (status: GsxRemoteConnectionStatus) => void = () => {}
      setWinglog({
        settingsGetGsxRemote: vi.fn().mockResolvedValue(makeGsxRemote({ enabled: true, port: 8744 })),
        gsxRemoteGetStatus: vi.fn().mockResolvedValue(makeGsxRemoteStatus({ state: 'connecting' })),
        onGsxRemoteStatus: vi.fn((listener: (status: GsxRemoteConnectionStatus) => void) => {
          pushStatus = listener
          return () => {}
        })
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'GSX' }))
      const card = within(await findCard())
      await card.findByText('Connecting…')

      pushStatus(makeGsxRemoteStatus({ state: 'connected' }))

      expect(await card.findByText('Connected')).toBeInTheDocument()
    })
  })

  describe('Map language', () => {
    it('offers every language, marks the current one, and reports a change', async () => {
      const onMapLanguageChange = vi.fn()
      const user = userEvent.setup()
      renderSettings({ mapLanguage: 'en', onMapLanguageChange })

      await user.click(await screen.findByRole('combobox', { name: 'Map language' }))
      const list = within(await screen.findByRole('listbox'))
      for (const label of ['English', 'Local', 'Deutsch', 'Español', 'Français', 'Italiano', 'Русский']) {
        expect(list.getByRole('option', { name: label })).toBeInTheDocument()
      }
      await user.click(list.getByRole('option', { name: 'Deutsch' }))
      expect(onMapLanguageChange).toHaveBeenCalledWith('de')
    })
  })

  describe('App language', () => {
    it('offers every language plus System, marks the current one, and reports a change', async () => {
      const onAppLanguageChange = vi.fn()
      const user = userEvent.setup()
      renderSettings({ appLanguage: 'system', onAppLanguageChange })

      await user.click(await screen.findByRole('combobox', { name: 'App language' }))
      const list = within(await screen.findByRole('listbox'))
      for (const label of [
        'System',
        'English',
        'Deutsch',
        'Español',
        'Français',
        'Italiano',
        'Русский',
        '简体中文',
        '繁體中文（台灣）',
        '繁體中文（香港）',
        '日本語',
        '한국어',
        'Nederlands (Nederland)',
        'Nederlands (België)',
        'Português (Brasil)',
        'Українська'
      ]) {
        expect(list.getByRole('option', { name: label })).toBeInTheDocument()
      }
      await user.click(list.getByRole('option', { name: 'Deutsch' }))
      expect(onAppLanguageChange).toHaveBeenCalledWith('de')
    })
  })

  describe('Data import/export', () => {
    it('imports a fleet with no skipped rows', async () => {
      setWinglog({ aircraftImport: vi.fn().mockResolvedValue({ imported: 4, skipped: [] }) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Import' }))[0])
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Imported 4 aircraft.'))
    })

    it('imports a fleet with skipped rows and shows the summary toast', async () => {
      setWinglog({
        aircraftImport: vi
          .fn()
          .mockResolvedValue({ imported: 2, skipped: [{ registration: 'G-DUP', reason: 'already exists' }] })
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      const importButton = (await screen.findAllByRole('button', { name: 'Import' }))[0]
      await user.click(importButton)

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith('Imported 2 aircraft. Skipped 1: G-DUP (already exists)')
      )
    })

    it('does nothing when the import-fleet dialog is cancelled', async () => {
      setWinglog({ aircraftImport: vi.fn().mockResolvedValue(null) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Import' }))[0])
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('shows an error toast when the fleet import throws', async () => {
      setWinglog({ aircraftImport: vi.fn().mockRejectedValue(new Error('disk full')) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Import' }))[0])
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('disk full'))
    })

    it('shows an error toast with the stringified value when the fleet import throws a non-Error', async () => {
      setWinglog({ aircraftImport: vi.fn().mockRejectedValue('boom') })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Import' }))[0])
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('boom'))
    })

    it('exports the fleet', async () => {
      setWinglog({ aircraftExport: vi.fn().mockResolvedValue(true) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Export' }))[0])
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Fleet exported.'))
    })

    it('does not toast when the export dialog is cancelled', async () => {
      setWinglog({ aircraftExport: vi.fn().mockResolvedValue(false) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Export' }))[0])
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('shows an error toast when the export throws', async () => {
      setWinglog({ aircraftExport: vi.fn().mockRejectedValue(new Error('permission denied')) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Export' }))[0])
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('permission denied'))
    })

    it('shows an error toast with the stringified value when the export throws a non-Error', async () => {
      setWinglog({ aircraftExport: vi.fn().mockRejectedValue('boom') })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Export' }))[0])
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('boom'))
    })

    it('defaults to JSON for Fleet and CSV for Logbook, and passes the chosen format through', async () => {
      const winglog = setWinglog({
        aircraftImport: vi.fn().mockResolvedValue(null),
        aircraftExport: vi.fn().mockResolvedValue(true)
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      const fleet = within(await screen.findByRole('region', { name: 'Fleet data' }))

      await user.click(fleet.getByRole('button', { name: 'Import' }))
      await waitFor(() => expect(winglog.aircraftImport).toHaveBeenLastCalledWith('json'))

      await user.click(fleet.getByRole('button', { name: 'CSV' }))
      await user.click(fleet.getByRole('button', { name: 'Import' }))
      await waitFor(() => expect(winglog.aircraftImport).toHaveBeenLastCalledWith('csv'))
      await user.click(fleet.getByRole('button', { name: 'Export' }))
      await waitFor(() => expect(winglog.aircraftExport).toHaveBeenLastCalledWith('csv'))
    })

    it('routes a Logbook import to the CSV or JSON channel by the chosen format', async () => {
      const winglog = setWinglog({
        logbookImportCsv: vi.fn().mockResolvedValue({ imported: 1, aircraftCreated: 0, skipped: [] }),
        logbookImportJson: vi.fn().mockResolvedValue({ imported: 2, aircraftCreated: 0, skipped: [] })
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      const logbook = within(await screen.findByRole('region', { name: 'Logbook data' }))

      await user.click(logbook.getByRole('button', { name: 'Import' }))
      await waitFor(() => expect(winglog.logbookImportCsv).toHaveBeenCalledTimes(1))
      expect(winglog.logbookImportJson).not.toHaveBeenCalled()

      await user.click(logbook.getByRole('button', { name: 'JSON' }))
      await user.click(logbook.getByRole('button', { name: 'Import' }))
      await waitFor(() => expect(winglog.logbookImportJson).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('Imported 2 flights.'))
    })

    it('exports the logbook in the chosen format, toasting only when a file was saved', async () => {
      const winglog = setWinglog({
        logbookExport: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      const logbook = within(await screen.findByRole('region', { name: 'Logbook data' }))

      await user.click(logbook.getByRole('button', { name: 'Export' }))
      await waitFor(() => expect(winglog.logbookExport).toHaveBeenLastCalledWith('csv'))
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Logbook exported.'))

      vi.mocked(toast.success).mockClear()
      await user.click(logbook.getByRole('button', { name: 'JSON' }))
      await user.click(logbook.getByRole('button', { name: 'Export' }))
      await waitFor(() => expect(winglog.logbookExport).toHaveBeenLastCalledWith('json'))
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('shows a toast when a logbook export fails', async () => {
      setWinglog({ logbookExport: vi.fn().mockRejectedValue(new Error('disk full')) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      const logbook = within(await screen.findByRole('region', { name: 'Logbook data' }))
      await user.click(logbook.getByRole('button', { name: 'Export' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('disk full'))
    })

    it('imports a logbook CSV, including newly created aircraft and skips, and shows the summary toast', async () => {
      setWinglog({
        logbookImportCsv: vi.fn().mockResolvedValue({
          imported: 3,
          aircraftCreated: 1,
          skipped: [{ label: 'BA100 2026-01-01', reason: 'duplicate' }]
        })
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Import' }))[1])

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          'Imported 3 flights (added 1 aircraft to your fleet). Skipped 1: BA100 2026-01-01 (duplicate)'
        )
      )
    })

    it('imports a logbook CSV with a single flight and no skips or new aircraft', async () => {
      setWinglog({
        logbookImportCsv: vi.fn().mockResolvedValue({ imported: 1, aircraftCreated: 0, skipped: [] })
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Import' }))[1])
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Imported 1 flight.'))
    })

    it('does nothing when the import-logbook dialog is cancelled', async () => {
      setWinglog({ logbookImportCsv: vi.fn().mockResolvedValue(null) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Import' }))[1])
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('shows an error toast when the logbook import throws', async () => {
      setWinglog({ logbookImportCsv: vi.fn().mockRejectedValue(new Error('bad csv')) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Import' }))[1])
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('bad csv'))
    })

    it('shows an error toast with the stringified value when the logbook import throws a non-Error', async () => {
      setWinglog({ logbookImportCsv: vi.fn().mockRejectedValue('boom') })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click((await screen.findAllByRole('button', { name: 'Import' }))[1])
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('boom'))
    })
  })

  describe('Cloud sync', () => {
    it('doesn\'t restate that it\'s off by default alongside "until you log in"', async () => {
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      expect(await screen.findByText(/Nothing leaves this device until you log in/)).toBeInTheDocument()
      expect(screen.queryByText(/off by default/i)).not.toBeInTheDocument()
    })

    it('logs in with the trimmed email and password', async () => {
      const winglog = setWinglog({
        authLogin: vi.fn().mockResolvedValue(makeSyncStatus({ loggedIn: true, email: 'pilot@example.com' }))
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.type(screen.getByLabelText('Email'), '  pilot@example.com  ')
      await user.type(screen.getByLabelText('Password'), 'hunter2hunter2')
      // Scoped to the form's own submit button — the mode toggle above it is also labelled
      // "Log in".
      const form = screen.getByLabelText('Email').closest('form') as HTMLFormElement
      await user.click(within(form).getByRole('button', { name: 'Log in' }))

      expect(winglog.authLogin).toHaveBeenCalledWith('pilot@example.com', 'hunter2hunter2')
      expect(await screen.findByText('pilot@example.com')).toBeInTheDocument()
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Logged in.'))
    })

    it('shows an error toast when login fails', async () => {
      setWinglog({ authLogin: vi.fn().mockRejectedValue(new Error('invalid credentials')) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.type(screen.getByLabelText('Email'), 'pilot@example.com')
      await user.type(screen.getByLabelText('Password'), 'hunter2hunter2')
      const form = screen.getByLabelText('Email').closest('form') as HTMLFormElement
      await user.click(within(form).getByRole('button', { name: 'Log in' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('invalid credentials'))
    })

    it('shows an error toast with the stringified value when login fails with a non-Error', async () => {
      setWinglog({ authLogin: vi.fn().mockRejectedValue('boom') })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.type(screen.getByLabelText('Email'), 'pilot@example.com')
      await user.type(screen.getByLabelText('Password'), 'hunter2hunter2')
      const form = screen.getByLabelText('Email').closest('form') as HTMLFormElement
      await user.click(within(form).getByRole('button', { name: 'Log in' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('boom'))
    })

    it('switches to signup mode, showing the invite code field, and signs up', async () => {
      const winglog = setWinglog({
        authSignup: vi.fn().mockResolvedValue(makeSyncStatus({ loggedIn: true, email: 'new@example.com' }))
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      const modes = screen.getByRole('group', { name: 'Cloud sync' })
      expect(within(modes).getByRole('button', { name: 'Log in' })).toHaveAttribute('aria-pressed', 'true')
      await user.click(screen.getByRole('button', { name: 'Sign up' }))

      expect(within(modes).getByRole('button', { name: 'Sign up' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText('At least 12 characters.')).toBeInTheDocument()
      await user.type(screen.getByLabelText('Email'), 'new@example.com')
      await user.type(screen.getByLabelText('Password'), 'twelvecharspw')
      await user.type(screen.getByLabelText('Invite code'), 'invite-123')
      // Scoped to the form's own submit button — the mode toggle above it is also labelled
      // "Sign up" once this mode is active.
      const form = screen.getByLabelText('Email').closest('form') as HTMLFormElement
      await user.click(within(form).getByRole('button', { name: 'Sign up' }))

      expect(winglog.authSignup).toHaveBeenCalledWith('new@example.com', 'twelvecharspw', 'invite-123')
      expect(await screen.findByText('new@example.com')).toBeInTheDocument()
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Account created and logged in.'))
    })

    it('switches back to login mode, hiding the invite code field again', async () => {
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click(screen.getByRole('button', { name: 'Sign up' }))
      expect(screen.getByText('At least 12 characters.')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Log in' }))
      expect(screen.queryByLabelText('Invite code')).not.toBeInTheDocument()
      expect(screen.queryByText('At least 12 characters.')).not.toBeInTheDocument()
    })

    it('shows an error toast when signup fails', async () => {
      setWinglog({ authSignup: vi.fn().mockRejectedValue(new Error('invite code invalid')) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click(screen.getByRole('button', { name: 'Sign up' }))
      await user.type(screen.getByLabelText('Email'), 'new@example.com')
      await user.type(screen.getByLabelText('Password'), 'twelvecharspw')
      await user.type(screen.getByLabelText('Invite code'), 'wrong')
      const form = screen.getByLabelText('Email').closest('form') as HTMLFormElement
      await user.click(within(form).getByRole('button', { name: 'Sign up' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('invite code invalid'))
    })

    it('shows an error toast with the stringified value when signup fails with a non-Error', async () => {
      setWinglog({ authSignup: vi.fn().mockRejectedValue('boom') })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click(screen.getByRole('button', { name: 'Sign up' }))
      await user.type(screen.getByLabelText('Email'), 'new@example.com')
      await user.type(screen.getByLabelText('Password'), 'twelvecharspw')
      await user.type(screen.getByLabelText('Invite code'), 'wrong')
      const form = screen.getByLabelText('Email').closest('form') as HTMLFormElement
      await user.click(within(form).getByRole('button', { name: 'Sign up' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('boom'))
    })

    it('shows "Never synced yet" when logged in with no prior sync', async () => {
      setWinglog({
        syncStatus: vi.fn().mockResolvedValue(makeSyncStatus({ loggedIn: true, email: 'pilot@example.com' }))
      })
      renderSettings()
      const dataTab = screen.getByRole('tab', { name: 'Import and export' })
      await userEvent.setup().click(dataTab)
      expect(await screen.findByText('Never synced yet.')).toBeInTheDocument()
    })

    it('shows the last-synced time and any last error, and runs a manual sync', async () => {
      const winglog = setWinglog({
        syncStatus: vi.fn().mockResolvedValue(
          makeSyncStatus({
            loggedIn: true,
            email: 'pilot@example.com',
            lastSyncedAt: '2026-09-13T12:00:00.000Z',
            lastError: 'network unreachable'
          })
        )
      })
      let resolveSync: (status: SyncStatus) => void = () => {}
      winglog.syncNow = vi.fn(() => new Promise<SyncStatus>((resolve) => (resolveSync = resolve)))
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))

      expect(await screen.findByText('network unreachable')).toBeInTheDocument()
      expect(screen.getByText(/Last synced/)).toBeInTheDocument()

      const syncClick = user.click(screen.getByRole('button', { name: 'Sync now' }))
      await screen.findByText('Syncing…')
      resolveSync(makeSyncStatus({ loggedIn: true, email: 'pilot@example.com', lastError: null }))
      await syncClick

      await waitFor(() => expect(screen.queryByText('network unreachable')).not.toBeInTheDocument())
      expect(winglog.syncNow).toHaveBeenCalled()
    })

    it('shows an error toast when a manual sync itself reports a lastError', async () => {
      setWinglog({
        syncStatus: vi.fn().mockResolvedValue(makeSyncStatus({ loggedIn: true, email: 'pilot@example.com' })),
        syncNow: vi.fn().mockResolvedValue(makeSyncStatus({ loggedIn: true, lastError: 'sync failed' }))
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click(await screen.findByRole('button', { name: 'Sync now' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('sync failed'))
    })

    it('logs out', async () => {
      const winglog = setWinglog({
        syncStatus: vi.fn().mockResolvedValue(makeSyncStatus({ loggedIn: true, email: 'pilot@example.com' })),
        authLogout: vi.fn().mockResolvedValue(makeSyncStatus())
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click(await screen.findByRole('button', { name: 'Log out' }))
      expect(winglog.authLogout).toHaveBeenCalled()
      expect(await screen.findByLabelText('Email')).toBeInTheDocument()
    })

    describe('a forgotten password', () => {
      it('emails a code, then takes the code and a new password, and leaves the address ready to log in', async () => {
        const winglog = setWinglog({
          authForgotPassword: vi.fn().mockResolvedValue(undefined),
          authResetPassword: vi.fn().mockResolvedValue(makeSyncStatus())
        })
        const user = userEvent.setup()
        renderSettings()
        await user.click(screen.getByRole('tab', { name: 'Import and export' }))
        await user.click(await screen.findByRole('button', { name: 'Forgot password?' }))
        const email = screen.getAllByLabelText('Email').at(-1) as HTMLElement
        await user.type(email, 'pilot@example.com')
        await user.click(screen.getByRole('button', { name: 'Email me a code' }))
        expect(winglog.authForgotPassword).toHaveBeenCalledWith('pilot@example.com')
        expect(await screen.findByRole('status')).toHaveTextContent('a code is on its way')
        await user.type(screen.getByLabelText('Code from the email'), 'ABCD-2345')
        await user.type(screen.getByLabelText('New password'), 'a brand new password')
        await user.click(screen.getByRole('button', { name: 'Set new password' }))
        expect(winglog.authResetPassword).toHaveBeenCalledWith(
          'pilot@example.com',
          'ABCD-2345',
          'a brand new password'
        )
        expect(toast.success).toHaveBeenCalledWith('Password changed. Log in with it.')
        expect(await screen.findByRole('button', { name: 'Forgot password?' })).toBeInTheDocument()
        expect(screen.getByLabelText('Email')).toHaveValue('pilot@example.com')
      })

      it('says reset is not available yet when the service answers not found, and stays on the first step', async () => {
        setWinglog({ authForgotPassword: vi.fn().mockRejectedValue(new Error('not found')) })
        const user = userEvent.setup()
        renderSettings()
        await user.click(screen.getByRole('tab', { name: 'Import and export' }))
        await user.click(await screen.findByRole('button', { name: 'Forgot password?' }))
        await user.type(screen.getAllByLabelText('Email').at(-1) as HTMLElement, 'pilot@example.com')
        await user.click(screen.getByRole('button', { name: 'Email me a code' }))
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Password reset isn’t available yet.'))
        expect(screen.getByRole('button', { name: 'Email me a code' })).toBeInTheDocument()
      })

      it('shows the service’s message for a wrong code, keeps the form, and can be cancelled', async () => {
        setWinglog({
          authForgotPassword: vi.fn().mockResolvedValue(undefined),
          authResetPassword: vi.fn().mockRejectedValue(new Error('invalid or expired code'))
        })
        const user = userEvent.setup()
        renderSettings()
        await user.click(screen.getByRole('tab', { name: 'Import and export' }))
        await user.click(await screen.findByRole('button', { name: 'Forgot password?' }))
        await user.type(screen.getAllByLabelText('Email').at(-1) as HTMLElement, 'pilot@example.com')
        await user.click(screen.getByRole('button', { name: 'Email me a code' }))
        await user.type(await screen.findByLabelText('Code from the email'), 'WRONG234')
        await user.type(screen.getByLabelText('New password'), 'a brand new password')
        await user.click(screen.getByRole('button', { name: 'Set new password' }))
        await waitFor(() => expect(toast.error).toHaveBeenCalled())
        expect(screen.getByLabelText('Code from the email')).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(screen.getByRole('button', { name: 'Forgot password?' })).toBeInTheDocument()
      })

      it('is only offered on the log-in side, not when signing up', async () => {
        setWinglog({})
        const user = userEvent.setup()
        renderSettings()
        await user.click(screen.getByRole('tab', { name: 'Import and export' }))
        await user.click(await screen.findByRole('button', { name: 'Sign up' }))
        expect(screen.queryByRole('button', { name: 'Forgot password?' })).not.toBeInTheDocument()
      })
    })

    it('deletes the account after asking for the password again, and signs out', async () => {
      const winglog = setWinglog({
        syncStatus: vi.fn().mockResolvedValue(makeSyncStatus({ loggedIn: true, email: 'pilot@example.com' })),
        authDeleteAccount: vi.fn().mockResolvedValue(makeSyncStatus())
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click(await screen.findByRole('button', { name: 'Delete my account' }))
      const confirm = screen.getByRole('button', { name: 'Delete account permanently' })
      expect(confirm).toBeDisabled()
      await user.type(screen.getByLabelText('Password'), 'the right password')
      await user.click(confirm)
      expect(winglog.authDeleteAccount).toHaveBeenCalledWith('the right password')
      expect(await screen.findByLabelText('Email')).toBeInTheDocument()
      expect(toast.success).toHaveBeenCalledWith('Account deleted.')
    })

    it('keeps the account and shows the error when the password is refused, and lets the user cancel', async () => {
      const winglog = setWinglog({
        syncStatus: vi.fn().mockResolvedValue(makeSyncStatus({ loggedIn: true, email: 'pilot@example.com' })),
        authDeleteAccount: vi.fn().mockRejectedValue(new Error('invalid email or password'))
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'Import and export' }))
      await user.click(await screen.findByRole('button', { name: 'Delete my account' }))
      await user.type(screen.getByLabelText('Password'), 'wrong password')
      await user.click(screen.getByRole('button', { name: 'Delete account permanently' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      expect(winglog.authDeleteAccount).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.getByRole('button', { name: 'Delete my account' })).toBeInTheDocument()
    })
  })

  describe('About', () => {
    it('shows the app version once loaded', async () => {
      setWinglog({ appGetVersion: vi.fn().mockResolvedValue({ version: '9.9.9', commit: null }) })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'About and updates' }))
      expect(await screen.findByText('WingLog v9.9.9')).toBeInTheDocument()
    })

    it("shows a numbered dev build's label, and the commit it was built from", async () => {
      setWinglog({
        appGetVersion: vi.fn().mockResolvedValue({ version: '2.0.0.d3', commit: 'abc1234' })
      })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'About and updates' }))
      expect(await screen.findByText('WingLog v2.0.0.d3')).toBeInTheDocument()
      expect(screen.getByText('abc1234')).toBeInTheDocument()
    })

    it('says WingLog is for simulation only and names every third party it is not affiliated with (2026-10-02)', async () => {
      setWinglog()
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'About and updates' }))
      expect(
        await screen.findByText(
          /For flight simulation use only\. WingLog must never be used for real-world navigation/
        )
      ).toBeInTheDocument()
      const disclaimer = screen.getByText(/is not affiliated with/)
      for (const party of [
        'Microsoft Corporation',
        'Asobo Studio',
        'Skirmish Mode Games (BeyondATC)',
        'FSDreamTeam (GSX)',
        'Navigraph (SimBrief)',
        'OpenFreeMap'
      ]) {
        expect(disclaimer).toHaveTextContent(party)
      }
    })

    it('opens the bundled manual, and says so when this build has none', async () => {
      const appOpenManual = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      setWinglog({ appOpenManual })
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'About and updates' }))
      await user.click(await screen.findByRole('button', { name: 'Manual (PDF)' }))
      expect(appOpenManual).toHaveBeenCalledTimes(1)
      expect(toast.error).not.toHaveBeenCalled()
      await user.click(screen.getByRole('button', { name: 'Manual (PDF)' }))
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith("The manual isn't included in this build.")
      )
    })

    it('opens the GitHub repo through the app link', async () => {
      const winglog = setWinglog()
      const user = userEvent.setup()
      renderSettings()
      await user.click(screen.getByRole('tab', { name: 'About and updates' }))
      await user.click(await screen.findByText('github.com/Catalyst4K/WingLog'))
      expect(winglog.appOpenGithub).toHaveBeenCalled()
    })
  })
})
