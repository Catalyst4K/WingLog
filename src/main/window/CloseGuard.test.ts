import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CloseGuard, flightHoldsClose, type CloseEventLike } from './CloseGuard'

/** A window whose close and session-end a test can fire. */
function fakeWindow() {
  let onClose: (event: CloseEventLike) => void = () => undefined
  let onSessionEnd: () => void = () => undefined
  const close = vi.fn()
  return {
    close,
    window: {
      close,
      on: ((event: string, listener: never) => {
        if (event === 'close') onClose = listener
        else onSessionEnd = listener
      }) as never
    },
    /** Closes the window, returning whether the close was held back. */
    tryClose: (): boolean => {
      const preventDefault = vi.fn()
      onClose({ preventDefault })
      return preventDefault.mock.calls.length > 0
    },
    endSession: () => onSessionEnd()
  }
}

describe('CloseGuard', () => {
  let flightActive: boolean
  const onError = vi.fn()
  const quit = vi.fn()
  const onQuitCancelled = vi.fn()
  let closeOnlyHides: boolean

  function build(answer: () => Promise<boolean>) {
    const win = fakeWindow()
    const confirmClose = vi.fn(answer)
    const guard = new CloseGuard({
      window: win.window,
      isFlightInProgress: () => flightActive,
      confirmClose,
      onError,
      quit,
      closeOnlyHides: () => closeOnlyHides,
      onQuitCancelled
    }).start()
    return { ...win, confirmClose, guard }
  }

  beforeEach(() => {
    flightActive = false
    closeOnlyHides = false
    vi.clearAllMocks()
  })

  it('lets the window close without asking when no flight is being tracked', () => {
    const guard = build(() => Promise.resolve(true))
    expect(guard.tryClose()).toBe(false)
    expect(guard.confirmClose).not.toHaveBeenCalled()
  })

  it('holds the close and asks while a flight is tracked, and leaves WingLog open if the pilot says no', async () => {
    flightActive = true
    const guard = build(() => Promise.resolve(false))
    expect(guard.tryClose()).toBe(true)
    await vi.waitFor(() => expect(guard.confirmClose).toHaveBeenCalledTimes(1))
    expect(guard.close).not.toHaveBeenCalled()
    // Asked again next time, not remembered as a no.
    await vi.waitFor(() => {
      guard.tryClose()
      expect(guard.confirmClose).toHaveBeenCalledTimes(2)
    })
  })

  it('closes the window once the pilot confirms, and does not ask again for that close', async () => {
    flightActive = true
    const guard = build(() => Promise.resolve(true))
    expect(guard.tryClose()).toBe(true)
    await vi.waitFor(() => expect(guard.close).toHaveBeenCalledTimes(1))
    expect(guard.tryClose()).toBe(false)
    expect(guard.confirmClose).toHaveBeenCalledTimes(1)
  })

  it('asks only once while the question is still open', async () => {
    flightActive = true
    let answer: (close: boolean) => void = () => undefined
    const guard = build(() => new Promise<boolean>((resolve) => (answer = resolve)))
    guard.tryClose()
    guard.tryClose()
    expect(guard.confirmClose).toHaveBeenCalledTimes(1)
    answer(false)
    await vi.waitFor(() => {
      guard.tryClose()
      expect(guard.confirmClose).toHaveBeenCalledTimes(2)
    })
  })

  it('logs a failure to ask, and does not close', async () => {
    flightActive = true
    const failure = new Error('no dialog')
    const guard = build(() => Promise.reject(failure))
    guard.tryClose()
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(failure))
    expect(guard.close).not.toHaveBeenCalled()
  })

  it('never holds up Windows shutting down', () => {
    flightActive = true
    const guard = build(() => Promise.resolve(false))
    guard.endSession()
    expect(guard.tryClose()).toBe(false)
    expect(guard.confirmClose).not.toHaveBeenCalled()
  })

  it('a quit that was asked for and confirmed quits the app instead of closing only the window', async () => {
    flightActive = true
    const guard = build(() => Promise.resolve(true))
    guard.guard.noteQuitRequested()
    expect(guard.tryClose()).toBe(true)
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1))
    expect(guard.close).not.toHaveBeenCalled()
    // The quit's own close now passes.
    expect(guard.tryClose()).toBe(false)
  })

  it('a quit that was asked for and refused tells the keeper, once, and a later plain close is unchanged', async () => {
    flightActive = true
    const guard = build(() => Promise.resolve(false))
    guard.guard.noteQuitRequested()
    guard.tryClose()
    await vi.waitFor(() => expect(onQuitCancelled).toHaveBeenCalledTimes(1))
    expect(quit).not.toHaveBeenCalled()

    // A plain close, answered No, has no quit to cancel.
    guard.tryClose()
    await vi.waitFor(() => expect(guard.confirmClose).toHaveBeenCalledTimes(2))
    expect(onQuitCancelled).toHaveBeenCalledTimes(1)
  })

  it('a quit whose question fails is cancelled too, so the keeper is not left thinking the app is quitting', async () => {
    flightActive = true
    const guard = build(() => Promise.reject(new Error('no dialog')))
    guard.guard.noteQuitRequested()
    guard.tryClose()
    await vi.waitFor(() => expect(onQuitCancelled).toHaveBeenCalledTimes(1))
    expect(quit).not.toHaveBeenCalled()
  })

  it('does not hold or ask about a close that only hides the window (macOS red button), flight or not', () => {
    flightActive = true
    closeOnlyHides = true
    const guard = build(() => Promise.resolve(true))
    expect(guard.tryClose()).toBe(false)
    expect(guard.confirmClose).not.toHaveBeenCalled()

    // Once a quit is asked for the close is real again, and is asked about.
    closeOnlyHides = false
    expect(guard.tryClose()).toBe(true)
    expect(guard.confirmClose).toHaveBeenCalledTimes(1)
  })

  it('a plain close that is confirmed still only closes the window', async () => {
    flightActive = true
    const guard = build(() => Promise.resolve(true))
    guard.tryClose()
    await vi.waitFor(() => expect(guard.close).toHaveBeenCalledTimes(1))
    expect(quit).not.toHaveBeenCalled()
  })
})

describe('flightHoldsClose', () => {
  it('asks on the sim PC while a flight is in progress', () => {
    expect(flightHoldsClose('host', () => true)).toBe(true)
    expect(flightHoldsClose('host', () => false)).toBe(false)
  })

  it('never asks on a client, whose flight goes on at the sim PC', () => {
    expect(flightHoldsClose('client', () => true)).toBe(false)
  })
})
