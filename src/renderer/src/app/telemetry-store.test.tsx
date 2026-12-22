import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SimTelemetry, WingLogApi } from '@shared/ipc'
import { useAirborne, useTelemetry, type TelemetryStore } from './telemetry-store'
import { useSimConnection } from './use-app-state'

describe('the telemetry store', () => {
  it('draws the app’s shell again only when airborne changes, and a reader with every sample', async () => {
    let send: (telemetry: SimTelemetry) => void = () => {}
    window.winglog = {
      getSimConnectionStatus: vi.fn().mockResolvedValue({ state: 'connected' }),
      onSimConnectionStatus: () => () => {},
      onSimTelemetry: (listener: (telemetry: SimTelemetry) => void) => {
        send = listener
        return () => {}
      }
    } as unknown as WingLogApi
    const shell = vi.fn()
    const reader = vi.fn()
    function Reader({ store }: { store: TelemetryStore }): null {
      reader(useTelemetry(store))
      return null
    }
    function Shell(): React.JSX.Element {
      const { telemetry } = useSimConnection()
      const airborne = useAirborne(telemetry)
      shell()
      return (
        <>
          <Reader store={telemetry} />
          <p>{airborne ? 'airborne' : 'ground'}</p>
        </>
      )
    }
    render(<Shell />)
    await act(async () => {})
    shell.mockClear()
    reader.mockClear()
    act(() => send({ onGround: true } as SimTelemetry))
    act(() => send({ onGround: true } as SimTelemetry))
    expect(shell).not.toHaveBeenCalled()
    expect(reader).toHaveBeenCalledTimes(2)
    act(() => send({ onGround: false } as SimTelemetry))
    expect(shell).toHaveBeenCalledTimes(1)
    expect(screen.getByText('airborne')).toBeInTheDocument()
  })
})
