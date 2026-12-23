import { describe, expect, it, vi } from 'vitest'
import { applyTitleBarInk, titleBarOptions } from './title-bar'

const warn = vi.hoisted(() => vi.fn())
vi.mock('electron-log/main', () => ({ default: { warn } }))

describe('titleBarOptions', () => {
  it('hides the title bar on macOS and leaves the buttons where the system puts them', () => {
    expect(titleBarOptions('darwin', false)).toEqual({
      titleBarStyle: 'hidden',
      titleBarOverlay: { height: 56 }
    })
  })

  it("draws Windows' buttons in the theme's ink on a see-through background", () => {
    expect(titleBarOptions('win32', false)).toEqual({
      titleBarStyle: 'hidden',
      titleBarOverlay: { height: 56, color: 'rgba(0, 0, 0, 0)', symbolColor: '#161512' }
    })
    expect(titleBarOptions('win32', true).titleBarOverlay).toMatchObject({ symbolColor: '#f1eee6' })
  })

  it('keeps the standard frame on Linux', () => {
    expect(titleBarOptions('linux', true)).toEqual({})
  })
})

describe('applyTitleBarInk', () => {
  const window = (destroyed = false) => ({ isDestroyed: () => destroyed, setTitleBarOverlay: vi.fn() })

  it('recolours the buttons on Windows only, and never a window that is closing', () => {
    const open = window()
    applyTitleBarInk(open as never, 'win32', true)
    expect(open.setTitleBarOverlay).toHaveBeenCalledWith({
      color: 'rgba(0, 0, 0, 0)',
      symbolColor: '#f1eee6'
    })

    const mac = window()
    applyTitleBarInk(mac as never, 'darwin', true)
    expect(mac.setTitleBarOverlay).not.toHaveBeenCalled()

    const closing = window(true)
    applyTitleBarInk(closing as never, 'win32', true)
    expect(closing.setTitleBarOverlay).not.toHaveBeenCalled()
  })

  it('logs a refusal instead of stopping the app from starting', () => {
    const refusing = window()
    refusing.setTitleBarOverlay.mockImplementation(() => {
      throw new Error('Titlebar overlay is not enabled')
    })
    expect(() => applyTitleBarInk(refusing as never, 'win32', false)).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
