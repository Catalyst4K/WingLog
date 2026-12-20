import { describe, expect, it, vi, type Mock } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { NetworkAtc, NetworkTraffic, TrafficLayers } from '@shared/ipc'
import { MapControls } from './MapOverlays'

const LAYERS_OFF: TrafficLayers = {
  networkOn: false,
  simOn: false,
  simOffered: true,
  atcOn: false,
  drawNetwork: false,
  drawSim: false,
  drawAtc: false
}

/** The handlers, as spies. */
interface Spies {
  onToggleVfr: Mock<() => void>
  onToggle: Mock<() => void>
  onToggleSim: Mock<() => void>
  onToggleAtc: Mock<() => void>
  onToggleWhole: Mock<() => void>
  onToggleTaxiChart: Mock<() => void>
}

/**
 * Renders the PC map's buttons and opens Layers.
 *
 * @param options The layers, the network's traffic and ATC topics, whether the map is live, and whether the VFR overlay is on.
 * @returns The handlers.
 */
async function openLayers(
  options: {
    layers?: TrafficLayers | null
    traffic?: NetworkTraffic | null
    atc?: NetworkAtc | null
    live?: boolean
    vfrEnabled?: boolean
    whole?: boolean
  } = {}
): Promise<Spies> {
  const spies: Spies = {
    onToggleVfr: vi.fn(),
    onToggle: vi.fn(),
    onToggleSim: vi.fn(),
    onToggleAtc: vi.fn(),
    onToggleWhole: vi.fn(),
    onToggleTaxiChart: vi.fn()
  }
  render(
    <MapControls
      live={options.live ?? true}
      followEnabled
      onToggleFollow={() => {}}
      vfrEnabled={options.vfrEnabled ?? false}
      onToggleVfr={spies.onToggleVfr}
      networkTraffic={{
        layers: options.layers === undefined ? LAYERS_OFF : options.layers,
        traffic: options.traffic ?? null,
        atc: options.atc ?? null,
        onToggle: spies.onToggle,
        onToggleSim: spies.onToggleSim,
        onToggleAtc: spies.onToggleAtc,
        whole: options.whole ?? false,
        onToggleWhole: spies.onToggleWhole
      }}
      taxiChartEnabled={false}
      onToggleTaxiChart={spies.onToggleTaxiChart}
      onZoomIn={() => {}}
      onZoomOut={() => {}}
    />
  )
  await userEvent.click(screen.getByRole('button', { name: 'Layers' }))
  return spies
}

/** The names of the panel's rows, in order. */
const rowNames = (): string[] =>
  screen.getAllByRole('group').map((group) => group.getAttribute('aria-label') ?? '')

describe('the PC map’s Layers panel (board 09)', () => {
  it('keeps follow and zoom in the glass column and every layer behind one Layers button', () => {
    render(
      <MapControls
        live
        followEnabled
        onToggleFollow={() => {}}
        vfrEnabled={false}
        onToggleVfr={() => {}}
        taxiChartEnabled={false}
        onToggleTaxiChart={() => {}}
        onZoomIn={() => {}}
        onZoomOut={() => {}}
      />
    )
    const column = screen.getByTestId('map-controls')
    expect(column).toHaveClass('glass-panel')
    expect(
      within(column)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label'))
    ).toEqual(['Stop centering on aircraft', 'Layers', 'Zoom in', 'Zoom out'])
  })

  it('lists every layer with the network chosen, each with Off and On', async () => {
    await openLayers({
      layers: { ...LAYERS_OFF, networkOn: true, drawNetwork: true },
      traffic: { network: 'vatsim', state: 'shown', aircraft: [] },
      atc: { network: 'vatsim', state: 'off', areas: [], airports: [] }
    })
    expect(rowNames()).toEqual([
      'VFR overlay',
      'VATSIM traffic',
      'Whole network',
      'Sim traffic',
      'VATSIM ATC',
      'Taxi chart'
    ])
    expect(screen.getByText('Airfields, range rings, scale, recent track')).toBeInTheDocument()
    expect(screen.getByText('Off: only traffic near you')).toBeInTheDocument()
    const traffic = screen.getByRole('group', { name: 'VATSIM traffic' })
    expect(within(traffic).getByRole('button', { name: 'On' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('leaves out the network’s rows with no network, the area while its traffic is not drawn, and sim traffic when not offered', async () => {
    await openLayers({ layers: { ...LAYERS_OFF, simOffered: false } })
    expect(rowNames()).toEqual(['VFR overlay', 'Taxi chart'])
  })

  it('offers only the taxi chart on a map that is not live (a finished flight)', async () => {
    await openLayers({ live: false, traffic: { network: 'vatsim', state: 'off', aircraft: [] } })
    expect(rowNames()).toEqual(['Taxi chart'])
  })

  it('sends a layer’s switch when the other side is chosen, and nothing when the chosen side is pressed again', async () => {
    const spies = await openLayers({ traffic: { network: 'vatsim', state: 'off', aircraft: [] } })
    const traffic = screen.getByRole('group', { name: 'VATSIM traffic' })
    await userEvent.click(within(traffic).getByRole('button', { name: 'Off' }))
    expect(spies.onToggle).not.toHaveBeenCalled()
    await userEvent.click(within(traffic).getByRole('button', { name: 'On' }))
    expect(spies.onToggle).toHaveBeenCalledOnce()
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Sim traffic' })).getByRole('button', { name: 'On' })
    )
    expect(spies.onToggleSim).toHaveBeenCalledOnce()
    await userEvent.click(
      within(screen.getByRole('group', { name: 'VFR overlay' })).getByRole('button', { name: 'On' })
    )
    expect(spies.onToggleVfr).toHaveBeenCalledOnce()
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Taxi chart' })).getByRole('button', { name: 'On' })
    )
    expect(spies.onToggleTaxiChart).toHaveBeenCalledOnce()
  })

  it('can’t switch IVAO’s traffic or ATC on without a VID, says why, and reads them as off', async () => {
    await openLayers({
      layers: { ...LAYERS_OFF, networkOn: true, atcOn: true },
      traffic: { network: 'ivao', state: 'needsVid', aircraft: [] },
      atc: { network: 'ivao', state: 'needsVid', areas: [], airports: [] }
    })
    for (const name of ['IVAO traffic', 'IVAO ATC']) {
      const row = screen.getByRole('group', { name })
      expect(within(row).getByRole('button', { name: 'On' })).toBeDisabled()
      expect(within(row).getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true')
    }
    expect(screen.getByText('Enter your IVAO VID in Settings to see IVAO traffic')).toBeInTheDocument()
    expect(screen.getByText('Enter your IVAO VID in Settings to see IVAO ATC')).toBeInTheDocument()
  })

  it('switches between the whole network and nearby traffic', async () => {
    const spies = await openLayers({
      layers: { ...LAYERS_OFF, networkOn: true, drawNetwork: true },
      traffic: { network: 'vatsim', state: 'shown', aircraft: [] },
      whole: true
    })
    const whole = screen.getByRole('group', { name: 'Whole network' })
    expect(within(whole).getByRole('button', { name: 'On' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(within(whole).getByRole('button', { name: 'Off' }))
    expect(spies.onToggleWhole).toHaveBeenCalledOnce()
  })
})
