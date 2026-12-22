import { describe, expect, it, vi } from 'vitest'
import { EMPTY_BEYONDATC_STATE } from '@shared/beyondatc-state'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type {
  GsxRemoteConnectionStatus,
  GsxRemoteGateInfo,
  GsxRemoteMenuState,
  GsxRemotePromptState,
  GsxRemoteServiceStatus,
  GsxRemoteSettings,
  WingLogApi
} from '@shared/ipc'
import { GsxRemotePanel } from './GsxRemotePanel'
import { CapabilitiesContext } from './app/capabilities-context'

function makeSettings(overrides: Partial<GsxRemoteSettings> = {}): GsxRemoteSettings {
  return { enabled: true, host: 'localhost', port: 8744, ...overrides }
}

function makeStatus(overrides: Partial<GsxRemoteConnectionStatus> = {}): GsxRemoteConnectionStatus {
  return { state: 'connected', lastError: null, ...overrides }
}

function withWinglog(overrides: Partial<WingLogApi> = {}): void {
  window.winglog = {
    settingsGetGsxRemote: vi.fn().mockResolvedValue(makeSettings()),
    gsxRemoteGetStatus: vi.fn().mockResolvedValue(makeStatus()),
    beyondAtcGetTranscript: vi.fn().mockResolvedValue([]),
    beyondAtcGetState: vi.fn().mockResolvedValue(EMPTY_BEYONDATC_STATE),
    onBeyondAtcState: vi.fn(() => () => {}),
    onBeyondAtcTranscript: vi.fn(() => () => {}),
    onGsxRemoteStatus: vi.fn().mockReturnValue(() => {}),
    gsxRemoteGetServices: vi.fn().mockResolvedValue([]),
    onGsxRemoteServices: vi.fn().mockReturnValue(() => {}),
    gsxRemoteGetGateInfo: vi.fn().mockResolvedValue(null),
    onGsxRemoteGate: vi.fn().mockReturnValue(() => {}),
    gsxRemoteGetMenu: vi.fn().mockResolvedValue({
      menuShown: false,
      title: '',
      header: '',
      subtitle: '',
      entries: [],
      icons: [],
      disabled: [],
      layout: ''
    }),
    onGsxRemoteMenu: vi.fn().mockReturnValue(() => {}),
    gsxRemoteGetPrompt: vi.fn().mockResolvedValue(null),
    onGsxRemotePrompt: vi.fn().mockReturnValue(() => {}),
    gsxRemoteGetCommandBar: vi
      .fn()
      .mockResolvedValue({ commands: [], simbrief: null, simbriefIconUri: null }),
    onGsxRemoteCommandBar: vi.fn().mockReturnValue(() => {}),
    gsxRemotePickMenu: vi.fn().mockResolvedValue(undefined),
    gsxRemoteSearch: vi.fn().mockResolvedValue(undefined),
    gsxRemoteToggleMenu: vi.fn().mockResolvedValue(undefined),
    gsxRemoteSubmitPrompt: vi.fn().mockResolvedValue(undefined),
    gsxRemoteCancelPrompt: vi.fn().mockResolvedValue(undefined),
    gsxRemoteRunCommand: vi.fn().mockResolvedValue(undefined),
    gsxRoutineGet: vi.fn().mockResolvedValue(null),
    onGsxRoutine: vi.fn().mockReturnValue(() => {}),
    gsxRoutinesList: vi.fn().mockResolvedValue([]),
    ...overrides
  } as unknown as WingLogApi
}

/** Matches a progress line: the span holding the whole text, with the target (in the mono face) inside it. */
function progressLine(text: string) {
  return (_content: string, element: Element | null): boolean =>
    element?.tagName === 'SPAN' &&
    element.textContent === text &&
    element.querySelector(':scope > .font-mono') !== null
}

/** A client's link to the sim PC in a given state, with a way to change it as the main process would. */
function clientLink(state: string, paired = true) {
  let push: (status: unknown) => void = () => {}
  const status = { state, paired }
  return {
    push: (next: string) => push({ ...status, state: next }),
    api: {
      hostLinkGetStatus: vi.fn().mockResolvedValue(status),
      onHostLinkStatus: vi.fn((listener: (status: unknown) => void) => {
        push = listener
        return () => {}
      })
    }
  }
}

const CLIENT = { runMode: 'client', canHostSim: false, multiDevice: true } as const

describe('GsxRemotePanel on a client', () => {
  const routine = { id: 'departure', name: 'Departure', stages: [], builtIn: 'departure' }

  it('lists this computer’s own routines (synced with the sim PC) and offers the routine editor, as on the host', async () => {
    withWinglog({
      gsxRoutinesList: vi.fn().mockResolvedValue([routine]),
      ...clientLink('connected').api
    } as Partial<WingLogApi>)
    render(
      <CapabilitiesContext.Provider value={{ runMode: 'client', canHostSim: false, multiDevice: true }}>
        <GsxRemotePanel />
      </CapabilitiesContext.Provider>
    )
    expect(await screen.findByRole('button', { name: 'Departure' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New routine' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
  })

  it('offers no editor on a phone, which has no routines of its own', async () => {
    withWinglog({ gsxRoutinesList: vi.fn().mockResolvedValue([routine]) } as Partial<WingLogApi>)
    render(<GsxRemotePanel canEditRoutines={false} />)
    expect(await screen.findByRole('button', { name: 'Departure' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New routine' })).not.toBeInTheDocument()
  })

  it('offers the editor on the host', async () => {
    withWinglog({ gsxRoutinesList: vi.fn().mockResolvedValue([routine]) } as Partial<WingLogApi>)
    render(<GsxRemotePanel />)
    expect(await screen.findByRole('button', { name: 'New routine' })).toBeInTheDocument()
  })
})

describe('GsxRemotePanel', () => {
  it('shows a not-configured message when GSX Remote is disabled', async () => {
    withWinglog({ settingsGetGsxRemote: vi.fn().mockResolvedValue(makeSettings({ enabled: false })) })
    render(<GsxRemotePanel />)

    expect(await screen.findByText(/GSX Remote Control is off/)).toBeInTheDocument()
  })

  it('shows a not-configured message when enabled but no port is set', async () => {
    withWinglog({
      settingsGetGsxRemote: vi.fn().mockResolvedValue(makeSettings({ enabled: true, port: null }))
    })
    render(<GsxRemotePanel />)

    expect(await screen.findByText(/GSX Remote Control is off/)).toBeInTheDocument()
  })

  it('shows a connecting message while not yet connected', async () => {
    withWinglog({ gsxRemoteGetStatus: vi.fn().mockResolvedValue(makeStatus({ state: 'connecting' })) })
    render(<GsxRemotePanel />)

    expect(await screen.findByText('Connecting to GSX…')).toBeInTheDocument()
  })

  it('shows the closed-menu header once connected with no menu open', async () => {
    withWinglog()
    render(<GsxRemotePanel />)

    expect(await screen.findByText('GSX Menu')).toBeInTheDocument()
    expect(screen.queryByText('Tap to open')).not.toBeInTheDocument()
  })

  it('clicking the header calls gsxRemoteToggleMenu', async () => {
    const gsxRemoteToggleMenu = vi.fn().mockResolvedValue(undefined)
    withWinglog({ gsxRemoteToggleMenu })
    const user = userEvent.setup()
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    await user.click(screen.getByRole('button', { name: /GSX Menu/ }))

    expect(gsxRemoteToggleMenu).toHaveBeenCalled()
  })

  it('does not render entries while menuShown is false, even with stale entries present', async () => {
    let menuListener: (menu: GsxRemoteMenuState) => void = () => {}
    withWinglog({
      onGsxRemoteMenu: vi.fn((listener) => {
        menuListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    menuListener({
      menuShown: false,
      searchActive: false,
      searchSession: 0,
      title: 'Ground Services',
      header: '',
      subtitle: '',
      entries: ['Request Refueling', 'Request Catering'],
      icons: ['', ''],
      disabled: [false, false],
      layout: 't9'
    })

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Request Refueling' })).not.toBeInTheDocument()
    )
    expect(screen.getByText('GSX Menu')).toBeInTheDocument()
  })

  it('renders the live menu generically and picks an entry by index', async () => {
    let servicesListener: (services: GsxRemoteServiceStatus[]) => void = () => {}
    let menuListener: (menu: GsxRemoteMenuState) => void = () => {}
    const gsxRemotePickMenu = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      gsxRemotePickMenu,
      onGsxRemoteServices: vi.fn((listener) => {
        servicesListener = listener
        return () => {}
      }),
      onGsxRemoteMenu: vi.fn((listener) => {
        menuListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    menuListener({
      menuShown: true,
      searchActive: false,
      searchSession: 0,
      title: 'Ground Services',
      header: '',
      subtitle: '',
      entries: ['Request Refueling', 'Request Catering'],
      icons: ['', ''],
      disabled: [false, true],
      layout: 't9'
    })
    servicesListener([])

    const refuel = await screen.findByRole('button', { name: 'Request Refueling' })
    expect(refuel).toBeEnabled()
    const catering = screen.getByRole('button', { name: 'Request Catering' })
    expect(catering).toBeDisabled()

    const user = userEvent.setup()
    await user.click(refuel)
    expect(gsxRemotePickMenu).toHaveBeenCalledWith(0)
  })

  it('offers the gate BeyondATC assigned before ATC has said it (EGLL, flight 229, 2026-10-05)', async () => {
    // Real: gate 411 was in BeyondATC's InfoBoxes from 12:17; ATC only said it at 12:24. Main
    // keeps it as assignedGate.
    let menuListener: (menu: GsxRemoteMenuState) => void = () => {}
    const gsxRemoteSearch = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      gsxRemoteSearch,
      beyondAtcGetState: vi.fn().mockResolvedValue({
        ...EMPTY_BEYONDATC_STATE,
        infoBoxes: [
          { title: 'Taxi to Gate', info: 'Gate 411' },
          { title: 'Taxi Via 1', info: 'E' }
        ],
        assignedGate: '411'
      }),
      onGsxRemoteMenu: vi.fn((listener) => {
        menuListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')
    act(() =>
      menuListener({
        menuShown: true,
        searchActive: true,
        searchSession: 1,
        title: 'Type a gate, terminal or number',
        header: '',
        subtitle: '',
        entries: ['Back'],
        icons: [''],
        disabled: [false],
        layout: ''
      })
    )

    const suggestion = await screen.findByRole('button', { name: 'Stand 411 (from ATC)' })
    await userEvent.setup().click(suggestion)
    expect(gsxRemoteSearch).toHaveBeenLastCalledWith('411')
  })

  it("offers BeyondATC's assigned stand in the gate search, typed in only when clicked (stand-positions.md)", async () => {
    let menuListener: (menu: GsxRemoteMenuState) => void = () => {}
    const gsxRemoteSearch = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      gsxRemoteSearch,
      // VHHH's stand N32, as main keeps it from the boxes.
      beyondAtcGetState: vi.fn().mockResolvedValue({ ...EMPTY_BEYONDATC_STATE, assignedGate: 'N32' }),
      onGsxRemoteMenu: vi.fn((listener) => {
        menuListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')
    act(() =>
      menuListener({
        menuShown: true,
        searchActive: true,
        searchSession: 1,
        title: 'Type a gate, terminal or number',
        header: '',
        subtitle: '',
        entries: ['Back'],
        icons: [''],
        disabled: [false],
        layout: ''
      })
    )

    const suggestion = await screen.findByRole('button', { name: 'Stand N32 (from ATC)' })
    expect(gsxRemoteSearch).not.toHaveBeenCalled()
    await userEvent.setup().click(suggestion)
    expect(gsxRemoteSearch).toHaveBeenCalledWith('N32')
    expect(screen.getByRole('searchbox', { name: 'Search parking...' })).toHaveValue('N32')
  })

  it("shows GSX's gate-search box while searching, sending the whole text per keystroke", async () => {
    let menuListener: (menu: GsxRemoteMenuState) => void = () => {}
    const gsxRemotePickMenu = vi.fn().mockResolvedValue(undefined)
    const gsxRemoteSearch = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      gsxRemotePickMenu,
      gsxRemoteSearch,
      onGsxRemoteMenu: vi.fn((listener) => {
        menuListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    // Real round-11 capture shape (ZSPD): a fixed page padded with empty strings, Back last.
    const searchMenu: GsxRemoteMenuState = {
      menuShown: true,
      searchActive: true,
      searchSession: 1,
      title: 'Type a gate, terminal or number',
      header: '',
      subtitle: '',
      entries: ['Gate 73 with Safedock© - Heavy - 1x /J (too small)', '', '', 'Back'],
      icons: ['', '', '', ''],
      disabled: [false, false, false, false],
      layout: ''
    }
    act(() => menuListener(searchMenu))

    const box = await screen.findByRole('searchbox', { name: 'Search parking...' })
    const user = userEvent.setup()
    await user.type(box, '73')
    expect(gsxRemoteSearch.mock.calls).toEqual([['7'], ['73']])

    // Padding rows aren't rendered as buttons, and real rows keep their original index.
    expect(screen.queryAllByRole('button', { name: '' })).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(gsxRemotePickMenu).toHaveBeenCalledWith(3)

    // A new search session starts with an empty box; ending the search removes it.
    act(() => menuListener({ ...searchMenu, searchSession: 2 }))
    expect(screen.getByRole('searchbox', { name: 'Search parking...' })).toHaveValue('')
    act(() => menuListener({ ...searchMenu, searchActive: false }))
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  })

  it('shows service status once services arrive', async () => {
    let servicesListener: (services: GsxRemoteServiceStatus[]) => void = () => {}
    withWinglog({
      onGsxRemoteServices: vi.fn((listener) => {
        servicesListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    servicesListener([
      {
        id: 'Refueling',
        displayName: 'Refuel',
        state: 'requested',
        stateText: 'Refueling service has been requested',
        icon: 'refueling',
        canTrigger: false,
        canBypass: false,
        operator: 'World Fuel Services',
        statusText: 'on the way, ETA 24 secs',
        progressText: ''
      }
    ])

    expect(await screen.findByText('Refuel')).toBeInTheDocument()
    expect(screen.getByText(/on the way, ETA 24 secs/)).toBeInTheDocument()
    // Labelled explicitly ("Provider: X") rather than the bare name alone, so it isn't
    // mistaken for the service's own status — Callum's call after seeing an early build.
    expect(screen.getByText('Provider: World Fuel Services')).toBeInTheDocument()
  })

  it('puts a light on each service: amber while it is requested or under way', async () => {
    let servicesListener: (services: GsxRemoteServiceStatus[]) => void = () => {}
    withWinglog({
      onGsxRemoteServices: vi.fn((listener) => {
        servicesListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')
    const service = (id: string, displayName: string, state: string): GsxRemoteServiceStatus => ({
      id,
      displayName,
      state,
      stateText: '',
      icon: '',
      canTrigger: false,
      canBypass: false,
      statusText: '',
      progressText: ''
    })
    servicesListener([
      service('Refueling', 'Refuel', 'performing'),
      service('Catering', 'Catering', 'completed'),
      service('Boarding', 'Boarding', 'available')
    ])
    const lightOf = async (name: string): Promise<string | null | undefined> =>
      (await screen.findByText(name))
        .closest('li')
        ?.querySelector('[data-slot="status-light"]')
        ?.getAttribute('data-state')
    expect(await lightOf('Refuel')).toBe('amber')
    expect(await lightOf('Catering')).toBe('green')
    expect(await lightOf('Boarding')).toBe('off')
  })

  it('shows a text prompt and submits the typed answer', async () => {
    let promptListener: (prompt: GsxRemotePromptState | null) => void = () => {}
    const gsxRemoteSubmitPrompt = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      gsxRemoteSubmitPrompt,
      onGsxRemotePrompt: vi.fn((listener) => {
        promptListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    promptListener({
      kind: 'text',
      gen: 7,
      title: 'Save Location',
      description: '',
      default: '',
      maxLength: 64
    })
    const input = await screen.findByRole('textbox')
    const user = userEvent.setup()
    await user.type(input, 'Gate 12')
    await user.click(screen.getByRole('button', { name: 'OK' }))

    expect(gsxRemoteSubmitPrompt).toHaveBeenCalledWith(7, 'Gate 12')
  })

  it('cancels a text prompt', async () => {
    let promptListener: (prompt: GsxRemotePromptState | null) => void = () => {}
    const gsxRemoteCancelPrompt = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      gsxRemoteCancelPrompt,
      onGsxRemotePrompt: vi.fn((listener) => {
        promptListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    promptListener({
      kind: 'text',
      gen: 9,
      title: 'Rename',
      description: '',
      default: 'Flight 1',
      maxLength: 64
    })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))

    expect(gsxRemoteCancelPrompt).toHaveBeenCalledWith(9)
  })

  it('unsubscribes from every live channel on unmount', async () => {
    const unsubscribeStatus = vi.fn()
    const unsubscribeServices = vi.fn()
    const unsubscribeGate = vi.fn()
    const unsubscribeMenu = vi.fn()
    const unsubscribePrompt = vi.fn()
    const unsubscribeCommandBar = vi.fn()
    withWinglog({
      onGsxRemoteStatus: vi.fn().mockReturnValue(unsubscribeStatus),
      onGsxRemoteServices: vi.fn().mockReturnValue(unsubscribeServices),
      onGsxRemoteGate: vi.fn().mockReturnValue(unsubscribeGate),
      onGsxRemoteMenu: vi.fn().mockReturnValue(unsubscribeMenu),
      onGsxRemotePrompt: vi.fn().mockReturnValue(unsubscribePrompt),
      onGsxRemoteCommandBar: vi.fn().mockReturnValue(unsubscribeCommandBar)
    })
    const { unmount } = render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    unmount()

    await waitFor(() => {
      expect(unsubscribeStatus).toHaveBeenCalled()
      expect(unsubscribeServices).toHaveBeenCalled()
      expect(unsubscribeGate).toHaveBeenCalled()
      expect(unsubscribeMenu).toHaveBeenCalled()
      expect(unsubscribePrompt).toHaveBeenCalled()
      expect(unsubscribeCommandBar).toHaveBeenCalled()
    })
  })

  it('shows the gate GSX has resolved, split into a headline label and a subtitle', async () => {
    withWinglog({
      gsxRemoteGetGateInfo: vi.fn().mockResolvedValue({
        airportIcao: 'VHHH',
        airportName: 'Hong Kong Intl',
        parking: '(N) T1 North|Gate N6',
        gateProperties: ['Gate Heavy', 'jetway']
      } satisfies GsxRemoteGateInfo)
    })
    render(<GsxRemotePanel />)

    expect(await screen.findByText('Gate N6')).toBeInTheDocument()
    expect(screen.getByText('VHHH · Hong Kong Intl · (N) T1 North')).toBeInTheDocument()
    expect(screen.getByText('Gate Heavy · jetway')).not.toBeVisible()
    await userEvent.click(screen.getByText('Stand details'))
    expect(screen.getByText('Gate Heavy · jetway')).toBeVisible()
  })

  it('keeps the menu usable without scenery and places routines before services at narrow widths', async () => {
    const toggle = vi.fn().mockResolvedValue(undefined)
    const scenery = vi.fn().mockResolvedValue([])
    withWinglog({
      gsxRemoteGetGateInfo: vi.fn().mockResolvedValue({
        airportIcao: 'VHHH',
        airportName: 'Hong Kong',
        parking: 'Gate N6',
        gateProperties: []
      }),
      navdataGetStands: scenery,
      onSimTelemetry: vi.fn(() => () => {}),
      onSimTraffic: vi.fn(() => () => {}),
      gsxRemoteToggleMenu: toggle
    })
    const { container } = render(<GsxRemotePanel />)
    await waitFor(() => expect(scenery).toHaveBeenCalledWith('VHHH'))
    expect(container.querySelector('svg[viewBox="-60 -45 120 90"]')).toBeNull()
    expect(screen.getByText('Routines').closest('.order-3')).toBeInTheDocument()
    const menu = screen.getByRole('button', { name: 'GSX Menu' })
    expect(menu.closest('.order-4')).toBeInTheDocument()
    await userEvent.click(menu)
    expect(toggle).toHaveBeenCalledOnce()
  })

  it('shows no amenity badges when GSX reports none for the gate', async () => {
    withWinglog({
      gsxRemoteGetGateInfo: vi.fn().mockResolvedValue({
        airportIcao: 'VHHH',
        airportName: 'Hong Kong Intl',
        parking: '(N) T1 North|Gate N6',
        gateProperties: []
      } satisfies GsxRemoteGateInfo)
    })
    render(<GsxRemotePanel />)

    expect(await screen.findByText('Gate N6')).toBeInTheDocument()
    expect(screen.queryByText('jetway')).not.toBeInTheDocument()
  })

  it('renders nothing for the gate section before GSX has resolved one', async () => {
    withWinglog()
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    expect(screen.queryByText(/VHHH/)).not.toBeInTheDocument()
  })

  it('shows services/menu/prompt already known at mount, not just future pushes', async () => {
    // A real gap found writing this feature's Playwright test: GSX only pushes
    // services/menu/prompt on a *change*, so a panel mounting (or remounting) after GSX
    // already sent its snapshot needs its own current-value fetch, same as status/gate
    // already had — otherwise it shows nothing until the next patch happens to arrive.
    withWinglog({
      gsxRemoteGetServices: vi.fn().mockResolvedValue([
        {
          id: 'Boarding',
          displayName: 'Board',
          state: 'requested',
          stateText: '',
          icon: '',
          canTrigger: false,
          canBypass: false,
          statusText: 'Already in progress',
          progressText: ''
        }
      ]),
      gsxRemoteGetMenu: vi.fn().mockResolvedValue({
        menuShown: true,
        title: 'Already-open menu',
        header: '',
        subtitle: '',
        entries: ['Option A'],
        icons: [],
        disabled: [false],
        layout: 'list'
      }),
      gsxRemoteGetPrompt: vi.fn().mockResolvedValue({
        kind: 'text',
        gen: 5,
        title: 'Already-open prompt',
        description: '',
        default: '',
        maxLength: 64
      })
    })
    render(<GsxRemotePanel />)

    expect(await screen.findByText('Board')).toBeInTheDocument()
    expect(screen.getByText('Already in progress')).toBeInTheDocument()
    expect(screen.getByText('Already-open menu')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Option A' })).toBeInTheDocument()
    expect(screen.getByText('Already-open prompt')).toBeInTheDocument()
  })

  it('hides idle secondary services behind a "show more" toggle, keeps primary/active ones visible', async () => {
    let servicesListener: (services: GsxRemoteServiceStatus[]) => void = () => {}
    withWinglog({
      onGsxRemoteServices: vi.fn((listener) => {
        servicesListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    servicesListener([
      {
        id: 'Boarding',
        displayName: 'Board',
        state: 'requested',
        stateText: '',
        icon: '',
        canTrigger: false,
        canBypass: false,
        statusText: '',
        progressText: ''
      },
      {
        id: 'GPU',
        displayName: 'GPU',
        state: 'available',
        stateText: '',
        icon: '',
        canTrigger: true,
        canBypass: false,
        statusText: '',
        progressText: ''
      },
      {
        id: 'DeIce',
        displayName: 'De-Ice',
        state: 'performing',
        stateText: '',
        icon: '',
        canTrigger: false,
        canBypass: false,
        statusText: '',
        progressText: ''
      }
    ])

    expect(await screen.findByText('Board')).toBeInTheDocument()
    expect(screen.getByText('De-Ice')).toBeInTheDocument() // active secondary service, shown directly
    // Idle secondary service: present but folded inside a closed <details>, not shown directly.
    expect(screen.getByText('GPU').closest('details')).not.toHaveAttribute('open')
    expect(screen.getByText('Show 1 more service')).toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(screen.getByText('Show 1 more service'))

    expect(screen.getByText('GPU').closest('details')).toHaveAttribute('open')
  })

  it("shows a service's live bill and formatted fuel progress instead of raw statusText", async () => {
    let servicesListener: (services: GsxRemoteServiceStatus[]) => void = () => {}
    withWinglog({
      onGsxRemoteServices: vi.fn((listener) => {
        servicesListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    servicesListener([
      {
        id: 'Refueling',
        displayName: 'Refuel',
        state: 'performing',
        stateText: 'Refueling service is being performed',
        icon: 'refueling',
        canTrigger: false,
        canBypass: false,
        operator: 'AFSC',
        statusText: 'pumping\nfuel 15357/81488 kg\naircraft 15606→30963 kg\nBill $24272',
        progressText: '19%',
        detail: {
          phase: 'pumping',
          fuel: { current: 15357, target: 81488, unit: 'kg', startTotal: 15606, aircraftTotal: 30963 },
          bill: 24272
        }
      }
    ])

    expect(await screen.findByText(progressLine('15,357 / 81,488 kg'))).toBeInTheDocument()
    // The target is the plan's: in the mono face, never magenta text.
    expect(screen.getByText('81,488 kg')).toHaveClass('font-mono')
    expect(screen.getByText('81,488 kg')).not.toHaveClass('text-plan')
    expect(screen.getByText(/24,272/)).toBeInTheDocument()
    expect(screen.queryByText(/pumping\\nfuel/)).not.toBeInTheDocument()
  })

  it('shows formatted boarding pax/cargo progress instead of raw statusText', async () => {
    let servicesListener: (services: GsxRemoteServiceStatus[]) => void = () => {}
    withWinglog({
      onGsxRemoteServices: vi.fn((listener) => {
        servicesListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    servicesListener([
      {
        id: 'Boarding',
        displayName: 'Board',
        state: 'requested',
        stateText: 'Boarding service has been requested',
        icon: 'boarding',
        canTrigger: false,
        canBypass: false,
        statusText: 'approaching\npax 0/344\nfront hold 0/7 ULDs (train 1 of 2, idle)',
        progressText: '344/344',
        detail: {
          phase: 'approaching',
          pax: { done: 0, total: 344 },
          cargo: [
            { hold: 'front', unit: 'ULDs', done: 0, total: 7, trip: 1, trips: 2, train: 'idle' },
            { hold: 'rear', unit: 'ULDs', done: 0, total: 6, trip: 1, trips: 2, train: 'idle' }
          ]
        }
      }
    ])

    expect(await screen.findByText(progressLine('0 / 344'))).toBeInTheDocument()
    expect(screen.getByText(progressLine('Front: 0 / 7 ULDs'))).toBeInTheDocument()
    expect(screen.getByText(progressLine('Rear: 0 / 6 ULDs'))).toBeInTheDocument()
  })

  it('shows why a service is stuck alongside its real progress, not instead of it', async () => {
    // Real capture (docs/gsx-notes.md round 11): a live Boarding session hit a
    // vehicle-pathing conflict — `detail.waitingFor` fired while `detail.pax`/`cargo` kept
    // reporting real (unmoving) counts, not empty ones. The bug this guards against: the pax
    // branch firing and silently dropping `waitingFor`, so the counts show but never explain
    // why they've stopped.
    let servicesListener: (services: GsxRemoteServiceStatus[]) => void = () => {}
    withWinglog({
      onGsxRemoteServices: vi.fn((listener) => {
        servicesListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    servicesListener([
      {
        id: 'Boarding',
        displayName: 'Board',
        state: 'performing',
        stateText: 'Boarding service is being performed',
        icon: 'boarding',
        canTrigger: false,
        canBypass: false,
        statusText: 'waiting for BaggageTrainEmptyFront to clear the way\npax 0/367',
        progressText: '0/13',
        detail: {
          phase: 'rear stairs approaching, front loader raising belt',
          waitingFor: ['BaggageTrainEmptyFront to clear the way'],
          pax: { done: 0, total: 367 }
        }
      }
    ])

    expect(await screen.findByText('Waiting: BaggageTrainEmptyFront to clear the way')).toBeInTheDocument()
    expect(screen.getByText(progressLine('0 / 367'))).toBeInTheDocument()
  })

  it('shows why a service is stuck even with no structured detail to fall back on', async () => {
    let servicesListener: (services: GsxRemoteServiceStatus[]) => void = () => {}
    withWinglog({
      onGsxRemoteServices: vi.fn((listener) => {
        servicesListener = listener
        return () => {}
      })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    servicesListener([
      {
        id: 'Departure',
        displayName: 'Pushback',
        state: 'performing',
        stateText: 'Departure service is being performed',
        icon: 'departure',
        canTrigger: false,
        canBypass: false,
        statusText: 'waiting for GroundHandlingVehicle to clear the way',
        progressText: '',
        detail: { waitingFor: ['GroundHandlingVehicle to clear the way'] }
      }
    ])

    expect(await screen.findByText('Waiting: GroundHandlingVehicle to clear the way')).toBeInTheDocument()
  })

  const COMMAND_BAR = {
    commands: [
      {
        id: 'CUSTOMIZE_AIRPORT_POSITION' as const,
        label: 'Customize Airport',
        iconUri: null,
        confirm: false
      },
      { id: 'CUSTOMIZE_AIRPLANE' as const, label: 'Customize Aircraft', iconUri: null, confirm: false },
      { id: 'RESTART_COUATL' as const, label: 'Restart Couatl', iconUri: null, confirm: true }
    ],
    simbrief: { status: 'loaded', error: '', gen: 3 },
    simbriefIconUri: null
  }

  it('renders the command bar and runs a plain command on the first tap', async () => {
    const gsxRemoteRunCommand = vi.fn().mockResolvedValue(undefined)
    withWinglog({ gsxRemoteGetCommandBar: vi.fn().mockResolvedValue(COMMAND_BAR), gsxRemoteRunCommand })
    render(<GsxRemotePanel />)
    const user = userEvent.setup()

    expect(await screen.findByText('Customize Airport')).toBeInTheDocument()
    expect(screen.getByText('Customize Aircraft')).toBeInTheDocument()

    await user.click(screen.getByText('Customize Airport'))
    expect(gsxRemoteRunCommand).toHaveBeenCalledWith('CUSTOMIZE_AIRPORT_POSITION')
  })

  it('draws the command bar as a glass panel with no 3 px ink rule', async () => {
    withWinglog({ gsxRemoteGetCommandBar: vi.fn().mockResolvedValue(COMMAND_BAR) })
    render(<GsxRemotePanel />)

    const panel = await screen.findByRole('region', { name: 'Commands' })
    expect(panel).toHaveClass('glass-panel')
    expect(panel).not.toHaveClass('border-t-[3px]', 'bg-card')
  })

  it('requires a second tap to confirm before running Restart Couatl', async () => {
    const gsxRemoteRunCommand = vi.fn().mockResolvedValue(undefined)
    withWinglog({ gsxRemoteGetCommandBar: vi.fn().mockResolvedValue(COMMAND_BAR), gsxRemoteRunCommand })
    render(<GsxRemotePanel />)
    const user = userEvent.setup()
    await screen.findByText('Restart Couatl')

    await user.click(screen.getByText('Restart Couatl'))
    expect(gsxRemoteRunCommand).not.toHaveBeenCalled()
    // GSX's own client text (menu.js), shown in place of the label while armed.
    expect(await screen.findByText('Confirm restart?')).toBeInTheDocument()

    await user.click(screen.getByText('Confirm restart?'))
    expect(gsxRemoteRunCommand).toHaveBeenCalledWith('RESTART_COUATL')
  })

  it('shows the SimBrief reload button with its real status sub-text, and an optimistic "Downloading..." until GSX bumps gen', async () => {
    let commandBarListener: (commandBar: typeof COMMAND_BAR) => void = () => {}
    const gsxRemoteRunCommand = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      gsxRemoteGetCommandBar: vi.fn().mockResolvedValue(COMMAND_BAR),
      onGsxRemoteCommandBar: vi.fn((listener) => {
        commandBarListener = listener
        return () => {}
      }),
      gsxRemoteRunCommand
    })
    render(<GsxRemotePanel />)
    const user = userEvent.setup()

    expect(await screen.findByText('Reload SimBrief')).toBeInTheDocument()
    expect(screen.getByText('Plan loaded')).toBeInTheDocument()

    await user.click(screen.getByText('Reload SimBrief'))
    expect(gsxRemoteRunCommand).toHaveBeenCalledWith('RELOAD_SIMBRIEF')
    expect(await screen.findByText('Downloading...')).toBeInTheDocument()

    // A live push with the same gen (3) doesn't clear it — only a genuinely bumped gen does,
    // mirroring menu.js's own simbriefBtn() check exactly.
    commandBarListener({ ...COMMAND_BAR, simbrief: { status: 'loaded', error: '', gen: 3 } })
    expect(screen.getByText('Downloading...')).toBeInTheDocument()

    commandBarListener({ ...COMMAND_BAR, simbrief: { status: 'loaded', error: '', gen: 4 } })
    expect(await screen.findByText('Plan loaded')).toBeInTheDocument()
  })

  it('renders nothing for the command bar when GSX has no commands or simbrief state at all', async () => {
    withWinglog({
      gsxRemoteGetCommandBar: vi
        .fn()
        .mockResolvedValue({ commands: [], simbrief: null, simbriefIconUri: null })
    })
    render(<GsxRemotePanel />)
    await screen.findByText('GSX Menu')

    expect(screen.queryByText('Restart Couatl')).not.toBeInTheDocument()
    expect(screen.queryByText('Reload SimBrief')).not.toBeInTheDocument()
  })
})

describe('GsxRemotePanel when the sim PC is away', () => {
  const show = (link: ReturnType<typeof clientLink>, settings: unknown) => {
    withWinglog({
      settingsGetGsxRemote: vi.fn().mockResolvedValue(settings),
      ...link.api
    } as Partial<WingLogApi>)
    render(
      <CapabilitiesContext.Provider value={CLIENT}>
        <GsxRemotePanel />
      </CapabilitiesContext.Provider>
    )
  }

  it('says it is off only when the connected sim PC says so', async () => {
    show(clientLink('connected'), makeSettings({ enabled: false }))
    expect(await screen.findByText(/GSX Remote Control is off/)).toBeInTheDocument()
  })

  it('says the sim PC can’t be reached, not that it is off', async () => {
    show(clientLink('offline'), makeSettings({ enabled: false }))
    expect(await screen.findByText(/Can’t reach the sim PC/)).toBeInTheDocument()
    expect(screen.queryByText(/GSX Remote Control is off/)).not.toBeInTheDocument()
  })

  it('says none is paired', async () => {
    show(clientLink('unpaired', false), makeSettings({ enabled: false }))
    expect(await screen.findByText(/No sim PC is paired/)).toBeInTheDocument()
  })

  it('reads the setting again once the link is back', async () => {
    const link = clientLink('offline')
    const read = vi.fn().mockResolvedValue(makeSettings())
    withWinglog({ settingsGetGsxRemote: read, ...link.api } as Partial<WingLogApi>)
    render(
      <CapabilitiesContext.Provider value={CLIENT}>
        <GsxRemotePanel />
      </CapabilitiesContext.Provider>
    )
    expect(await screen.findByText(/Can’t reach the sim PC/)).toBeInTheDocument()
    act(() => link.push('connected'))
    await waitFor(() => expect(screen.queryByText(/Can’t reach the sim PC/)).not.toBeInTheDocument())
    expect(screen.queryByText(/GSX Remote Control is off/)).not.toBeInTheDocument()
  })

  it('says so when the link drops with the page open, hiding what was live', async () => {
    const link = clientLink('connected')
    show(link, makeSettings())
    expect(await screen.findByRole('button', { name: 'New routine' })).toBeInTheDocument()
    act(() => link.push('offline'))
    expect(screen.getByText(/Can’t reach the sim PC/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New routine' })).not.toBeInTheDocument()
    act(() => link.push('connected'))
    expect(screen.getByRole('button', { name: 'New routine' })).toBeInTheDocument()
  })

  it('never says off between the link returning and the sim PC answering', async () => {
    const link = clientLink('offline')
    // The read is left unanswered.
    const read = vi.fn().mockReturnValue(new Promise(() => {}))
    withWinglog({ settingsGetGsxRemote: read, ...link.api } as Partial<WingLogApi>)
    render(
      <CapabilitiesContext.Provider value={CLIENT}>
        <GsxRemotePanel />
      </CapabilitiesContext.Provider>
    )
    expect(await screen.findByText(/Can’t reach the sim PC/)).toBeInTheDocument()
    expect(read).not.toHaveBeenCalled()
    act(() => link.push('connected'))
    expect(read).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/GSX Remote Control is off/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Can’t reach the sim PC/)).not.toBeInTheDocument()
  })
})
