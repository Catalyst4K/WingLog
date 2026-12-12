import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { LanConnection, type LinkSocket } from '@shared/lan-connection'
import OFP from '@shared/__fixtures__/long-haul-ofp.json'
import { screenOfp } from '@shared/screen-ofp'
import { InfoPage } from './InfoPages'
import type { PcSettings } from './use-pc-settings'

/** The phone's Dispatch page for a flight with this OFP, as text. */
function dispatchPage(ofpJson: string): string {
  const socket: LinkSocket = {
    readyState: 1,
    send: () => undefined,
    close: () => undefined,
    onopen: null,
    onmessage: null,
    onclose: null
  }
  const store = { get: () => 'tok', set: () => undefined, clear: () => undefined }
  const link = new LanConnection('ws://pc/live', store, () => socket, 'iPad')
  link.start()
  const flight = { flight: { flightId: 1, depIcao: 'RKSI', arrIcao: 'EGLL', ofpJson }, trackPoints: [] }
  socket.onmessage?.({ data: JSON.stringify({ t: 'snapshot', topics: {}, flight }) } as never)
  const settings = { weightUnit: 'kg', altitudeUnit: 'hybrid', windSpeedUnit: 'kt' } as PcSettings
  const view = render(<InfoPage page="dispatch" link={link} settings={settings} />)
  const text = view.container.textContent ?? ''
  view.unmount()
  link.stop()
  return text
}

describe("the phone's Dispatch page with the OFP it is sent", () => {
  it('shows what it shows for the whole OFP', () => {
    window.winglog = {
      weatherGetMetars: vi.fn().mockResolvedValue([]),
      onlineAtisGet: vi.fn().mockResolvedValue({ network: null, airports: [] })
    } as unknown as typeof window.winglog
    const full = JSON.stringify(OFP)

    const shown = dispatchPage(screenOfp(full) as string)

    expect(shown).toBe(dispatchPage(full))
    // Not the empty page: a metric step climb, the route and the aircraft are on it.
    expect(shown).toMatch(/AGAVO\s6,600\sm/)
    expect(shown).toContain('UL746')
    expect(shown).toContain('G-TEST')
  })
})
