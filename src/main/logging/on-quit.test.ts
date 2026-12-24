import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { logger } from './logger'
import { onQuit, onQuitRequested } from './on-quit'

describe('onQuit', () => {
  it('runs no step when the quit is cancelled (before-quit fires, will-quit never does)', () => {
    const app = new EventEmitter()
    const ran: string[] = []
    onQuit(app, 'sim stop', () => ran.push('sim stop'))

    app.emit('before-quit')

    expect(ran).toEqual([])
    app.emit('will-quit')
    expect(ran).toEqual(['sim stop'])
  })

  it('runs every step in order even when one throws or rejects, and logs each failure by name', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    const app = new EventEmitter()
    const ran: string[] = []
    onQuit(app, 'first', () => ran.push('first'))
    onQuit(app, 'second', () => {
      ran.push('second')
      throw new Error('boom')
    })
    onQuit(app, 'third', () => {
      ran.push('third')
      return Promise.reject(new Error('later'))
    })
    onQuit(app, 'fourth', () => ran.push('fourth'))

    expect(() => app.emit('will-quit')).not.toThrow()

    expect(ran).toEqual(['first', 'second', 'third', 'fourth'])
    expect(warn).toHaveBeenCalledWith('[quit: second] failed: Error: boom')
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('[quit: third] failed: Error: later'))
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('runs a step of onQuitRequested on before-quit, not on will-quit, and a throwing one lets the next run', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    const app = new EventEmitter()
    const updater = new EventEmitter()
    const ran: string[] = []
    onQuitRequested(app, updater, 'mark', () => {
      ran.push('mark')
      throw new Error('boom')
    })
    onQuitRequested(app, updater, 'note', () => ran.push('note'))

    app.emit('will-quit')
    expect(ran).toEqual([])
    expect(() => app.emit('before-quit')).not.toThrow()

    expect(ran).toEqual(['mark', 'note'])
    expect(warn).toHaveBeenCalledWith('[quit: mark] failed: Error: boom')
    warn.mockRestore()
  })

  // An update's restart closes the windows before `before-quit`, so the steps have to run on the updater's own event.
  it('runs a step of onQuitRequested on before-quit-for-update too, as often as it fires', () => {
    const app = new EventEmitter()
    const updater = new EventEmitter()
    const ran: string[] = []
    onQuitRequested(app, updater, 'mark', () => ran.push('mark'))

    updater.emit('before-quit-for-update')
    updater.emit('before-quit-for-update')
    app.emit('before-quit')

    expect(ran).toEqual(['mark', 'mark', 'mark'])
  })
})
