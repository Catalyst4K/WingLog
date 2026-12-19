import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { AppCapabilities, HostLinkStatus, WingLogApi } from '@shared/ipc'
import { CapabilitiesContext } from './app/capabilities-context'
import { SetupDialog, type SetupDialogProps } from './SetupDialog'

function withWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  const api = {
    setupComplete: vi.fn().mockResolvedValue(undefined),
    setupGetContext: vi.fn().mockResolvedValue({
      gsxFolderFound: true,
      gsxFolderPath: 'C:\\Users\\pilot\\AppData\\Roaming\\Virtuali\\GSX\\Receipts',
      beyondAtcRunning: true
    }),
    settingsGetSimbriefUsername: vi.fn().mockResolvedValue(null),
    settingsSetSimbriefUsername: vi.fn().mockResolvedValue(undefined),
    settingsGetGsx: vi.fn().mockResolvedValue({ enabled: false, folderPath: null, displayCurrency: 'USD' }),
    settingsSetGsx: vi.fn().mockResolvedValue(undefined),
    settingsGetGsxRemote: vi.fn().mockResolvedValue({ enabled: false, host: 'localhost', port: 8744 }),
    settingsSetGsxRemote: vi.fn().mockResolvedValue(undefined),
    settingsGetBeyondAtc: vi.fn().mockResolvedValue({ enabled: false, host: 'localhost' }),
    settingsSetBeyondAtc: vi.fn().mockResolvedValue(undefined),
    settingsGetTracking: vi.fn().mockResolvedValue({ autoStart: true, autoFinish: true }),
    settingsSetTracking: vi.fn().mockResolvedValue(undefined),
    settingsGetUpdates: vi.fn().mockResolvedValue({ checkEnabled: true }),
    settingsSetUpdates: vi.fn().mockResolvedValue(undefined),
    settingsGetWindow: vi.fn().mockResolvedValue({ minimizeToTray: false, trayAvailable: true }),
    settingsSetWindow: vi.fn().mockResolvedValue(undefined),
    ...overrides
  } as unknown as WingLogApi
  window.winglog = api
  return api
}

function props(overrides: Partial<SetupDialogProps> = {}): SetupDialogProps {
  return {
    open: true,
    onClose: vi.fn(),
    weightUnit: 'kg',
    onWeightUnitChange: vi.fn(),
    altitudeUnit: 'ft',
    onAltitudeUnitChange: vi.fn(),
    windSpeedUnit: 'kt',
    onWindSpeedUnitChange: vi.fn(),
    landingDistanceUnit: 'ft',
    onLandingDistanceUnitChange: vi.fn(),
    mapLanguage: 'en',
    onMapLanguageChange: vi.fn(),
    appLanguage: 'system',
    onAppLanguageChange: vi.fn(),
    onGsxRemoteEnabledChange: vi.fn(),
    onBeyondAtcEnabledChange: vi.fn(),
    onConnect: vi.fn(),
    ...overrides
  }
}

/** A Windows PC in a multi-device build, as it first starts: the sim's host until told otherwise. */
const EITHER: AppCapabilities = { runMode: 'host', canHostSim: true, multiDevice: true }
/** A Mac, or that PC after it chose to connect. */
const CLIENT: AppCapabilities = { runMode: 'client', canHostSim: false, multiDevice: true }

function renderFor(capabilities: AppCapabilities, p: SetupDialogProps = props()): void {
  render(
    <CapabilitiesContext.Provider value={capabilities}>
      <SetupDialog {...p} />
    </CapabilitiesContext.Provider>
  )
}

/** The link as a client reports it: what the setup reads to decide whether there is still a sim PC to connect to. */
function withLink(state: HostLinkStatus['state'], address: string | null): Partial<WingLogApi> {
  return {
    hostLinkGetStatus: vi.fn().mockResolvedValue({ state, address }),
    onHostLinkStatus: vi.fn().mockReturnValue(() => undefined)
  }
}

describe('SetupDialog (first-launch-setup.md)', () => {
  it('walks through every step, saving each choice through the same calls Settings uses', async () => {
    const api = withWinglog()
    const p = props()
    const user = userEvent.setup()
    render(<SetupDialog {...p} />)

    // 1. Welcome, with the simulation-only notice.
    expect(screen.getByRole('dialog', { name: 'Welcome to WingLog' })).toBeInTheDocument()
    expect(screen.getByText(/For flight simulation use only/)).toBeInTheDocument()
    expect(screen.getByText('Step 1 of 7')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Get started' }))

    // 2. SimBrief.
    await user.type(screen.getByRole('textbox', { name: 'SimBrief username' }), ' pilot123 ')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.settingsSetSimbriefUsername).toHaveBeenCalledWith('pilot123')
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next' }))

    // 3. Language and units: App's own handlers, so the whole app follows.
    expect(screen.getByRole('dialog', { name: 'Language and units' })).toBeInTheDocument()
    await user.click(
      within(screen.getByRole('group', { name: 'Weights' })).getByRole('button', { name: 'lb' })
    )
    expect(p.onWeightUnitChange).toHaveBeenCalledWith('lb')
    await user.click(screen.getByRole('button', { name: 'Next' }))

    // 4. Add-ons: nothing switched on by itself, even with BeyondATC running.
    expect(await screen.findByText(/BeyondATC is running on this PC right now\./)).toBeInTheDocument()
    expect(screen.getByText(/GSX's receipts folder was found on this PC\./)).toBeInTheDocument()
    expect(api.settingsSetBeyondAtc).not.toHaveBeenCalled()
    await user.click(
      within(screen.getByRole('group', { name: 'BeyondATC' })).getByRole('button', { name: 'On' })
    )
    expect(api.settingsSetBeyondAtc).toHaveBeenCalledWith({ enabled: true, host: 'localhost' })
    expect(p.onBeyondAtcEnabledChange).toHaveBeenCalledWith(true)
    await user.click(
      within(screen.getByRole('group', { name: 'GSX ground services' })).getByRole('button', { name: 'On' })
    )
    expect(api.settingsSetGsx).toHaveBeenCalledWith({
      enabled: true,
      folderPath: 'C:\\Users\\pilot\\AppData\\Roaming\\Virtuali\\GSX\\Receipts',
      displayCurrency: 'USD'
    })
    await user.click(screen.getByRole('button', { name: 'Next' }))

    // 5. Tracking.
    await user.click(
      within(await screen.findByRole('group', { name: /finish/i })).getByRole('button', { name: 'Off' })
    )
    expect(api.settingsSetTracking).toHaveBeenCalledWith({ autoStart: true, autoFinish: false })
    await user.click(screen.getByRole('button', { name: 'Next' }))

    // 6. Updates.
    await user.click(
      within(await screen.findByRole('group', { name: 'Check for updates automatically' })).getByRole(
        'button',
        { name: 'Off' }
      )
    )
    expect(api.settingsSetUpdates).toHaveBeenCalledWith({ checkEnabled: false })
    await user.click(screen.getByRole('button', { name: 'Next' }))

    // 7. Done.
    expect(screen.getByRole('dialog', { name: "You're all set" })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    expect(api.setupComplete).toHaveBeenCalled()
    expect(p.onClose).toHaveBeenCalled()
  })

  it('every step can be skipped, and Back returns to the previous one', async () => {
    const api = withWinglog()
    const user = userEvent.setup()
    render(<SetupDialog {...props()} />)
    await user.click(screen.getByRole('button', { name: 'Get started' }))
    for (let i = 0; i < 5; i++) await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('dialog', { name: "You're all set" })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('dialog', { name: 'Updates' })).toBeInTheDocument()
    expect(api.settingsSetSimbriefUsername).not.toHaveBeenCalled()
    expect(api.settingsSetBeyondAtc).not.toHaveBeenCalled()
  })

  it('closing at any step counts as done', async () => {
    const api = withWinglog()
    const p = props()
    const user = userEvent.setup()
    render(<SetupDialog {...p} />)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(api.setupComplete).toHaveBeenCalled())
    expect(p.onClose).toHaveBeenCalled()
  })
})

describe('SetupDialog on two computers (multi-device.md, step 2)', () => {
  it.each([
    ['a release build', { runMode: 'host', canHostSim: true, multiDevice: false }, 7],
    ['a computer that cannot host the sim', CLIENT, 5],
    ['a PC already set to connect', { runMode: 'client', canHostSim: true, multiDevice: true }, 5]
  ] as const)('does not ask which computer this is in %s', async (_name, capabilities, total) => {
    withWinglog(withLink('unpaired', null))
    const user = userEvent.setup()
    renderFor(capabilities)
    expect(screen.getByText(`Step 1 of ${total}`)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Get started' }))
    expect(screen.getByRole('dialog', { name: 'SimBrief' })).toBeInTheDocument()
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('asks a PC that could be either, straight after the welcome, with "runs the sim" already chosen', async () => {
    const api = withWinglog({ appUseAnotherPcSimAndRestart: vi.fn() })
    const user = userEvent.setup()
    renderFor(EITHER)
    expect(screen.getByText('Step 1 of 8')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Get started' }))
    expect(screen.getByRole('dialog', { name: 'Which computer is this?' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'This PC runs the sim' })).toBeChecked()
    expect(screen.queryByRole('button', { name: 'Restart WingLog' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('dialog', { name: 'SimBrief' })).toBeInTheDocument()
    expect(api.appUseAnotherPcSimAndRestart).not.toHaveBeenCalled()
  })

  it('offers Restart WingLog in place of Next for a PC that connects, and changes nothing until it is pressed', async () => {
    const restart = vi.fn().mockResolvedValue('restarting')
    const api = withWinglog({ appUseAnotherPcSimAndRestart: restart, settingsSetRunMode: vi.fn() })
    const user = userEvent.setup()
    renderFor(EITHER)
    await user.click(screen.getByRole('button', { name: 'Get started' }))
    await user.click(screen.getByRole('radio', { name: 'This computer connects to the sim PC' }))
    expect(screen.getByText('WingLog needs to restart to connect to the sim PC.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
    expect(restart).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Restart WingLog' }))
    expect(restart).toHaveBeenCalledTimes(1)
    expect(api.settingsSetRunMode).not.toHaveBeenCalled()
    // The setup is not done: the client's own comes up after the restart.
    expect(api.setupComplete).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says why when the restart is refused because of a flight', async () => {
    withWinglog({ appUseAnotherPcSimAndRestart: vi.fn().mockResolvedValue('flight-active') })
    const user = userEvent.setup()
    renderFor(EITHER)
    await user.click(screen.getByRole('button', { name: 'Get started' }))
    await user.click(screen.getByRole('radio', { name: 'This computer connects to the sim PC' }))
    await user.click(screen.getByRole('button', { name: 'Restart WingLog' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Finish and save the flight or cancel it before restarting WingLog.'
    )
    // Back on "runs the sim" nothing needs finishing.
    await user.click(screen.getByRole('radio', { name: 'This PC runs the sim' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('leaves out the sim PC’s steps on a client, says where its fleet comes from, and ends on Connect', async () => {
    const api = withWinglog(withLink('unpaired', null))
    const p = props()
    const user = userEvent.setup()
    renderFor(CLIENT, p)
    await user.click(screen.getByRole('button', { name: 'Get started' }))
    const titles: string[] = []
    for (let i = 0; i < 3; i++) {
      titles.push(screen.getByRole('heading').textContent ?? '')
      await user.click(screen.getByRole('button', { name: 'Next' }))
    }
    expect(titles).toEqual(['SimBrief', 'Language and units', 'Updates'])
    expect(await screen.findByText(/no need to add or import them here/)).toBeInTheDocument()
    expect(api.settingsGetGsx).not.toHaveBeenCalled()
    expect(api.settingsGetTracking).not.toHaveBeenCalled()
    expect(p.onConnect).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    expect(api.setupComplete).toHaveBeenCalled()
    expect(p.onConnect).toHaveBeenCalledTimes(1)
  })

  it('does not send an already paired client to Connect when it runs the setup again', async () => {
    withWinglog(withLink('connected', '192.168.1.20:5051'))
    const p = props()
    const user = userEvent.setup()
    renderFor(CLIENT, p)
    await user.click(screen.getByRole('button', { name: 'Get started' }))
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText(/Everything here can be changed in Settings/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    expect(p.onClose).toHaveBeenCalled()
    expect(p.onConnect).not.toHaveBeenCalled()
  })

  it('does not send a client that closes the setup part way to Connect', async () => {
    withWinglog(withLink('unpaired', null))
    const p = props()
    const user = userEvent.setup()
    renderFor(CLIENT, p)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(p.onClose).toHaveBeenCalled())
    expect(p.onConnect).not.toHaveBeenCalled()
  })
})
