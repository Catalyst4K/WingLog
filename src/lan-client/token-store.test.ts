import { describe, expect, it, vi } from 'vitest'
import { LanConnection, type LinkSocket } from '@shared/lan-connection'
import { takeScannedCode } from './pairing-link'
import { createTokenStore, isHomeScreenApp } from './token-store'

const TOKEN = 'example-token_123'

/** A browser's local storage. */
function memory() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key)
  }
}

/** A `document` as far as cookies go: it keeps what is written, and drops a cookie written with Max-Age=0. */
function cookieJar(start = '') {
  const jar = new Map<string, string>()
  const written: string[] = []
  const page = {
    written,
    get cookie(): string {
      return [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
    },
    set cookie(text: string) {
      written.push(text)
      const [pair, ...flags] = text.split('; ')
      const [name, value] = [pair!.slice(0, pair!.indexOf('=')), pair!.slice(pair!.indexOf('=') + 1)]
      if (flags.includes('Max-Age=0')) jar.delete(name)
      else jar.set(name, value)
    }
  }
  if (start) page.cookie = start
  written.length = 0
  return page
}

const browser = (page = cookieJar(), storage = memory()) => ({
  page,
  storage,
  store: createTokenStore({ storage: () => storage, page, homeScreen: false })
})
const homeScreen = (page = cookieJar(), storage = memory()) => ({
  page,
  storage,
  store: createTokenStore({ storage: () => storage, page, homeScreen: true })
})

describe('the token in the browser', () => {
  it('is also written to a one-hour cookie, when it is stored and each time it is used', () => {
    const { store, page } = browser()
    store.set(TOKEN)
    expect(page.written).toEqual([`winglog_handover=${TOKEN}; Path=/; Max-Age=3600; SameSite=Strict`])
    page.written.length = 0
    expect(store.get()).toBe(TOKEN)
    expect(page.written).toEqual([`winglog_handover=${TOKEN}; Path=/; Max-Age=3600; SameSite=Strict`])
  })

  it('writes no cookie while there is no token, and deletes it when the token is cleared', () => {
    const { store, page } = browser()
    expect(store.get()).toBeNull()
    expect(page.written).toEqual([])
    store.set(TOKEN)
    store.clear()
    expect(page.cookie).toBe('')
    expect(store.get()).toBeNull()
  })

  it('still works where local storage or cookies are refused', () => {
    const refused = () => {
      throw new Error('refused')
    }
    const store = createTokenStore({
      storage: refused,
      page: {
        get cookie(): string {
          return refused()
        },
        set cookie(_text: string) {
          refused()
        }
      },
      homeScreen: true
    })
    expect(store.get()).toBeNull()
    expect(() => store.set(TOKEN)).not.toThrow()
    expect(() => store.clear()).not.toThrow()
  })
})

describe('a Home Screen app', () => {
  it('takes the browser’s token once when it has none of its own, and deletes the cookie', () => {
    const { store, page, storage } = homeScreen(cookieJar(`winglog_handover=${TOKEN}`))
    expect(page.cookie).toBe('')
    expect(store.get()).toBe(TOKEN)
    // It keeps it in its own storage and never writes the cookie itself.
    expect(storage.getItem('winglog.lan.token')).toBe(TOKEN)
    store.set(TOKEN)
    expect(page.written.filter((text) => !text.includes('Max-Age=0'))).toEqual([])
  })

  it('keeps its own token over the cookie’s, and still deletes the cookie', () => {
    const storage = memory()
    storage.setItem('winglog.lan.token', 'its-own')
    const { store, page } = homeScreen(cookieJar(`winglog_handover=${TOKEN}`), storage)
    expect(store.get()).toBe('its-own')
    expect(page.cookie).toBe('')
  })

  it('ignores a cookie that is not a token, or another page’s cookies', () => {
    expect(homeScreen(cookieJar('winglog_handover=not a token')).store.get()).toBeNull()
    expect(homeScreen(cookieJar(`other=${TOKEN}`)).store.get()).toBeNull()
  })

  it('is known by what iOS says on navigator, or by the display mode', () => {
    const view = (standalone: boolean | undefined, matches: boolean) => ({
      navigator: { standalone },
      matchMedia: () => ({ matches })
    })
    expect(isHomeScreenApp(view(true, false))).toBe(true)
    expect(isHomeScreenApp(view(undefined, true))).toBe(true)
    expect(isHomeScreenApp(view(false, false))).toBe(false)
  })
})

describe('where the token goes', () => {
  it('never into an address or the history: pairing by a scanned code puts it in storage and the cookie only', () => {
    const { store, page } = browser()
    const sockets: LinkSocket[] = []
    const urls: string[] = []
    const link = new LanConnection(
      'ws://192.168.1.136:8765/live',
      store,
      (url) => {
        urls.push(url)
        const socket = { send: vi.fn(), close: vi.fn() } as unknown as LinkSocket
        sockets.push(socket)
        return socket
      },
      'iPhone (Safari)'
    )
    const history = { replaceState: vi.fn() }
    link.start()
    takeScannedCode({ location: { hash: '#code=482913', pathname: '/', search: '' }, history }, link)
    const receive = sockets.at(-1)!.onmessage as (event: { data: string }) => void
    receive({ data: JSON.stringify({ t: 'paired', token: TOKEN }) })
    link.stop()
    expect(page.cookie).toBe(`winglog_handover=${TOKEN}`)
    expect(JSON.stringify(history.replaceState.mock.calls)).not.toContain(TOKEN)
    expect(urls.join(' ')).not.toContain(TOKEN)
  })
})
