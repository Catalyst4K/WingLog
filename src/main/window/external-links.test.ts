import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { isOwnFile, keepWindowLocal, loadOwnFilesOnly } from './external-links'

vi.mock('../logging/logger', () => ({ logger: { warn: vi.fn() } }))

function setup() {
  let open: (details: { url: string }) => { action: string } = () => ({ action: 'allow' })
  let navigate: (event: { preventDefault(): void }, url: string) => void = () => {}
  const openExternal = vi.fn().mockResolvedValue(undefined)
  keepWindowLocal(
    {
      setWindowOpenHandler: (handler: unknown) => {
        open = handler as typeof open
      },
      on: (_event: string, listener: unknown) => {
        navigate = listener as typeof navigate
      },
      getURL: () => 'file:///app/index.html'
    } as never,
    openExternal
  )
  return { open: () => open, navigate: () => navigate, openExternal }
}

describe('keepWindowLocal', () => {
  it('opens an https link in the browser, and never a new window', () => {
    const { open, openExternal } = setup()
    expect(open()({ url: 'https://www.openstreetmap.org/copyright' })).toEqual({ action: 'deny' })
    expect(openExternal).toHaveBeenCalledWith('https://www.openstreetmap.org/copyright')
  })

  it.each(['file:///etc/passwd', 'http://example.com', 'javascript:alert(1)'])(
    'opens nothing for %s',
    (url) => {
      const { open, openExternal } = setup()
      expect(open()({ url })).toEqual({ action: 'deny' })
      expect(openExternal).not.toHaveBeenCalled()
    }
  )

  it('stops the window leaving its page, but lets it reload', () => {
    const { navigate } = setup()
    const preventDefault = vi.fn()
    navigate()({ preventDefault }, 'file:///app/index.html')
    expect(preventDefault).not.toHaveBeenCalled()
    navigate()({ preventDefault }, 'https://example.com')
    expect(preventDefault).toHaveBeenCalled()
  })
})

describe('the files the window may load (security audit v2.0, A1)', () => {
  const root = resolve('/opt/WingLog/resources/app.asar')
  const inApp = pathToFileURL(join(root, 'out/renderer/index.html')).href

  it('takes the app’s own files', () => {
    expect(isOwnFile(inApp, root)).toBe(true)
  })

  it.each([
    pathToFileURL(resolve('/etc/passwd')).href,
    pathToFileURL(resolve('/opt/WingLog/resources/app.asar-other/x.png')).href,
    `${pathToFileURL(root).href}/../secret.txt`,
    'file://192.0.2.1/share/x.jpg',
    'file:///%00',
    'not a url'
  ])('refuses %s', (address) => {
    expect(isOwnFile(address, root)).toBe(false)
  })

  it('cancels what is not its own', () => {
    type Done = (answer: { cancel: boolean }) => void
    let listener: (details: { url: string }, done: Done) => void = () => undefined
    const onBeforeRequest = vi.fn((_filter: unknown, added: typeof listener) => void (listener = added))
    loadOwnFilesOnly({ onBeforeRequest } as unknown as Parameters<typeof loadOwnFilesOnly>[0], root)
    const done = vi.fn()
    listener({ url: inApp }, done)
    listener({ url: 'file://192.0.2.1/share/x.jpg' }, done)
    expect(done.mock.calls).toEqual([[{ cancel: false }], [{ cancel: true }]])
    expect(onBeforeRequest.mock.calls[0][0]).toEqual({ urls: ['file://*/*'] })
  })
})
