import { describe, expect, it, vi } from 'vitest'
import { keepWindowLocal } from './external-links'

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
