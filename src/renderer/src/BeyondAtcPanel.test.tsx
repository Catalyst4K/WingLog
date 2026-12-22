import { describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type {
  BeyondAtcConnectionStatus,
  BeyondAtcSettings,
  BeyondAtcState,
  BeyondAtcTranscriptEntry,
  WingLogApi
} from '@shared/ipc'
import { BeyondAtcPanel, PENDING_ACTION_TIMEOUT_MS } from './BeyondAtcPanel'
import { CapabilitiesContext } from './app/capabilities-context'

function makeSettings(overrides: Partial<BeyondAtcSettings> = {}): BeyondAtcSettings {
  return { enabled: true, host: 'localhost', ...overrides }
}

function makeStatus(overrides: Partial<BeyondAtcConnectionStatus> = {}): BeyondAtcConnectionStatus {
  return { state: 'connected', lastError: null, ...overrides }
}

function makeState(overrides: Partial<BeyondAtcState> = {}): BeyondAtcState {
  return {
    facility: null,
    com2: null,
    callsign: null,
    commsState: null,
    progress: null,
    actions: [],
    autoTune: null,
    autoRespond: null,
    frequencies: [],
    infoBoxes: [],
    infoBoxesAt: null,
    clearanceAnsweredAt: null,
    assignedGate: null,
    ...overrides
  }
}

function withWinglog(overrides: Partial<WingLogApi> = {}): void {
  window.winglog = {
    settingsGetBeyondAtc: vi.fn().mockResolvedValue(makeSettings()),
    beyondAtcGetStatus: vi.fn().mockResolvedValue(makeStatus()),
    onBeyondAtcStatus: vi.fn().mockReturnValue(() => {}),
    beyondAtcGetState: vi.fn().mockResolvedValue(makeState()),
    onBeyondAtcState: vi.fn().mockReturnValue(() => {}),
    beyondAtcGetTranscript: vi.fn().mockResolvedValue([]),
    onBeyondAtcTranscript: vi.fn().mockReturnValue(() => {}),
    beyondAtcSetAction: vi.fn().mockResolvedValue(undefined),
    beyondAtcSetFrequency: vi.fn().mockResolvedValue(undefined),
    beyondAtcSetFrequencyCom2: vi.fn().mockResolvedValue(undefined),
    beyondAtcSetAutoTune: vi.fn().mockResolvedValue(undefined),
    beyondAtcSetAutoRespond: vi.fn().mockResolvedValue(undefined),
    beyondAtcGetStepClimb: vi.fn().mockResolvedValue({
      enabled: false,
      nextStep: null,
      pendingAltitudeFt: null,
      waitingForClimbFt: null,
      pastTopOfDescent: false,
      last: null
    }),
    onBeyondAtcStepClimb: vi.fn(() => () => {}),
    beyondAtcGetArrival: vi.fn().mockResolvedValue(null),
    getPlannedRoute: vi.fn().mockResolvedValue(null),
    onPlannedRoute: vi.fn(() => () => {}),
    onBeyondAtcArrival: vi.fn(() => () => {}),
    beyondAtcSetStepClimb: vi.fn().mockResolvedValue(undefined),
    ...overrides
  } as unknown as WingLogApi
}

describe('BeyondAtcPanel when the sim PC is away', () => {
  /** A client's link to the sim PC in a given state, with a way to change it as the main process would. */
  function show(
    state: string,
    read: () => Promise<BeyondAtcSettings>,
    paired = true
  ): (next: string) => void {
    let push: (status: unknown) => void = () => {}
    withWinglog({
      settingsGetBeyondAtc: vi.fn(read),
      hostLinkGetStatus: vi.fn().mockResolvedValue({ state, paired }),
      onHostLinkStatus: vi.fn((listener: (status: unknown) => void) => {
        push = listener
        return () => {}
      })
    } as unknown as Partial<WingLogApi>)
    render(
      <CapabilitiesContext.Provider value={{ runMode: 'client', canHostSim: false, multiDevice: true }}>
        <BeyondAtcPanel />
      </CapabilitiesContext.Provider>
    )
    return (next) => push({ state: next, paired })
  }
  const off = async (): Promise<BeyondAtcSettings> => makeSettings({ enabled: false })

  it('says it is off only when the connected sim PC says so', async () => {
    show('connected', off)
    expect(await screen.findByText(/BeyondATC integration is off/)).toBeInTheDocument()
  })

  it('says the sim PC can’t be reached, not that it is off', async () => {
    show('offline', off)
    expect(await screen.findByText(/Can’t reach the sim PC/)).toBeInTheDocument()
    expect(screen.queryByText(/BeyondATC integration is off/)).not.toBeInTheDocument()
  })

  it('says none is paired', async () => {
    show('unpaired', off, false)
    expect(await screen.findByText(/No sim PC is paired/)).toBeInTheDocument()
  })

  it('reads the setting again once the link is back', async () => {
    let on = false
    const push = show('offline', async () => makeSettings({ enabled: on }))
    expect(await screen.findByText(/Can’t reach the sim PC/)).toBeInTheDocument()
    on = true
    act(() => push('connected'))
    await waitFor(() => expect(screen.queryByText(/Can’t reach the sim PC/)).not.toBeInTheDocument())
    expect(screen.queryByText(/BeyondATC integration is off/)).not.toBeInTheDocument()
  })
})

describe('BeyondAtcPanel on a phone (compact)', () => {
  it('keeps the radios in their panel, with the frequency in a box and the station beside it, as on the PC', async () => {
    withWinglog({
      beyondAtcGetState: vi.fn().mockResolvedValue(
        makeState({
          facility: { name: 'Singapore Delivery', frequency: '118.850' },
          autoTune: true,
          autoRespond: false
        })
      )
    })
    render(<BeyondAtcPanel compact />)
    expect(await screen.findByRole('textbox', { name: 'COM1 frequency' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Radios…' })).not.toBeInTheDocument()
    // The three switches sit behind one Automation row, which says how they are set.
    expect(screen.queryByRole('switch', { name: 'Auto-tune' })).not.toBeInTheDocument()
    const automation = screen.getByRole('button', { name: /Automation/ })
    expect(automation).toHaveAttribute('aria-expanded', 'false')
    expect(automation).toHaveTextContent('Auto-tune on · Auto-respond off · Auto step climb off')
    await userEvent.click(automation)
    expect(screen.getByRole('switch', { name: 'Auto-tune' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Auto-respond' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Auto step climb' })).toBeInTheDocument()
  })

  it('keeps everything else in one column that scrolls with the page: instruction, actions and the transcript', async () => {
    withWinglog({
      beyondAtcGetState: vi.fn().mockResolvedValue(makeState({ actions: ['Request Taxi'] })),
      beyondAtcGetTranscript: vi.fn().mockResolvedValue([{ speaker: 'atc', text: 'Cleared to land.' }])
    })
    render(<BeyondAtcPanel compact />)
    expect(await screen.findByRole('button', { name: 'Request Taxi' })).toBeInTheDocument()
    expect(await screen.findAllByText('Cleared to land.')).not.toHaveLength(0)
    expect(screen.getByText('Transcript')).toBeInTheDocument()
  })
})

describe('BeyondAtcPanel', () => {
  it('puts the airline’s logo beside the callsign when the flight’s aircraft is in the fleet', async () => {
    withWinglog({
      beyondAtcGetState: vi
        .fn()
        .mockResolvedValue(
          makeState({ callsign: { full: 'Singapore 830 Super', shortForm: 'Singapore 830' } })
        ),
      getPlannedRoute: vi.fn().mockResolvedValue({ flightId: 7, revision: 1, waypoints: [], selection: {} }),
      flightList: vi.fn().mockResolvedValue([{ id: 7, aircraftId: 3 }]),
      aircraftList: vi.fn().mockResolvedValue([{ id: 3, operatorIata: 'SQ' }])
    })
    const { container } = render(<BeyondAtcPanel />)
    const heading = await screen.findByRole('heading', { name: 'Singapore 830 Super' })
    await waitFor(() =>
      expect(heading.parentElement?.querySelector('img')).toHaveAttribute(
        'src',
        expect.stringContaining('SQ')
      )
    )
    expect(container.querySelectorAll('img')).toHaveLength(1)
  })

  it('shows a not-configured message when BeyondATC integration is off', async () => {
    withWinglog({ settingsGetBeyondAtc: vi.fn().mockResolvedValue(makeSettings({ enabled: false })) })
    render(<BeyondAtcPanel />)

    expect(await screen.findByText(/BeyondATC integration is off/)).toBeInTheDocument()
  })

  it('shows a connecting message while not yet connected', async () => {
    withWinglog({ beyondAtcGetStatus: vi.fn().mockResolvedValue(makeStatus({ state: 'connecting' })) })
    render(<BeyondAtcPanel />)

    expect(await screen.findByText('Connecting to BeyondATC…')).toBeInTheDocument()
  })

  it('shows a disconnected message once connected has been lost', async () => {
    withWinglog({ beyondAtcGetStatus: vi.fn().mockResolvedValue(makeStatus({ state: 'disconnected' })) })
    render(<BeyondAtcPanel />)

    expect(await screen.findByText('Not connected to BeyondATC.')).toBeInTheDocument()
  })

  it('shows a persistent connected message even with nothing else to display (real gap found live, 2026-09-28)', async () => {
    withWinglog()
    render(<BeyondAtcPanel />)

    expect(await screen.findByText('Connected to BeyondATC.')).toBeInTheDocument()
  })

  it('renders the tuned facility, callsign and progress once connected', async () => {
    withWinglog({
      beyondAtcGetState: vi.fn().mockResolvedValue(
        makeState({
          facility: { name: 'Brisbane Delivery', frequency: '118.850' },
          callsign: { full: 'Cathay 116 Heavy', shortForm: 'CPA116' },
          progress: { from: 'YBBN', to: 'YSSY', pct: 12 }
        })
      )
    })
    render(<BeyondAtcPanel />)

    expect(await screen.findByText('Cathay 116 Heavy')).toBeInTheDocument()
    expect(
      within(screen.getByRole('group', { name: 'Radios' })).getByText('Brisbane Delivery')
    ).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'COM1 frequency' })).toHaveValue('118.850')
    expect(screen.getByText('YBBN → YSSY · 12%')).toBeInTheDocument()
  })

  it('renders the transcript, tagged by speaker', async () => {
    const transcript: BeyondAtcTranscriptEntry[] = [
      { speaker: 'player', text: 'Cathay 116 Heavy, radio check.', ts: 1 },
      { speaker: 'atc', text: 'Cathay 116 Heavy, readability 5.', ts: 2 }
    ]
    withWinglog({ beyondAtcGetTranscript: vi.fn().mockResolvedValue(transcript) })
    render(<BeyondAtcPanel />)

    expect(await screen.findByText('Cathay 116 Heavy, radio check.')).toBeInTheDocument()
    // Twice: in the transcript, and as the Latest instruction card's full text.
    expect(screen.getAllByText('Cathay 116 Heavy, readability 5.')).toHaveLength(2)
    expect(screen.getByText('You')).toBeInTheDocument()
    expect(screen.getByText('ATC')).toBeInTheDocument()
  })

  /** Renders the panel with one transcript entry and a list whose scroll position the test controls. */
  async function renderWithScrollableList() {
    const first: BeyondAtcTranscriptEntry[] = [
      { speaker: 'player', text: 'Cathay 116 Heavy, radio check.', ts: 1 }
    ]
    let pushTranscript: (entries: BeyondAtcTranscriptEntry[]) => void = () => {}
    withWinglog({
      beyondAtcGetTranscript: vi.fn().mockResolvedValue(first),
      onBeyondAtcTranscript: vi.fn().mockImplementation((cb) => {
        pushTranscript = cb
        return () => {}
      })
    })
    render(<BeyondAtcPanel />)
    const line = await screen.findByText('Cathay 116 Heavy, radio check.')
    const list = line.closest('ul') as HTMLUListElement
    // jsdom does no layout: a list 100 px tall holding 400 px, with a scroll position the test owns.
    let top = 300
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => 400 })
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => 100 })
    Object.defineProperty(list, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => (top = value)
    })
    return {
      list,
      first,
      scrollTop: () => top,
      scrollTo: (value: number) => {
        top = value
        fireEvent.scroll(list)
      },
      push: (entries: BeyondAtcTranscriptEntry[]) => act(() => pushTranscript(entries))
    }
  }

  it('follows the newest transcript line when the reader is at the bottom, moving only the list and never the page', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const panel = await renderWithScrollableList()
    panel.scrollTo(300)
    panel.push([...panel.first, { speaker: 'atc', text: 'Cathay 116 Heavy, readability 5.', ts: 2 }])
    await screen.findAllByText('Cathay 116 Heavy, readability 5.')
    expect(panel.scrollTop()).toBe(400)
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('leaves the transcript where the reader scrolled it when a new entry arrives', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const panel = await renderWithScrollableList()
    panel.scrollTo(50)
    panel.push([...panel.first, { speaker: 'atc', text: 'Cathay 116 Heavy, readability 5.', ts: 2 }])
    await screen.findAllByText('Cathay 116 Heavy, readability 5.')
    expect(panel.scrollTop()).toBe(50)
    expect(scrollIntoView).not.toHaveBeenCalled()
    // Back at the bottom, it follows again.
    panel.scrollTo(300)
    panel.push([
      ...panel.first,
      { speaker: 'atc', text: 'Cathay 116 Heavy, readability 5.', ts: 2 },
      { speaker: 'player', text: 'Thank you.', ts: 3 }
    ])
    await screen.findByText('Thank you.')
    expect(panel.scrollTop()).toBe(400)
  })

  it("shows the latest ATC instruction's key facts in their own card, separate from the callsign/progress strip", async () => {
    const transcript: BeyondAtcTranscriptEntry[] = [
      { speaker: 'atc', text: 'Hongkong Shuttle 250, contact Hong Kong Tower 118.2.', ts: 1000 },
      {
        speaker: 'atc',
        text: 'Hongkong Shuttle 250, Hong Kong Tower, wind 200 degrees, 7 knots, runway 25C, cleared for takeoff.',
        ts: 60_000
      }
    ]
    withWinglog({
      beyondAtcGetTranscript: vi.fn().mockResolvedValue(transcript),
      beyondAtcGetState: vi
        .fn()
        .mockResolvedValue(
          makeState({ infoBoxes: [{ title: 'Cleared for Takeoff', info: '25C' }], infoBoxesAt: 60_200 })
        )
    })
    render(<BeyondAtcPanel />)

    const card = (await screen.findByText('Latest instruction')).closest('[data-slot="card"]') as HTMLElement
    expect(await within(card).findByText('Cleared for takeoff')).toBeInTheDocument()
    expect(within(card).getByText('Hong Kong Tower')).toBeInTheDocument()
    expect(within(card).getByText('25C')).toBeInTheDocument()
    expect(within(card).getByText('200° 7 kt')).toBeInTheDocument()
    // Only the most recent instruction — the earlier handoff isn't carried over.
    expect(within(card).queryByText('Hong Kong Tower 118.2')).not.toBeInTheDocument()
  })

  it("fills the card from BeyondATC's InfoBoxes, keeping the speech-only facts (VHHH, 2026-10-05)", async () => {
    const transcript: BeyondAtcTranscriptEntry[] = [
      {
        speaker: 'atc',
        text: 'Hongkong Shuttle 250, Hong Kong Delivery, cleared to Phoenix airport via the PECA3A departure, runway 07L, climb via SID to FL140, squawk 3711.',
        ts: 10_000
      }
    ]
    withWinglog({
      beyondAtcGetTranscript: vi.fn().mockResolvedValue(transcript),
      beyondAtcGetState: vi.fn().mockResolvedValue(
        makeState({
          infoBoxes: [
            { title: 'Taxi to Runway', info: '07R' },
            { title: 'SID', info: 'PECA3A' },
            { title: 'Altitude Clearance', info: 'FL140' },
            { title: 'Squawk', info: '3711' }
          ],
          infoBoxesAt: 10_200
        })
      )
    })
    render(<BeyondAtcPanel />)

    const card = (await screen.findByText('Latest instruction')).closest('[data-slot="card"]') as HTMLElement
    // The box's runway, not the speech's.
    expect(await within(card).findByText('07R')).toBeInTheDocument()
    expect(within(card).queryByText('07L')).not.toBeInTheDocument()
    expect(within(card).getByText('PECA3A')).toBeInTheDocument()
    expect(within(card).getByText('Hong Kong Delivery')).toBeInTheDocument()
  })

  it('shows a radar vector: the turn with its heading, and the altitude (EGCC, 2026-10-18)', async () => {
    withWinglog({
      beyondAtcGetTranscript: vi.fn().mockResolvedValue([
        {
          speaker: 'atc',
          text: 'Cathay 168 Heavy, turn left, heading 140, descend to altitude 4,000.',
          ts: 1_000
        }
      ]),
      beyondAtcGetState: vi.fn().mockResolvedValue(
        makeState({
          infoBoxes: [
            { title: 'Turn Left', info: '140' },
            { title: 'Descend To Altitude', info: '4,000' }
          ],
          infoBoxesAt: 7_000
        })
      )
    })
    render(<BeyondAtcPanel />)

    const card = (await screen.findByText('Latest instruction')).closest('[data-slot="card"]') as HTMLElement
    expect(await within(card).findByText('Turn left')).toBeInTheDocument()
    expect(within(card).getByText('140°')).toBeInTheDocument()
    expect(within(card).getByText('Descend')).toBeInTheDocument()
    expect(within(card).getByText('4,000')).toBeInTheDocument()
  })

  describe("ATC's arrival clearance in the latest-instruction header (flight 229, EGLL, 2026-10-05)", () => {
    const LATER_LINE: BeyondAtcTranscriptEntry[] = [
      { speaker: 'atc', text: 'Koreanair 443 Heavy, cleared LOGA2H arrival, runway 27R.', ts: 1 },
      { speaker: 'atc', text: 'Koreanair 443 Heavy, report ready for descent.', ts: 2 }
    ]

    async function headerOf(): Promise<HTMLElement> {
      const card = (await screen.findByText('Latest instruction')).closest(
        '[data-slot="card"]'
      ) as HTMLElement
      return card.querySelector('[data-slot="card-header"]') as HTMLElement
    }

    it('keeps STAR and runway in the header while later instructions still show in the body', async () => {
      withWinglog({
        beyondAtcGetTranscript: vi.fn().mockResolvedValue(LATER_LINE),
        beyondAtcGetArrival: vi.fn().mockResolvedValue({
          starIdent: 'LOGA2H',
          runway: '27R',
          approachIdent: null,
          approachTransition: null
        })
      })
      render(<BeyondAtcPanel />)

      const header = await headerOf()
      expect(await within(header).findByText('LOGA2H')).toBeInTheDocument()
      expect(within(header).getByText('27R')).toBeInTheDocument()
      expect(within(header).getByText('STAR', { exact: false })).toBeInTheDocument()
      // The body is still the latest line, not the STAR clearance.
      const card = header.closest('[data-slot="card"]') as HTMLElement
      expect(
        within(card).getAllByText('Koreanair 443 Heavy, report ready for descent.').length
      ).toBeGreaterThan(0)
    })

    it('switches to approach and transition once those are given', async () => {
      let push: ((c: unknown) => void) | undefined
      withWinglog({
        beyondAtcGetTranscript: vi.fn().mockResolvedValue(LATER_LINE),
        beyondAtcGetArrival: vi.fn().mockResolvedValue({
          starIdent: 'LOGA2H',
          runway: '27R',
          approachIdent: null,
          approachTransition: null
        }),
        onBeyondAtcArrival: vi.fn((l) => {
          push = l as (c: unknown) => void
          return () => {}
        })
      })
      render(<BeyondAtcPanel />)
      const header = await headerOf()
      await within(header).findByText('LOGA2H')

      act(() =>
        push?.({ starIdent: 'LOGA2H', runway: '27R', approachIdent: 'ILS 27R', approachTransition: 'LAM' })
      )

      expect(await within(header).findByText('ILS 27R')).toBeInTheDocument()
      expect(within(header).getByText('LAM')).toBeInTheDocument()
      expect(within(header).queryByText('LOGA2H')).not.toBeInTheDocument()
    })

    it('shows nothing extra before any arrival clearance, or after touchdown clears it', async () => {
      withWinglog({ beyondAtcGetTranscript: vi.fn().mockResolvedValue(LATER_LINE) })
      render(<BeyondAtcPanel />)
      const header = await headerOf()
      expect(within(header).queryByTestId('arrival-clearance')).not.toBeInTheDocument()
    })
  })

  describe('the plan beside what ATC cleared', () => {
    const CLEARANCE: BeyondAtcTranscriptEntry[] = [
      {
        speaker: 'atc',
        text: 'Cathay 168 Heavy, Brisbane Delivery, information A current, cleared to Hong Kong airport via the BIXAD2 departure, runway 01R, climb via SID to 10000 feet, squawk 6022.',
        ts: 1
      }
    ]
    const withPlan = (sidIdent: string | null): void =>
      withWinglog({
        beyondAtcGetTranscript: vi.fn().mockResolvedValue(CLEARANCE),
        beyondAtcGetState: vi
          .fn()
          .mockResolvedValue(makeState({ infoBoxes: [{ title: 'SID', info: 'BIXAD2' }], infoBoxesAt: 1 })),
        getPlannedRoute: vi.fn().mockResolvedValue({
          flightId: 1,
          revision: 1,
          waypoints: [],
          selection: {
            departureRunway: null,
            sidIdent,
            sidTransition: null,
            starIdent: null,
            starTransition: null,
            approachIdent: null,
            approachTransition: null,
            arrivalIcao: null
          }
        })
      })

    it('says nothing when the clearance is the plan’s own, which is what was expected', async () => {
      withPlan('BIXAD2')
      render(<BeyondAtcPanel />)
      await screen.findByText('BIXAD2')
      expect(screen.queryByText(/plan/)).not.toBeInTheDocument()
    })

    it('shows the plan’s own procedure, in quiet text, when ATC cleared another', async () => {
      withPlan('BIXAD1')
      render(<BeyondAtcPanel />)
      const note = await screen.findByText('plan BIXAD1')
      expect(note).toHaveClass('text-muted-foreground')
      expect(note).not.toHaveClass('text-plan')
    })

    it('says nothing when the plan has no choice for it', async () => {
      withPlan(null)
      render(<BeyondAtcPanel />)
      await screen.findByText('BIXAD2')
      expect(screen.queryByText(/plan/)).not.toBeInTheDocument()
    })
  })

  it('keeps a real YBBN clearance (2026-10-02) on the card through "readback correct", adding the next frequency', async () => {
    const transcript: BeyondAtcTranscriptEntry[] = [
      {
        speaker: 'atc',
        text: 'Cathay 168 Heavy, Brisbane Delivery, information A current, cleared to Hong Kong airport via the BIXAD2 departure, runway 01R, climb via SID to 10000 feet, squawk 6022.',
        ts: 1
      },
      {
        speaker: 'atc',
        text: 'Cathay 168 Heavy, readback correct. Contact ground 122.25 when ready for pushback or engine start.',
        ts: 2
      }
    ]
    withWinglog({
      beyondAtcGetTranscript: vi.fn().mockResolvedValue(transcript),
      // The clearance's boxes, with the ground frequency added at the readback.
      beyondAtcGetState: vi.fn().mockResolvedValue(
        makeState({
          infoBoxes: [
            { title: 'Taxi to Runway', info: '01R' },
            { title: 'SID', info: 'BIXAD2' },
            { title: 'Altitude Clearance', info: '10000ft' },
            { title: 'Squawk', info: '6022' },
            { title: 'ATIS Current', info: 'A' },
            { title: 'Ground Frequency', info: '122.25' }
          ],
          infoBoxesAt: 2
        })
      )
    })
    render(<BeyondAtcPanel />)

    const card = (await screen.findByText('Latest instruction')).closest('[data-slot="card"]') as HTMLElement
    await within(card).findByText('BIXAD2')
    for (const value of [
      'Brisbane Delivery',
      'Hong Kong airport',
      'A',
      '01R',
      '10,000 ft',
      '6022',
      'Ground 122.25'
    ]) {
      expect(within(card).getByText(value)).toBeInTheDocument()
    }
  })

  it('shows placeholders when no status is known and ATC has said nothing yet', async () => {
    withWinglog({
      beyondAtcGetTranscript: vi
        .fn()
        .mockResolvedValue([{ speaker: 'player', text: 'Cathay 116 Heavy, radio check.', ts: 1 }])
    })
    render(<BeyondAtcPanel />)

    await screen.findByText('Cathay 116 Heavy, radio check.')
    expect(screen.getByText('No status yet.')).toBeInTheDocument()
    expect(screen.getByText('No instructions from ATC yet.')).toBeInTheDocument()
  })

  it('always shows every card — Actions, Radios and Transcript — even with nothing tuned/said yet, each with its own placeholder', async () => {
    render(<BeyondAtcPanel />)

    expect(await screen.findByText('Actions')).toBeInTheDocument()
    expect(screen.getByText('No actions available right now.')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Radios' })).toBeInTheDocument()
    expect(screen.getByText('Transcript')).toBeInTheDocument()
  })

  it('folds the automation switches in a short window, so the actions stay in view', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = (query) =>
      Object.assign(new EventTarget(), {
        media: query,
        matches: query.includes('max-height'),
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn()
      })
    try {
      render(<BeyondAtcPanel />)
      const radios = within(await screen.findByRole('group', { name: 'Radios' }))
      const automation = radios.getByRole('button', { name: /Automation/ })
      expect(radios.queryByRole('switch', { name: 'Auto step climb' })).not.toBeInTheDocument()
      await userEvent.click(automation)
      expect(await screen.findByRole('switch', { name: 'Auto step climb' })).toBeInTheDocument()
    } finally {
      cleanup()
      window.matchMedia = matchMedia
    }
  })

  it('keeps radios ahead of the action list and uses the visible station list', async () => {
    render(<BeyondAtcPanel />)

    const radios = await screen.findByRole('group', { name: 'Radios' })
    const instruction = screen.getByText('Latest instruction')
    const actions = screen.getByText('Actions')
    expect(instruction.compareDocumentPosition(radios) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(radios.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Frequencies' })).not.toBeInTheDocument()
    expect(within(radios).getByRole('textbox', { name: 'COM1 frequency' })).toBeInTheDocument()
    expect(within(radios).getByText('COM2')).toBeInTheDocument()
    expect(within(radios).getByText('Radios')).toBeInTheDocument()
  })

  it('clicking an action button calls beyondAtcSetAction with the exact label', async () => {
    const beyondAtcSetAction = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      beyondAtcGetState: vi.fn().mockResolvedValue(makeState({ actions: ['Radio Check'] })),
      beyondAtcSetAction
    })
    const user = userEvent.setup()
    render(<BeyondAtcPanel />)

    await user.click(await screen.findByRole('button', { name: 'Radio Check' }))

    expect(beyondAtcSetAction).toHaveBeenCalledWith('Radio Check')
  })

  describe('feedback after pressing an action (Callum, 2026-10-02: a press queued behind traffic looked like it did nothing)', () => {
    // Real action labels, YBBN.
    const ACTIONS = ['Request Taxi', 'Radio Check']

    function withStateListener(): { push: (state: BeyondAtcState) => void } {
      // Every subscriber hears each state, as with the real preload: the panel, and the auto-tune warning in its radios card.
      const listeners = new Set<(state: BeyondAtcState) => void>()
      withWinglog({
        beyondAtcGetState: vi.fn().mockResolvedValue(makeState({ actions: ACTIONS })),
        onBeyondAtcState: vi.fn((l: (state: BeyondAtcState) => void) => {
          listeners.add(l)
          return () => {
            listeners.delete(l)
          }
        }) as unknown as WingLogApi['onBeyondAtcState']
      })
      return { push: (state) => act(() => listeners.forEach((l) => l(state))) }
    }

    it('marks the pressed button busy straight away and says it is queued while traffic talks', async () => {
      const { push } = withStateListener()
      render(<BeyondAtcPanel />)
      fireEvent.click(await screen.findByRole('button', { name: 'Request Taxi' }))

      expect(screen.getByRole('button', { name: 'Request Taxi' })).toHaveAttribute('aria-busy', 'true')
      expect(screen.getByRole('button', { name: 'Radio Check' })).not.toHaveAttribute('aria-busy')
      expect(screen.getByRole('status')).toHaveTextContent(
        'Queued: Request Taxi. Waiting for a gap on the frequency.'
      )

      push(makeState({ actions: ACTIONS, commsState: { mode: 'traffic', text: '' } }))
      expect(screen.getByRole('status')).toHaveTextContent('Queued: Request Taxi.')
    })

    it('clears the busy state once the call is transmitted, then shows the wait for ATC', async () => {
      const { push } = withStateListener()
      render(<BeyondAtcPanel />)
      fireEvent.click(await screen.findByRole('button', { name: 'Request Taxi' }))

      push(makeState({ actions: ACTIONS, commsState: { mode: 'speaking', text: '' } }))
      expect(screen.getByRole('button', { name: 'Request Taxi' })).not.toHaveAttribute('aria-busy')
      expect(screen.getByRole('status')).toHaveTextContent('Transmitting…')

      push(makeState({ actions: ACTIONS, commsState: { mode: 'awaiting', text: '' } }))
      expect(screen.getByRole('status')).toHaveTextContent("Awaiting ATC's reply.")

      push(makeState({ actions: ACTIONS, commsState: { mode: 'ready', text: '' } }))
      expect(screen.getByRole('status')).toBeEmptyDOMElement()
    })

    it('moves the busy state to a second press, and gives up after a minute with no news', async () => {
      withStateListener()
      render(<BeyondAtcPanel />)
      const taxi = await screen.findByRole('button', { name: 'Request Taxi' })
      vi.useFakeTimers()
      try {
        fireEvent.click(taxi)
        fireEvent.click(screen.getByRole('button', { name: 'Radio Check' }))
        expect(screen.getByRole('button', { name: 'Request Taxi' })).not.toHaveAttribute('aria-busy')
        expect(screen.getByRole('button', { name: 'Radio Check' })).toHaveAttribute('aria-busy', 'true')

        act(() => vi.advanceTimersByTime(PENDING_ACTION_TIMEOUT_MS))
        expect(screen.getByRole('button', { name: 'Radio Check' })).not.toHaveAttribute('aria-busy')
        expect(screen.getByRole('status')).toBeEmptyDOMElement()
      } finally {
        vi.useRealTimers()
      }
    })

    it('says the frequency is busy for a call queued from BeyondATC itself', async () => {
      const { push } = withStateListener()
      render(<BeyondAtcPanel />)
      await screen.findByRole('button', { name: 'Request Taxi' })
      push(makeState({ actions: ACTIONS, commsState: { mode: 'queued', text: '' } }))
      expect(screen.getByRole('status')).toHaveTextContent('Waiting for a gap on the frequency.')
    })
  })

  it('clicking an AutoTune toggle calls beyondAtcSetAutoTune with the flipped value', async () => {
    const beyondAtcSetAutoTune = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      beyondAtcGetState: vi.fn().mockResolvedValue(makeState({ autoTune: true, autoRespond: false })),
      beyondAtcSetAutoTune
    })
    const user = userEvent.setup()
    render(<BeyondAtcPanel />)

    await user.click(await screen.findByRole('switch', { name: 'Auto-tune' }))

    expect(beyondAtcSetAutoTune).toHaveBeenCalledWith(false)
  })

  it('picking a frequency from the real list calls beyondAtcSetFrequency', async () => {
    const beyondAtcSetFrequency = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      beyondAtcGetState: vi.fn().mockResolvedValue(
        makeState({
          facility: { name: 'Changi UNICOM', frequency: '122.800' },
          progress: { from: 'WSSS', to: 'ZSPD', pct: 0 },
          frequencies: [
            {
              airport: 'WSSS',
              airportName: 'Changi',
              frequency: '124.050',
              name: 'SINGAPORE APPROACH',
              type: 'Approach',
              stationType: '',
              runways: '02L'
            }
          ]
        })
      ),
      beyondAtcSetFrequency
    })
    const user = userEvent.setup()
    render(<BeyondAtcPanel />)

    await user.click(await screen.findByRole('button', { name: /Singapore Approach\s+RWY 02L\s+124\.050/ }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Singapore Approach/ })).not.toHaveTextContent('124.050')
    expect(beyondAtcSetFrequency).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /COM1/ }))
    expect(beyondAtcSetFrequency).toHaveBeenCalledWith('124.050')
  })

  it('subscribes to live status/state/transcript updates and unsubscribes on unmount', async () => {
    const unsubscribeStatus = vi.fn()
    const unsubscribeState = vi.fn()
    const unsubscribeTranscript = vi.fn()
    withWinglog({
      onBeyondAtcStatus: vi.fn().mockReturnValue(unsubscribeStatus),
      onBeyondAtcState: vi.fn().mockReturnValue(unsubscribeState),
      onBeyondAtcTranscript: vi.fn().mockReturnValue(unsubscribeTranscript)
    })
    const { unmount } = render(<BeyondAtcPanel />)
    // The on* subscriptions are registered synchronously inside the mount effect, before any
    // of the get* promises resolve — no need to wait for settings/state to load first.
    unmount()

    expect(unsubscribeStatus).toHaveBeenCalled()
    expect(unsubscribeState).toHaveBeenCalled()
    expect(unsubscribeTranscript).toHaveBeenCalled()
  })
})

describe('Desktop frequencies', () => {
  it('orders stations along the route and asks which radio before setting COM2', async () => {
    const set = vi.fn().mockResolvedValue(undefined)
    const frequencies = ['YSSY', 'NZAA', '', 'YBBN'].map((airport, index) => ({
      airport,
      airportName: '',
      frequency: '12' + index + '.500',
      name: airport || 'Center',
      type: airport ? 'Tower' : 'Center',
      stationType: '',
      runways: ''
    }))
    withWinglog({
      beyondAtcSetFrequencyCom2: set,
      beyondAtcGetState: vi.fn().mockResolvedValue(
        makeState({
          progress: { from: 'YBBN', to: 'YSSY', pct: 33 },
          frequencies,
          com2: { label: 'Tower', frequency: '120.5', monitor: false }
        })
      )
    })
    const user = userEvent.setup()
    render(<BeyondAtcPanel />)
    const rows = await screen.findAllByRole('button', { name: /12\d\.500/ })
    expect(rows.map((row) => row.textContent?.slice(-7))).toEqual([
      '123.500',
      '122.500',
      '120.500',
      '121.500'
    ])
    expect(rows[2]).toHaveAttribute('aria-current', 'true')
    await user.click(rows[0])
    await user.click(rows[1])
    expect(rows[0]).toHaveTextContent('123.500')
    expect(screen.getAllByRole('button', { name: 'COM1' })).toHaveLength(1)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: 'COM1' })).not.toBeInTheDocument()
    expect(set).not.toHaveBeenCalled()
    for (const row of rows) {
      const frequency = row.textContent?.slice(-7)
      await user.click(row)
      expect(row).toHaveAttribute('aria-expanded', 'true')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'COM2' }))
      expect(set).toHaveBeenLastCalledWith(frequency)
      expect(row).toHaveAttribute('aria-expanded', 'false')
    }
    expect(set).toHaveBeenCalledTimes(4)
  })
  it('allows a manual frequency without a list', async () => {
    const set = vi.fn().mockResolvedValue(undefined)
    withWinglog({ beyondAtcSetFrequency: set })
    const user = userEvent.setup()
    render(<BeyondAtcPanel />)
    await user.click(await screen.findByRole('button', { name: /Other frequency/ }))
    expect(screen.getByRole('button', { name: /COM1/ })).toBeDisabled()
    await user.type(screen.getByRole('textbox', { name: /Other frequency/ }), '124.900')
    await user.click(screen.getByRole('button', { name: /COM1/ }))
    expect(set).toHaveBeenCalledWith('124.900')
  })
})

it('shows the explicit handoff and names the station before tuning', async () => {
  const set = vi.fn().mockResolvedValue(undefined)
  withWinglog({
    beyondAtcSetFrequencyCom2: set,
    beyondAtcGetTranscript: vi
      .fn()
      .mockResolvedValue([{ speaker: 'atc', text: 'Contact Singapore Ground 124.300 when ready.', ts: 1 }])
  })
  render(<BeyondAtcPanel />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Tune' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByText('Singapore Ground')).toBeVisible()
  expect(set).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: /COM2/ }))
  expect(set).toHaveBeenCalledWith('124.300')
})

it.each([
  ['Do not contact Ground 122.25.', null],
  ['Do not contact Ground 122.25.', '122.25'],
  ['Contact Ground 124.3000.', null],
  ['Contact Ground 124.3000.', '124.3000'],
  ['Contact Ground 124,3.', null]
])('does not offer a negated or malformed handoff %s with box %s', async (text, box) => {
  withWinglog({
    beyondAtcGetTranscript: vi.fn().mockResolvedValue([{ speaker: 'atc', text, ts: 1 }]),
    beyondAtcGetState: vi
      .fn()
      .mockResolvedValue(
        makeState({ infoBoxes: box ? [{ title: 'Ground Frequency', info: box }] : [], infoBoxesAt: 2 })
      )
  })
  render(<BeyondAtcPanel />)
  await screen.findAllByText(text)
  expect(screen.queryByRole('button', { name: 'Tune' })).not.toBeInTheDocument()
})

it('offers a direct frequency handoff without a station name', async () => {
  const set = vi.fn().mockResolvedValue(undefined)
  withWinglog({
    beyondAtcSetFrequency: set,
    beyondAtcGetTranscript: vi.fn().mockResolvedValue([{ speaker: 'atc', text: 'Contact 122.25.', ts: 1 }])
  })
  render(<BeyondAtcPanel />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Tune' }))
  await user.click(screen.getByRole('button', { name: 'COM1' }))
  expect(set).toHaveBeenCalledWith('122.25')
})
