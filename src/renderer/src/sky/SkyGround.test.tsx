import { useContext, useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { BackgroundMinute } from './background-minute'
import { SkyGround } from './SkyGround'

/** The sky's top colour as the browser holds it, rgb(), for a #RRGGBB. */
const rgb = (hex: string): string =>
  `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`
const background = (): string => screen.getByTestId('sky-ground').style.background

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 19, 6, 0) })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('SkyGround', () => {
  it('is decoration behind the page: hidden from assistive technology and taking no clicks', () => {
    render(<SkyGround background="timeOfDay" dark={false} />)
    const sky = screen.getByTestId('sky-ground')
    expect(sky).toHaveAttribute('aria-hidden', 'true')
    expect(sky).toHaveClass('pointer-events-none', '-z-10')
  })

  it('paints the sky for this computer’s clock, in the theme’s palette', () => {
    vi.setSystemTime(new Date(2026, 11, 19, 13, 0))
    const { rerender } = render(<SkyGround background="timeOfDay" dark={false} />)
    expect(background()).toContain(rgb('#A8CBEA'))
    expect(background()).toContain(rgb('#EDF1EE'))
    rerender(<SkyGround background="timeOfDay" dark />)
    expect(background()).toContain(rgb('#0D2540'))
  })

  it('moves with the clock, once a minute', () => {
    render(<SkyGround background="timeOfDay" dark={false} />)
    expect(background()).toContain(rgb('#C6CFE8'))
    act(() => vi.advanceTimersByTime(60 * 60_000))
    // 07:00, half way from dawn to morning.
    expect(background()).toContain(rgb('#C1D3EA'))
    act(() => vi.advanceTimersByTime(60 * 60_000))
    expect(background()).toContain(rgb('#BBD6EC'))
  })

  it('holds the 08:00 sky in light and the 22:00 sky in dark under Plain, and never moves', () => {
    const { rerender } = render(<SkyGround background="plain" dark={false} />)
    expect(background()).toContain(rgb('#BBD6EC'))
    expect(vi.getTimerCount()).toBe(0)
    act(() => vi.advanceTimersByTime(5 * 60 * 60_000))
    expect(background()).toContain(rgb('#BBD6EC'))
    rerender(<SkyGround background="plain" dark />)
    expect(background()).toContain(rgb('#070C16'))
  })

  it('starts from now when Time of day is chosen hours after WingLog opened, with no old colour drawn first', () => {
    const seen: (number | null)[] = []
    const Probe = (): null => {
      const minute = useContext(BackgroundMinute)
      useEffect(() => void seen.push(minute), [minute])
      return null
    }
    const frame = (mode: 'plain' | 'timeOfDay'): React.JSX.Element => (
      <SkyGround background={mode} dark={false}>
        <Probe />
      </SkyGround>
    )
    const { rerender } = render(frame('plain'))
    vi.setSystemTime(new Date(2026, 11, 19, 19, 0))
    rerender(frame('timeOfDay'))
    expect(seen).toEqual([null, 19 * 60])
  })

  it('stops its timer when Plain is chosen and when it unmounts', () => {
    const { rerender, unmount } = render(<SkyGround background="timeOfDay" dark={false} />)
    expect(vi.getTimerCount()).toBe(1)
    rerender(<SkyGround background="plain" dark={false} />)
    expect(vi.getTimerCount()).toBe(0)
    rerender(<SkyGround background="timeOfDay" dark={false} />)
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
