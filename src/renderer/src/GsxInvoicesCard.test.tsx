import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FlightInvoice, GsxNotailCandidate, GsxSettings, WingLogApi } from '@shared/ipc'
import i18n from './i18n'
import { CapabilitiesContext } from './app/capabilities-context'
import { GsxInvoicesCard } from './GsxInvoicesCard'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
import { toast } from 'sonner'

const GSX_SETTINGS_USD: GsxSettings = { enabled: true, folderPath: '/gsx', displayCurrency: 'USD' }

function invoice(overrides: Partial<FlightInvoice> = {}): FlightInvoice {
  return {
    id: 1,
    flightId: 42,
    serviceGroup: 'fuel',
    receiptId: 'r1',
    issuedUtc: '2026-09-01T12:00:00.000Z',
    icao: 'EGLL',
    tail: 'G-TEST',
    operator: null,
    totalUsd: 100,
    totalText: '$100.00',
    sourceHtmlPath: '/receipts/r1.html',
    receiptJson: '{}',
    ...overrides
  }
}

function withWinglog(overrides: Partial<WingLogApi> = {}): WingLogApi {
  const api = {
    logbookListInvoices: vi.fn().mockResolvedValue([]),
    settingsGetGsx: vi.fn().mockResolvedValue(GSX_SETTINGS_USD),
    fxGetRate: vi.fn().mockResolvedValue(null),
    gsxRescanFlight: vi.fn().mockResolvedValue({ invoices: [], notailCandidates: [] }),
    gsxAttachNotailReceipt: vi.fn().mockResolvedValue([]),
    gsxOpenReceipt: vi.fn().mockResolvedValue(undefined),
    ...overrides
  } as unknown as WingLogApi
  window.winglog = api
  return api
}

describe('GsxInvoicesCard', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('has a Rescan button on the sim PC and none on a client, whose receipts arrive by sync', async () => {
    withWinglog({})
    const { unmount } = render(<GsxInvoicesCard flightId={42} />)
    expect(await screen.findByText('Rescan')).toBeInTheDocument()
    unmount()
    render(
      <CapabilitiesContext.Provider value={{ runMode: 'client', canHostSim: false, multiDevice: true }}>
        <GsxInvoicesCard flightId={42} />
      </CapabilitiesContext.Provider>
    )
    await screen.findByText(/No GSX receipts matched/)
    expect(screen.queryByText('Rescan')).not.toBeInTheDocument()
  })

  it('renders its title and empty state in the active i18next language, not a hardcoded English string', async () => {
    await i18n.changeLanguage('de')
    withWinglog()
    render(<GsxInvoicesCard flightId={42} />)
    expect(screen.getByText('Bodendienste')).toBeInTheDocument()
    expect(await screen.findByText(/Diesem Flug wurden noch keine GSX-Belege zugeordnet/)).toBeInTheDocument()
  })

  it('shows the empty-state message when there are no invoices', async () => {
    withWinglog()
    render(<GsxInvoicesCard flightId={42} />)

    expect(await screen.findByText(/No GSX receipts matched to this flight yet/)).toBeInTheDocument()
  })

  it('loads invoices for the given flight and renders each one', async () => {
    withWinglog({
      logbookListInvoices: vi
        .fn()
        .mockResolvedValue([
          invoice({ id: 1, serviceGroup: 'catering', operator: 'Acme Catering' }),
          invoice({ id: 2, serviceGroup: 'handling', totalText: null })
        ])
    })
    render(<GsxInvoicesCard flightId={42} />)

    expect(await screen.findByText('Catering — Acme Catering')).toBeInTheDocument()
    expect(screen.getByText('Handling')).toBeInTheDocument()
    // The second invoice has no totalText, so it falls back to an em dash.
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  })

  it('shows an expand-affordance chevron on each row, next to the service label', async () => {
    withWinglog({ logbookListInvoices: vi.fn().mockResolvedValue([invoice({ serviceGroup: 'fuel' })]) })
    render(<GsxInvoicesCard flightId={42} />)

    const label = await screen.findByText('Fuel')
    const summary = label.closest('summary')
    expect(summary?.querySelector('svg')).toBeInTheDocument()
  })

  it('re-fetches when flightId changes', async () => {
    const logbookListInvoices = vi.fn().mockResolvedValue([])
    withWinglog({ logbookListInvoices })
    const { rerender } = render(<GsxInvoicesCard flightId={1} />)
    await waitFor(() => expect(logbookListInvoices).toHaveBeenCalledWith(1))

    rerender(<GsxInvoicesCard flightId={2} />)
    await waitFor(() => expect(logbookListInvoices).toHaveBeenCalledWith(2))
  })

  it('opens a receipt without toggling the disclosure open', async () => {
    const gsxOpenReceipt = vi.fn().mockResolvedValue(undefined)
    withWinglog({
      logbookListInvoices: vi.fn().mockResolvedValue([invoice({ sourceHtmlPath: '/receipts/abc.html' })]),
      gsxOpenReceipt
    })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    const button = await screen.findByText('Open receipt')
    await user.click(button)

    expect(gsxOpenReceipt).toHaveBeenCalledWith('/receipts/abc.html')
    expect(button.closest('details')).not.toHaveAttribute('open')
  })

  it('expands a row to show service info rows, items, taxes and the fx disclosure', async () => {
    const receiptJson = JSON.stringify({
      serviceInfoRows: [['Truck', 'GSX-1']],
      items: [{ description: 'Jet A-1', qty: '100 gal', unitPrice: '$5', amount: '$500' }],
      taxes: [
        { label: 'VAT', rate: '20%', amount: '$100', reason: 'EU fuel duty' },
        { label: 'Handling fee', rate: '5%', amount: '$25', reason: '' }
      ],
      fxDisclosure: "Converted at today's rate."
    })
    withWinglog({ logbookListInvoices: vi.fn().mockResolvedValue([invoice({ receiptJson })]) })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    const summary = await screen.findByText('Fuel')
    await user.click(summary)

    expect(screen.getByText('Truck')).toBeInTheDocument()
    expect(screen.getByText('GSX-1')).toBeInTheDocument()
    expect(screen.getByText('Jet A-1')).toBeInTheDocument()
    expect(screen.getByText('$500')).toBeInTheDocument()
    expect(screen.getByText(/VAT \(20%\) — EU fuel duty/)).toBeInTheDocument()
    expect(screen.getByText("Converted at today's rate.")).toBeInTheDocument()
  })

  it('renders nothing extra in the expanded detail when the receipt JSON has no detail fields', async () => {
    withWinglog({ logbookListInvoices: vi.fn().mockResolvedValue([invoice({ receiptJson: '{}' })]) })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    const summary = await screen.findByText('Fuel')
    await user.click(summary)

    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('takes a stored receipt that is just `null` as having no detail', async () => {
    withWinglog({ logbookListInvoices: vi.fn().mockResolvedValue([invoice({ receiptJson: 'null' })]) })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    await user.click(await screen.findByText('Fuel'))

    expect(screen.getByText('Fuel')).toBeInTheDocument()
  })

  it('degrades to an empty detail rather than throwing on malformed receipt JSON', async () => {
    withWinglog({ logbookListInvoices: vi.fn().mockResolvedValue([invoice({ receiptJson: 'not json' })]) })
    render(<GsxInvoicesCard flightId={42} />)

    expect(await screen.findByText('Fuel')).toBeInTheDocument()
  })

  it('shows a plain USD total when every invoice has one', async () => {
    withWinglog({
      logbookListInvoices: vi
        .fn()
        .mockResolvedValue([invoice({ id: 1, totalUsd: 100 }), invoice({ id: 2, totalUsd: 50 })])
    })
    render(<GsxInvoicesCard flightId={42} />)

    expect(await screen.findByText('Total (USD)')).toBeInTheDocument()
    // The total is on the heading's right (with the count) and on the total row.
    expect(screen.getAllByText(/150\.00/)).toHaveLength(2)
  })

  it('omits the total row entirely when no invoice has a USD total', async () => {
    withWinglog({ logbookListInvoices: vi.fn().mockResolvedValue([invoice({ totalUsd: null })]) })
    render(<GsxInvoicesCard flightId={42} />)

    await screen.findByText('Fuel')
    expect(screen.queryByText(/^Total/)).not.toBeInTheDocument()
  })

  it('converts the total using a resolved fx rate once display currency is non-USD', async () => {
    const fxGetRate = vi.fn().mockResolvedValue(0.8)
    withWinglog({
      logbookListInvoices: vi
        .fn()
        .mockResolvedValue([invoice({ totalUsd: 100, issuedUtc: '2026-09-01T00:00:00Z' })]),
      settingsGetGsx: vi.fn().mockResolvedValue({ enabled: true, folderPath: null, displayCurrency: 'GBP' }),
      fxGetRate
    })
    render(<GsxInvoicesCard flightId={42} />)

    await waitFor(() => expect(fxGetRate).toHaveBeenCalledWith('GBP', '2026-09-01'))
    const totalLabel = await screen.findByText('Total (GBP)')
    expect(totalLabel.parentElement).toHaveTextContent('£80.00')
  })

  // Regression: flight 229 (RKSI-EGLL) with display currency GBP showed each row
  // as GSX's "₩… ~$ …" text above a "Total (GBP)" line, so the rows and the total were in
  // different currencies. Real receipt values from that flight.
  it('shows each row in the display currency, matching a converted total', async () => {
    withWinglog({
      logbookListInvoices: vi.fn().mockResolvedValue([
        invoice({
          id: 1,
          serviceGroup: 'catering',
          totalText: '₩10,421,451 ~$ 7,692.30',
          totalUsd: 7692.3,
          issuedUtc: '2026-10-04T08:00:00Z'
        }),
        invoice({
          id: 2,
          serviceGroup: 'fuel',
          totalText: '₩262,062,912 ~$ 193,434.34',
          totalUsd: 193434.34,
          issuedUtc: '2026-10-04T08:10:00Z'
        }),
        invoice({
          id: 3,
          serviceGroup: 'handling',
          totalText: '₩9,778,622 ~$ 7,217.81',
          totalUsd: 7217.81,
          issuedUtc: '2026-10-04T08:20:00Z'
        })
      ]),
      settingsGetGsx: vi.fn().mockResolvedValue({ enabled: true, folderPath: null, displayCurrency: 'GBP' }),
      fxGetRate: vi.fn().mockResolvedValue(0.75)
    })
    render(<GsxInvoicesCard flightId={229} />)

    const totalLabel = await screen.findByText('Total (GBP)')
    expect(totalLabel.parentElement).toHaveTextContent('£156,258.34')
    expect(screen.getByText('₩10,421,451 ~£5,769.23')).toBeInTheDocument()
    expect(screen.getByText('₩262,062,912 ~£145,075.76')).toBeInTheDocument()
    expect(screen.getByText('₩9,778,622 ~£5,413.36')).toBeInTheDocument()
    expect(screen.queryByText(/~\$/)).not.toBeInTheDocument()
  })

  it('shows a USD-only receipt (no local half) with the converted amount after it', async () => {
    withWinglog({
      logbookListInvoices: vi
        .fn()
        .mockResolvedValue([invoice({ totalText: '$ 3,939.86', totalUsd: 3939.86 })]),
      settingsGetGsx: vi.fn().mockResolvedValue({ enabled: true, folderPath: null, displayCurrency: 'GBP' }),
      fxGetRate: vi.fn().mockResolvedValue(0.75)
    })
    render(<GsxInvoicesCard flightId={42} />)

    expect(await screen.findByText('$ 3,939.86 ~£2,954.90')).toBeInTheDocument()
  })

  it("keeps GSX's own text on every row while the total is still in USD", async () => {
    withWinglog({
      logbookListInvoices: vi
        .fn()
        .mockResolvedValue([
          invoice({ id: 1, totalText: 'HK$716.54 ~$ 91.26', totalUsd: 91.26 }),
          invoice({ id: 2, totalText: 'HK$1.00', totalUsd: null })
        ]),
      settingsGetGsx: vi.fn().mockResolvedValue({ enabled: true, folderPath: null, displayCurrency: 'GBP' }),
      fxGetRate: vi.fn().mockResolvedValue(null)
    })
    render(<GsxInvoicesCard flightId={42} />)

    await screen.findByText('Total (USD)')
    expect(screen.getByText('HK$716.54 ~$ 91.26')).toBeInTheDocument()
    expect(screen.getByText('HK$1.00')).toBeInTheDocument()
  })

  it('keeps the text of a receipt with no USD amount unchanged while the others convert', async () => {
    withWinglog({
      logbookListInvoices: vi
        .fn()
        .mockResolvedValue([
          invoice({ id: 1, totalText: 'HK$716.54 ~$ 91.26', totalUsd: 91.26 }),
          invoice({ id: 2, totalText: 'HK$1.00', totalUsd: null })
        ]),
      settingsGetGsx: vi.fn().mockResolvedValue({ enabled: true, folderPath: null, displayCurrency: 'GBP' }),
      fxGetRate: vi.fn().mockResolvedValue(0.75)
    })
    render(<GsxInvoicesCard flightId={42} />)

    expect(await screen.findByText('HK$716.54 ~£68.45')).toBeInTheDocument()
    expect(screen.getByText('HK$1.00')).toBeInTheDocument()
  })

  it('falls back to the plain USD total when the fx rate for a receipt is still missing', async () => {
    withWinglog({
      logbookListInvoices: vi.fn().mockResolvedValue([invoice({ totalUsd: 100 })]),
      settingsGetGsx: vi.fn().mockResolvedValue({ enabled: true, folderPath: null, displayCurrency: 'GBP' }),
      fxGetRate: vi.fn().mockResolvedValue(null)
    })
    render(<GsxInvoicesCard flightId={42} />)

    const totalLabel = await screen.findByText('Total (USD)')
    expect(totalLabel.parentElement).toHaveTextContent('$100.00')
  })

  it('does not re-fetch a rate it has already resolved for the same currency and date', async () => {
    const fxGetRate = vi.fn().mockResolvedValue(0.8)
    const gsxRescanFlight = vi.fn().mockResolvedValue({
      invoices: [
        invoice({ id: 1, totalUsd: 100, issuedUtc: '2026-09-01T00:00:00Z' }),
        invoice({ id: 2, totalUsd: 50, issuedUtc: '2026-09-01T06:00:00Z' })
      ],
      notailCandidates: []
    })
    withWinglog({
      logbookListInvoices: vi
        .fn()
        .mockResolvedValue([invoice({ id: 1, totalUsd: 100, issuedUtc: '2026-09-01T00:00:00Z' })]),
      settingsGetGsx: vi.fn().mockResolvedValue({ enabled: true, folderPath: null, displayCurrency: 'GBP' }),
      fxGetRate,
      gsxRescanFlight
    })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    await waitFor(() => expect(screen.getByText('Total (GBP)')).toBeInTheDocument())
    expect(fxGetRate).toHaveBeenCalledTimes(1)

    // A rescan swaps in a new invoices array with a second invoice — same UTC calendar
    // date as the first (already resolved) — so the effect must recompute `missing` as
    // empty and return early rather than re-fetching that rate.
    await user.click(screen.getByText('Rescan'))
    await waitFor(() => expect(screen.getAllByText(/120\.00/).length).toBeGreaterThan(0))
    expect(fxGetRate).toHaveBeenCalledTimes(1)
  })

  it('rescans and replaces the invoice list on success', async () => {
    const rescanned = [invoice({ id: 9, serviceGroup: 'passengerBus' })]
    let resolveRescan: (result: {
      invoices: FlightInvoice[]
      notailCandidates: GsxNotailCandidate[]
    }) => void = () => {}
    const gsxRescanFlight = vi.fn(
      () =>
        new Promise<{ invoices: FlightInvoice[]; notailCandidates: GsxNotailCandidate[] }>((resolve) => {
          resolveRescan = resolve
        })
    )
    withWinglog({ gsxRescanFlight })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    await screen.findByText(/No GSX receipts matched/)
    await user.click(screen.getByText('Rescan'))
    expect(await screen.findByText('Scanning…')).toBeInTheDocument()
    expect(screen.getByText('Scanning…').closest('button')).toBeDisabled()

    resolveRescan({ invoices: rescanned, notailCandidates: [] })

    expect(await screen.findByText('Passenger bus')).toBeInTheDocument()
    expect(gsxRescanFlight).toHaveBeenCalledWith(42)
    expect(screen.getByText('Rescan')).not.toBeDisabled()
  })

  it('shows an Error-derived message via toast when rescanning fails', async () => {
    withWinglog({ gsxRescanFlight: vi.fn().mockRejectedValue(new Error('scan blew up')) })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    await screen.findByText(/No GSX receipts matched/)
    await user.click(screen.getByText('Rescan'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('scan blew up'))
    expect(screen.getByText('Rescan')).toBeInTheDocument()
  })

  it('stringifies a non-Error rejection via toast when rescanning fails', async () => {
    withWinglog({ gsxRescanFlight: vi.fn().mockRejectedValue('nope') })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    await screen.findByText(/No GSX receipts matched/)
    await user.click(screen.getByText('Rescan'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('nope'))
  })

  it('lists NOTAIL candidates and attaches one on click', async () => {
    const candidate: GsxNotailCandidate = {
      serviceGroup: 'fuel',
      jsonPath: '/notail/1.json',
      issuedUtc: '2026-09-01T12:00:00.000Z',
      icao: 'EGLL'
    }
    const attached = [invoice({ id: 5 })]
    const gsxAttachNotailReceipt = vi.fn().mockResolvedValue(attached)
    withWinglog({
      gsxRescanFlight: vi.fn().mockResolvedValue({ invoices: [], notailCandidates: [candidate] }),
      gsxAttachNotailReceipt
    })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    await screen.findByText(/No GSX receipts matched/)
    await user.click(screen.getByText('Rescan'))
    expect(await screen.findByText(/Fuel · EGLL ·/)).toBeInTheDocument()

    await user.click(screen.getByText('Attach'))

    expect(gsxAttachNotailReceipt).toHaveBeenCalledWith(42, '/notail/1.json')
    await waitFor(() => expect(screen.queryByText(/Fuel · EGLL ·/)).not.toBeInTheDocument())
    expect(await screen.findByText('Fuel')).toBeInTheDocument()
  })

  it('shows a toast and keeps the candidate listed when attaching fails', async () => {
    const candidate: GsxNotailCandidate = {
      serviceGroup: 'handling',
      jsonPath: '/notail/2.json',
      issuedUtc: '2026-09-01T12:00:00.000Z',
      icao: 'KJFK'
    }
    withWinglog({
      gsxRescanFlight: vi.fn().mockResolvedValue({ invoices: [], notailCandidates: [candidate] }),
      gsxAttachNotailReceipt: vi.fn().mockRejectedValue(new Error('attach failed'))
    })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    await screen.findByText(/No GSX receipts matched/)
    await user.click(screen.getByText('Rescan'))
    await screen.findByText(/Handling · KJFK ·/)

    await user.click(screen.getByText('Attach'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('attach failed'))
    expect(screen.getByText(/Handling · KJFK ·/)).toBeInTheDocument()
  })

  it('stringifies a non-Error rejection via toast when attaching fails', async () => {
    const candidate: GsxNotailCandidate = {
      serviceGroup: 'catering',
      jsonPath: '/notail/3.json',
      issuedUtc: '2026-09-01T12:00:00.000Z',
      icao: 'LFPG'
    }
    withWinglog({
      gsxRescanFlight: vi.fn().mockResolvedValue({ invoices: [], notailCandidates: [candidate] }),
      gsxAttachNotailReceipt: vi.fn().mockRejectedValue('rejected')
    })
    const user = userEvent.setup()
    render(<GsxInvoicesCard flightId={42} />)

    await screen.findByText(/No GSX receipts matched/)
    await user.click(screen.getByText('Rescan'))
    await screen.findByText(/Catering · LFPG ·/)

    await user.click(screen.getByText('Attach'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('rejected'))
  })
})
