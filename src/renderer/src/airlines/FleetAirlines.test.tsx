import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Airline, WingLogApi } from '@shared/ipc'
import '../i18n'
import { FleetAirlines, type FleetPage } from './FleetAirlines'

const first = { id: 7, name: 'Replay Atlantic', icao: 'RPA', iata: 'R7', logo: null } as Airline
const second = { id: 8, name: 'Kestrel', icao: 'KES', iata: 'K3', logo: null } as Airline

function setup(api: Partial<WingLogApi> = {}, reload = vi.fn().mockResolvedValue(undefined)) {
  window.winglog = {
    fleetAirlineCodes: vi.fn().mockResolvedValue([]),
    fleetAirlineSave: vi.fn().mockResolvedValue(first),
    appLogRendererError: vi.fn().mockResolvedValue(undefined),
    ...api
  } as unknown as WingLogApi
  const select = vi.fn()
  const view = (airlines: Airline[], page: FleetPage) => (
    <FleetAirlines {...{ airlines, page, select, reload }} active={[]} editable />
  )
  return { user: userEvent.setup(), view, select, reload }
}

describe('FleetAirlines', () => {
  afterEach(() => vi.restoreAllMocks())

  it('does not reopen the editor on another airline after the one being edited has gone', async () => {
    const { user, view } = setup()
    const { rerender } = render(view([first, second], first.id))
    await user.click(screen.getByRole('button', { name: 'Edit airline' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    // A sync deletes it, then the pilot picks another.
    rerender(view([second], first.id))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    rerender(view([second], second.id))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes the sheet once saved, even when reading the fleet again fails, so Save cannot make it twice', async () => {
    const { user, view, select } = setup({}, vi.fn().mockRejectedValue(new Error('busy')))
    render(view([first], first.id))
    await user.click(screen.getByRole('button', { name: 'Edit airline' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(select).toHaveBeenCalledWith(first.id)
  })

  it('shows a refusal without the word Error in front', async () => {
    const { user, view } = setup({ fleetAirlineSave: vi.fn().mockRejectedValue(new Error('Not that code')) })
    render(view([first], first.id))
    await user.click(screen.getByRole('button', { name: 'Edit airline' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Not that code$/)
  })
})
