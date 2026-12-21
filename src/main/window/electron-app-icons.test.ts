import { beforeEach, describe, expect, it, vi } from 'vitest'

const { electron, platform } = vi.hoisted(() => ({
  electron: {
    app: { on: vi.fn(), dock: { setIcon: vi.fn() } },
    nativeImage: { createFromPath: (path: string) => path },
    nativeTheme: { shouldUseDarkColors: false, on: vi.fn(), off: vi.fn() },
    systemPreferences: {
      effectiveAppearance: 'light' as 'light' | 'dark' | 'unknown',
      subscribeNotification: vi.fn<(event: string, callback: () => void) => number>(() => 7),
      unsubscribeNotification: vi.fn()
    }
  },
  platform: { value: 'darwin' as 'win32' | 'darwin' | 'linux' }
}))

vi.mock('electron', () => electron)
vi.mock('../platform/platform', () => ({ currentPlatform: () => platform.value }))

import { isSystemDark, keepAppIconsInStep } from './electron-app-icons'

const { app, nativeTheme, systemPreferences } = electron

beforeEach(() => {
  vi.clearAllMocks()
  platform.value = 'darwin'
  nativeTheme.shouldUseDarkColors = false
  systemPreferences.effectiveAppearance = 'light'
})

describe('isSystemDark', () => {
  it('is macOS’s own answer on the Mac, even when Electron’s is behind', () => {
    systemPreferences.effectiveAppearance = 'dark'
    expect(isSystemDark()).toBe(true)
    systemPreferences.effectiveAppearance = 'light'
    nativeTheme.shouldUseDarkColors = true
    expect(isSystemDark()).toBe(false)
  })

  it('is Electron’s answer when macOS cannot say', () => {
    systemPreferences.effectiveAppearance = 'unknown'
    expect(isSystemDark()).toBe(false)
    nativeTheme.shouldUseDarkColors = true
    expect(isSystemDark()).toBe(true)
  })

  it.each(['win32', 'linux'] as const)('is Electron’s answer on %s', (value) => {
    platform.value = value
    systemPreferences.effectiveAppearance = 'dark'
    expect(isSystemDark()).toBe(false)
    nativeTheme.shouldUseDarkColors = true
    expect(isSystemDark()).toBe(true)
  })
})

describe('keepAppIconsInStep', () => {
  const start = () => {
    const window = { isDestroyed: vi.fn(() => false), setIcon: vi.fn() }
    const tray = { setIcon: vi.fn() }
    let path = 'light.png'
    keepAppIconsInStep(window as never, tray as never, () => path)
    return { window, tray, changeTo: (next: string) => (path = next) }
  }
  const quit = (): void => {
    for (const [event, step] of app.on.mock.calls) if (event === 'will-quit') step()
  }

  it('sets the Dock icon at start, and again once macOS has changed its appearance', () => {
    vi.useFakeTimers()
    try {
      const { window, changeTo } = start()
      expect(app.dock.setIcon).toHaveBeenLastCalledWith('light.png')
      expect(systemPreferences.subscribeNotification).toHaveBeenCalledTimes(1)
      changeTo('dark.png')
      systemPreferences.subscribeNotification.mock.calls[0][1]()
      vi.runAllTimers()
      expect(app.dock.setIcon).toHaveBeenLastCalledWith('dark.png')
      expect(window.setIcon).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops listening on the Mac when the app quits', () => {
    start()
    quit()
    expect(systemPreferences.unsubscribeNotification).toHaveBeenCalledWith(7)
    expect(nativeTheme.off).toHaveBeenCalledWith('updated', nativeTheme.on.mock.calls[0][1])
  })

  it.each(['win32', 'linux'] as const)('follows Electron’s theme event alone on %s', (value) => {
    platform.value = value
    const { window, tray, changeTo } = start()
    expect(systemPreferences.subscribeNotification).not.toHaveBeenCalled()
    changeTo('dark.png')
    nativeTheme.on.mock.calls[0][1]()
    expect(window.setIcon).toHaveBeenLastCalledWith('dark.png')
    expect(tray.setIcon).toHaveBeenLastCalledWith('dark.png')
    expect(app.dock.setIcon).not.toHaveBeenCalled()
    window.isDestroyed.mockReturnValue(true)
    window.setIcon.mockClear()
    nativeTheme.on.mock.calls[0][1]()
    expect(window.setIcon).not.toHaveBeenCalled()
    quit()
    expect(systemPreferences.unsubscribeNotification).not.toHaveBeenCalled()
    expect(nativeTheme.off).toHaveBeenCalled()
  })
})
