import { describe, expect, it, vi } from 'vitest'
import { LanConnection, type LinkSocket } from '@shared/lan-connection'
import { codeFromHash, takeScannedCode } from './pairing-link'

/** A page holding `token` that was opened by scanning the QR code, linked to a sim PC the test speaks for. */
function scannedPage(token: string | null, hash = '#code=482913') {
  let stored = token
  const store = { get: () => stored, set: (t: string) => (stored = t), clear: () => (stored = null) }
  const sockets: (LinkSocket & { sent: string[] })[] = []
  const link = new LanConnection(
    'ws://192.168.1.136:8765/live',
    store,
    () => {
      const sent: string[] = []
      const socket = { sent, send: (data: string) => void sent.push(data), close: () => {} } as LinkSocket & {
        sent: string[]
      }
      sockets.push(socket)
      return socket
    },
    'iPhone (Safari)'
  )
  const history = { replaceState: vi.fn() }
  const page = { location: { hash, pathname: '/', search: '' }, history }
  link.start()
  takeScannedCode(page, link)
  const say = (message: unknown): void => {
    const receive = sockets.at(-1)!.onmessage as (event: { data: string }) => void
    receive({ data: JSON.stringify(message) })
  }
  const open = (): void => (sockets.at(-1)!.onopen as () => void)()
  const sent = (): Record<string, unknown>[] =>
    sockets.flatMap((socket) => socket.sent.map((text) => JSON.parse(text) as Record<string, unknown>))
  return { link, sockets, history, say, open, sent, token: () => stored }
}

describe('a scanned QR code', () => {
  it('pairs a device that holds no token, and is taken out of the address bar', () => {
    const { open, sent, history } = scannedPage(null)
    open()
    expect(sent()).toEqual([{ t: 'pair', code: '482913', name: 'iPhone (Safari)' }])
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/')
  })

  it('pairs a device whose token the PC no longer knows, instead of asking for the code it just scanned (flight 456)', () => {
    const { link, open, say, sent } = scannedPage('removed-on-the-pc')
    open()
    say({ t: 'denied' })
    open()
    expect(sent().at(-1)).toEqual({ t: 'pair', code: '482913', name: 'iPhone (Safari)' })
    expect(link.state).not.toBe('needs-pairing')
  })

  it('does not send a code that has run out, however late the token is turned down', () => {
    vi.useFakeTimers()
    const { link, open, say, sent } = scannedPage('removed-on-the-pc')
    vi.advanceTimersByTime(5 * 60 * 1000 + 1)
    open()
    say({ t: 'denied' })
    expect(sent().map((message) => message.t)).not.toContain('pair')
    expect(link.state).toBe('needs-pairing')
    link.stop()
    vi.useRealTimers()
  })

  it('pairs a page that still looked connected when the code was scanned, once the PC turns it down', () => {
    const { link, open, say, sent } = scannedPage('removed-while-locked', '')
    open()
    say({ t: 'snapshot', topics: {}, flight: null })
    link.offerCode('482913')
    open()
    say({ t: 'denied' })
    open()
    expect(sent().at(-1)).toEqual({ t: 'pair', code: '482913', name: 'iPhone (Safari)' })
    link.stop()
  })

  it('leaves a paired device alone: its token is tried and the code is not used', () => {
    const { open, say, sent, token } = scannedPage('still-good')
    open()
    say({ t: 'snapshot', topics: {}, flight: null })
    expect(sent().map((message) => message.t)).not.toContain('pair')
    expect(token()).toBe('still-good')
  })
})

describe('codeFromHash', () => {
  it('reads the six-digit code from a scanned address', () => {
    expect(codeFromHash('#code=482913')).toBe('482913')
    expect(codeFromHash('#code=004217')).toBe('004217')
  })

  it('reads nothing from anything else', () => {
    for (const hash of [
      '',
      '#',
      '#code=',
      '#code=12345',
      '#code=1234567',
      '#code=abcdef',
      '#code=482913&x=1',
      '#x=1&code=482913',
      '#code=482913#more',
      'code=482913',
      '#CODE=482913',
      '#code=48 913',
      '#code=<script>'
    ]) {
      expect(codeFromHash(hash), hash).toBeNull()
    }
  })
})
