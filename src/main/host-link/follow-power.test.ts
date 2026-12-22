import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { followPower } from './follow-power'

describe('followPower', () => {
  it('holds the link on suspend and wakes it on resume and on unlock', () => {
    const power = new EventEmitter()
    const link = { sleep: vi.fn(), wake: vi.fn() }
    followPower(power, link)

    power.emit('suspend')
    expect(link.sleep).toHaveBeenCalledTimes(1)
    expect(link.wake).not.toHaveBeenCalled()

    power.emit('resume')
    power.emit('unlock-screen')
    expect(link.wake).toHaveBeenCalledTimes(2)
    expect(link.sleep).toHaveBeenCalledTimes(1)
  })
})
