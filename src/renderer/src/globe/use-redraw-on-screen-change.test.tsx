import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useRedrawOnScreenChange } from './use-redraw-on-screen-change'

afterEach(() => vi.unstubAllGlobals())

it('draws again when the screen’s scaling changes and when the fonts arrive', async () => {
  let changed: () => void = () => {}
  const removeEventListener = vi.fn()
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      addEventListener: (_type: string, listener: () => void) => (changed = listener),
      removeEventListener
    }))
  )
  Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } })
  const redraw = { current: vi.fn() }
  const { unmount } = renderHook(() => useRedrawOnScreenChange(redraw))
  await waitFor(() => expect(redraw.current).toHaveBeenCalledTimes(1))
  changed()
  expect(redraw.current).toHaveBeenCalledTimes(2)
  unmount()
  expect(removeEventListener).toHaveBeenCalled()
})
