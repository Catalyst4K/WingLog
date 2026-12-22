/**
 * Keeps remote pages out of the app's window. The map's credits are links that ask for a new window, and their addresses come from the
 * tile server: an https one opens in the person's browser, nothing else opens, and the window never leaves the app's own page.
 */
import type { WebContents } from 'electron'
import { logger } from '../logging/logger'

/**
 * @param contents The window's contents.
 * @param openExternal Opens an address in the browser (`shell.openExternal`).
 */
export function keepWindowLocal(
  contents: Pick<WebContents, 'setWindowOpenHandler' | 'on' | 'getURL'>,
  openExternal: (url: string) => Promise<void>
): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      openExternal(url).catch((error: unknown) => logger.warn('could not open a link:', error))
    }
    return { action: 'deny' }
  })
  // A reload asks for the address already shown, and is left alone.
  contents.on('will-navigate', (event, url) => {
    if (url !== contents.getURL()) event.preventDefault()
  })
}
