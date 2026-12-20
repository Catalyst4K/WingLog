import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetUiMemory, uiMemory } from '../ui-memory'
import { MapKey } from './MapKey'

describe('MapKey', () => {
  beforeEach(() => resetUiMemory())

  it('is closed by default, a small Key button', () => {
    render(<MapKey />)
    expect(screen.getByRole('button', { name: 'Key' })).toBeInTheDocument()
    expect(screen.queryByText('Flown track')).not.toBeInTheDocument()
  })

  it('opens to list the lines and fix symbols, and hides again', async () => {
    const user = userEvent.setup()
    render(<MapKey />)
    await user.click(screen.getByRole('button', { name: 'Key' }))
    for (const label of [
      'Flown track',
      'Plan',
      'Taxi route',
      'ATC centre (tinted)',
      'Approach area (lighter tint)',
      'Tower ring (about 5 nm)',
      'Airport with ATC (D G T A I: delivery, ground, tower, approach, ATIS)',
      'Fix',
      'SID or STAR fix',
      'Approach fix'
    ])
      expect(screen.getByText(label)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByText('Flown track')).not.toBeInTheDocument()
  })

  it('remembers the choice with the other map settings, so a remount keeps it open', async () => {
    const user = userEvent.setup()
    const first = render(<MapKey />)
    await user.click(screen.getByRole('button', { name: 'Key' }))
    expect(uiMemory().mapKeyOpen).toBe(true)
    first.unmount()
    render(<MapKey />)
    expect(screen.getByText('Flown track')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Hide' }))
    expect(uiMemory().mapKeyOpen).toBe(false)
  })

  it('on the PC stays a Key button that opens and closes the list above it, and Hide closes it too', async () => {
    const user = userEvent.setup()
    render(<MapKey inCluster />)
    const key = screen.getByRole('button', { name: 'Key' })
    expect(key).toHaveAttribute('aria-expanded', 'false')
    await user.click(key)
    expect(key).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('region', { name: 'Map key' })).toBeInTheDocument()
    await user.click(key)
    expect(screen.queryByRole('region', { name: 'Map key' })).not.toBeInTheDocument()
    await user.click(key)
    await user.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByRole('region', { name: 'Map key' })).not.toBeInTheDocument()
    expect(uiMemory().mapKeyOpen).toBe(false)
  })

  it("heads a Logbook flight's button column: a Key button whose list opens beside it", async () => {
    const user = userEvent.setup()
    render(<MapKey inColumn />)
    const key = screen.getByRole('button', { name: 'Key' })
    expect(key).toHaveAttribute('aria-expanded', 'false')
    await user.click(key)
    expect(screen.getByRole('region', { name: 'Map key' })).toHaveClass('right-full')
    await user.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByRole('region', { name: 'Map key' })).not.toBeInTheDocument()
  })
})
