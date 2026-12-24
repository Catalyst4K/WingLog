import { describe, expect, it, vi } from 'vitest'
import {
  keepWindowWhenClosed,
  WindowKeeper,
  type KeeperApp,
  type KeeperCloseEvent,
  type KeptWindow
} from './WindowKeeper'
import type { UpdateQuitEmitter } from '../logging/on-quit'

/** A window that records what was done to it and lets a test fire its close event. */
function fakeWindow(minimized = false): KeptWindow & { close(): { prevented: boolean }; destroy(): void } {
  let onClose: ((event: KeeperCloseEvent) => void) | null = null
  let destroyed = false
  const throwIfDestroyed = (): void => {
    if (destroyed) throw new TypeError('Object has been destroyed')
  }
  return {
    destroy: () => {
      destroyed = true
    },
    isDestroyed: () => destroyed,
    hide: vi.fn(),
    show: vi.fn(throwIfDestroyed),
    focus: vi.fn(throwIfDestroyed),
    isMinimized: () => {
      throwIfDestroyed()
      return minimized
    },
    restore: vi.fn(),
    on: (_event, listener) => {
      onClose = listener
    },
    close() {
      let prevented = false
      onClose?.({ preventDefault: () => (prevented = true) })
      return { prevented }
    }
  }
}

describe('WindowKeeper', () => {
  it('hides the window instead of closing it, so the services keep the window they send to', () => {
    const window = fakeWindow()
    new WindowKeeper(window).start()
    expect(window.close().prevented).toBe(true)
    expect(window.hide).toHaveBeenCalledTimes(1)
  })

  it('lets the window close once the app is quitting', () => {
    const window = fakeWindow()
    const keeper = new WindowKeeper(window)
    keeper.start()
    keeper.markQuitting()
    expect(window.close().prevented).toBe(false)
    expect(window.hide).not.toHaveBeenCalled()
  })

  it('can be told it is quitting twice (a cancelled quit fires before-quit again)', () => {
    const window = fakeWindow()
    const keeper = new WindowKeeper(window)
    keeper.start()
    keeper.markQuitting()
    expect(() => keeper.markQuitting()).not.toThrow()
    expect(window.close().prevented).toBe(false)
  })

  it('hides again after a cancelled quit (cancelQuitting), and lets a later quit close it', () => {
    const window = fakeWindow()
    const keeper = new WindowKeeper(window)
    keeper.start()
    keeper.markQuitting()
    keeper.cancelQuitting()
    expect(window.close().prevented).toBe(true)
    expect(window.hide).toHaveBeenCalledTimes(1)
    keeper.markQuitting()
    expect(window.close().prevented).toBe(false)
  })

  it('says a close only hides the window until a quit is asked for, and again once it is cancelled', () => {
    const keeper = new WindowKeeper(fakeWindow())
    expect(keeper.hidesOnClose()).toBe(true)
    keeper.markQuitting()
    expect(keeper.hidesOnClose()).toBe(false)
    keeper.cancelQuitting()
    expect(keeper.hidesOnClose()).toBe(true)
  })

  it('shows and focuses the same window again for the Dock icon, restoring it first when minimised', () => {
    const window = fakeWindow(true)
    new WindowKeeper(window).reopen()
    expect(window.restore).toHaveBeenCalledTimes(1)
    expect(window.show).toHaveBeenCalledTimes(1)
    expect(window.focus).toHaveBeenCalledTimes(1)
  })

  it('a Dock click after the window was destroyed during quitting is ignored, not thrown', () => {
    const window = fakeWindow()
    const keeper = new WindowKeeper(window)
    keeper.start()
    keeper.markQuitting()
    window.destroy()
    expect(() => keeper.reopen()).not.toThrow()
    expect(window.show).not.toHaveBeenCalled()
    expect(window.focus).not.toHaveBeenCalled()
  })

  it('does not restore a window that is not minimised', () => {
    const window = fakeWindow(false)
    new WindowKeeper(window).reopen()
    expect(window.restore).not.toHaveBeenCalled()
    expect(window.show).toHaveBeenCalledTimes(1)
  })
})

/** An app that lets a test fire the events the keeper listens to. */
function fakeApp(): KeeperApp & { emit(event: 'before-quit' | 'activate'): void } {
  const listeners = new Map<string, () => void>()
  return {
    on: (event, listener) => void listeners.set(event, listener),
    emit: (event) => listeners.get(event)?.()
  }
}

/** Electron's autoUpdater, as far as the keeper listens to it. */
function fakeUpdater(): UpdateQuitEmitter & { restart(): void } {
  let onRestart = (): void => {}
  return { on: (_event, listener) => void (onRestart = listener), restart: () => onRestart() }
}

describe('keepWindowWhenClosed', () => {
  // An update's restart closes the window before `before-quit`: without this the window hides and the restart waits for it for ever.
  it("on macOS lets the window close for an update's restart, and hides it again if that quit is cancelled", () => {
    const window = fakeWindow()
    const updater = fakeUpdater()
    const keeper = keepWindowWhenClosed(fakeApp(), window, updater, 'darwin')

    updater.restart()
    expect(window.close().prevented).toBe(false)
    expect(window.hide).not.toHaveBeenCalled()

    keeper?.cancelQuitting()
    expect(window.close().prevented).toBe(true)
    expect(window.hide).toHaveBeenCalledTimes(1)
  })

  it('on macOS hides on close, shows the same window for the Dock, and lets it close when quitting', () => {
    const app = fakeApp()
    const window = fakeWindow()
    keepWindowWhenClosed(app, window, fakeUpdater(), 'darwin')
    expect(window.close().prevented).toBe(true)
    app.emit('activate')
    expect(window.show).toHaveBeenCalledTimes(1)
    app.emit('before-quit')
    expect(window.close().prevented).toBe(false)
  })

  it('hands back its keeper on macOS, and none where windows are not kept', () => {
    expect(keepWindowWhenClosed(fakeApp(), fakeWindow(), fakeUpdater(), 'darwin')).toBeInstanceOf(
      WindowKeeper
    )
    expect(keepWindowWhenClosed(fakeApp(), fakeWindow(), fakeUpdater(), 'win32')).toBeUndefined()
  })

  it('does nothing on Windows or Linux, where closing the window quits', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const app = fakeApp()
      const window = fakeWindow()
      keepWindowWhenClosed(app, window, fakeUpdater(), platform)
      expect(window.close().prevented).toBe(false)
      app.emit('activate')
      expect(window.show).not.toHaveBeenCalled()
    }
  })
})
