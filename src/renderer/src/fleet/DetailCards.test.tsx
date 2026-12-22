import { act, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { WingLogApi } from '@shared/ipc'
import '../i18n'
import { AircraftFlightsCard } from './DetailCards'

it('reads an aircraft’s flights again when another computer changes the data', async () => {
  let change: () => void = () => {}
  const fleetListFlights = vi.fn().mockResolvedValue([])
  window.winglog = {
    fleetListFlights,
    onDataChanged: (listener: () => void) => {
      change = listener
      return () => {}
    }
  } as unknown as WingLogApi
  render(<AircraftFlightsCard aircraftId={4} onOpenFlight={vi.fn()} />)
  await screen.findByRole('region')
  await waitFor(() => expect(fleetListFlights).toHaveBeenCalledTimes(1))
  act(change)
  await waitFor(() => expect(fleetListFlights).toHaveBeenCalledTimes(2))
})
